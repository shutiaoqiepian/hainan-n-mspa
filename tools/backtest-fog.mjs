#!/usr/bin/env node
/**
 * 雾卡引擎离线回测复算工具（正式保留，替代一次性临时脚本）。
 * ============================================================
 * 干什么：直接调用生产代码 src/lib/forecast/fog.ts 的 computeFog()，在缓存的历史回测样本
 *   .cache/fog-backtest/samples.json 上逐小时桶复算召回率与假雾率（FPR），防止「回测参数与线上参数漂移」。
 *
 * 样本口径（.cache/fog-backtest/samples.json 由 2026-12-31 抓取历史存档模式与 METAR 生成）：
 *   · 29 个机场，2026-10-23～2026-12-31（北京时），当地日出前 3h～后 2h 窗口；
 *   · 共 4,654 个小时桶：56 个 METAR 含 FG（雾）的正样本，4,598 个无 FG 的对照小时；
 *   · 时间切分点：2026-11-20T00:00:00+08:00（训练段 41 正，时间留出测试段 15 正）。
 *
 * 跑法：
 *   node tools/backtest-fog.mjs
 * 若本机没有 .cache/fog-backtest/samples.json（例如 CI 或未跑过历史抓取的环境），脚本如实说明并退出码 0（跳过），
 * 绝不伪造数字；单元回归测试请跑 `node tools/test-fog.mjs`（不依赖外部缓存）。
 */

import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const samplePath = path.join(ROOT, '.cache/fog-backtest/samples.json')

if (!fs.existsSync(samplePath)) {
  console.log('⏭ 未找到本地历史回测缓存 .cache/fog-backtest/samples.json，跳过（线上代码不受影响；单元测试请跑 node tools/test-fog.mjs）')
  process.exit(0)
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mspa-fog-bt-'))
let computeFog
let PHENOMENA
try {
  await build({
    entryPoints: {
      fog: path.join(ROOT, 'src/lib/forecast/fog.ts'),
      pheno: path.join(ROOT, 'src/data/forecast/phenomena.ts')
    },
    bundle: true, format: 'esm', outdir: tmpDir, outExtension: { '.js': '.mjs' },
    platform: 'node', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') }
  })
  ;({ computeFog } = await import(pathToFileURL(path.join(tmpDir, 'fog.mjs')).href))
  ;({ PHENOMENA } = await import(pathToFileURL(path.join(tmpDir, 'pheno.mjs')).href))
} finally {
  // 先用模块加载完成后再清理目录，避免 Windows 文件占用
}

const S = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
const splitMs = Date.parse('2026-11-20T00:00:00+08:00')

function evalRows(rows, fn) {
  let tp = 0, fnN = 0, fp = 0, tn = 0
  for (const s of rows) {
    const p = fn(s)
    if (s.label === 1 && p) tp++
    else if (s.label === 1) fnN++
    else if (p) fp++
    else tn++
  }
  return {
    tp, fp,
    recall: (100 * tp / (tp + fnN || 1)).toFixed(1) + '%',
    fpr: (100 * fp / (fp + tn || 1)).toFixed(2) + '%'
  }
}

/** 把回测样本桶转成 computeFog 所需的 FogHourPoint（并关闭海雾路以复现纯「辐射/城市雾」基准） */
function toHourPoint(s) {
  const e = s.e || {}
  const i = s.i || {}
  return {
    ms: s.hMs,
    t2m: e.t2m ?? null,
    td2m: e.d2m != null && e.t2m != null ? e.t2m - e.d2m : null,
    rh2m: e.rh2m ?? null,
    low: e.low ?? null,
    mid: e.mid ?? null,
    high: e.high ?? null,
    wind10: e.w10 ?? null, // 注意：回测样本的 w10 已是 m/s（抓取时换算过）
    windDir: e.wdir ?? null,
    precipMm: null,
    precipPrev6: e.prec6 ?? null,
    rh1000: e.rh1000 ?? null, t1000: null, z1000: e.z1000 ?? null,
    rh925: e.rh925 ?? null, t925: null, z925: e.z925 ?? null,
    rh850: e.rh850 ?? null, t850: null, z850: null,
    iconD2m: i.d2m ?? null,
    iconRh: i.rh2m ?? null,
    iconLow: i.low ?? null,
    sst: s.sst ?? null
  }
}

function runProduction(rows, groundElevOf) {
  return (s) => {
    const r = computeFog({
      hours: [toHourPoint(s)],
      groundElev: groundElevOf(s),
      lat: 20, lon: 110, sunriseMs: null,
      seaDirs: [], // 关闭平流海雾支路：本项专门核对「辐射雾/城市低空雾 A 或 B」支路的回测指标
      sourceLabel: '回测复算'
    })
    const rad = r.paths.find((p) => p.key === 'radiation')
    return Boolean(rad && rad.active)
  }
}

// 风速 sanity 检查：确认样本 w10 已是 m/s（中位数 <10）
const wSample = S.filter((s) => s.label === 1).map((s) => s.e.w10).filter((v) => v != null).sort((a, b) => a - b)
console.log(`样本规模：${S.length} 个小时桶（正样本 ${S.filter((s) => s.label === 1).length} 个）`)
console.log(`正样本风速中位数 ${wSample[Math.floor(wSample.length / 2)]?.toFixed(2)} m/s（确认为 m/s 口径）`)

const legacy = (s) => s.m.rh2m != null && s.m.rh2m >= 93 && s.m.d2m != null && s.m.d2m <= 1.5 && s.m.w10 != null && s.m.w10 >= 2 && s.m.w10 <= 8
const prodRadFn = runProduction(S, () => 15)
// A 路单独（关闭 ICON 印证字段）
const prodAOnlyFn = (s) => {
  const r = computeFog({
    hours: [{ ...toHourPoint(s), iconD2m: null, iconLow: null }],
    groundElev: 15, lat: 20, lon: 110, sunriseMs: null, seaDirs: [], sourceLabel: '回测复算'
  })
  return Boolean(r.paths.find((p) => p.key === 'radiation')?.active)
}
// 生产全并联（含海雾路，海岸点 seaDirs=[180]，windDir 关闭方向细节时仅按 sst 物理核验）
const prodAllFn = (s) => {
  const r = computeFog({
    hours: [toHourPoint(s)],
    groundElev: typeof s.ground === 'number' ? s.ground : 15,
    lat: 20, lon: 110, sunriseMs: null, seaDirs: null, sourceLabel: '回测复算'
  })
  return r.verdict === 'strong' || r.verdict === 'likely'
}

const train = S.filter((s) => s.hMs < splitMs)
const test = S.filter((s) => s.hMs >= splitMs)

console.log('\n旧口径（三模式平均 d≤1.5, rh≥93, 风2–8）：')
console.log('  全量', evalRows(S, legacy), '训练', evalRows(train, legacy), '留出测试', evalRows(test, legacy))
console.log('\n生产 computeFog · 仅 ECMWF A 路：')
console.log('  全量', evalRows(S, prodAOnlyFn), '训练', evalRows(train, prodAOnlyFn), '留出测试', evalRows(test, prodAOnlyFn))
console.log('\n生产 computeFog · 辐射雾路（A OR B，不含海雾）：')
console.log('  全量', evalRows(S, prodRadFn), '训练', evalRows(train, prodRadFn), '留出测试', evalRows(test, prodRadFn))
console.log('\n生产 computeFog · 完整结论（strong/likely 命中）：')
console.log('  全量', evalRows(S, prodAllFn), '训练', evalRows(train, prodAllFn), '留出测试', evalRows(test, prodAllFn))

// 断言核心回测数字未漂移（与文档记录对齐）
const aAll = evalRows(S, prodAOnlyFn)
const radAll = evalRows(S, prodRadFn)
const radTe = evalRows(test, prodRadFn)
if (aAll.recall !== '83.9%' || aAll.fpr !== '3.50%' || radAll.recall !== '92.9%' || radAll.fpr !== '6.15%') {
  console.error(`\n❌ 生产代码指标漂移：A 路实测 ${aAll.recall}/${aAll.fpr}（期望 83.9%/3.50%），辐射雾路 ${radAll.recall}/${radAll.fpr}（期望 92.9%/6.15%）—— 修改阈值需同步文档与注释依据`)
  process.exit(1)
}
console.log(`\n✅ 生产代码辐射雾路复算一致（全量召回 ${radAll.recall} / FPR ${radAll.fpr}；留出测试召回 ${radTe.recall}）`)

/* ---------- 附：三条雾相关词条生产 PHENOMENA.match() 实测（防改判据后误报刷屏） ----------
 * 注意：样本桶的 e.d2m 已是露点差（T − Td，K）；ECMWF 能见度在海雾/浓雾下常为假值，故新判据不读 vis。
 * 样本未存降水概率 pop：薄霭词条线上另有 pop ≤ 25% 限制，这里传 pop = 0 得到的是触发率「上限」。 */
function phenoCtxOf(s, kind) {
  const e = s.e || {}
  return {
    kind, score: 50, high: e.high ?? 0, mid: e.mid ?? 0, low: e.low ?? 0,
    aod: 0.2, pop: 0, rh: e.rh2m ?? null, vis: null, cape: null, sunEl: -1,
    crep: 0, pillar: 0, clarity: 0, rainbow: 0, cloudBaseLow: null, spread: e.d2m ?? 0,
    faceOff: false, antiFace: 0, layers: [],
    t2m: e.t2m ?? null,
    td2m: e.t2m != null && e.d2m != null ? e.t2m - e.d2m : null
  }
}

const legacyCloudsea = evalRows(S, (s) => s.m.low >= 45 && s.m.rh2m >= 88)
console.log('\n雾相关词条（日出场景 kind=sunrise）对照：')
console.log('  旧 cloudsea（三模式平均 low≥45 & rh≥88）', legacyCloudsea)
const phenoStats = {}
for (const key of ['cloudsea', 'fogbow', 'lightdust']) {
  const item = PHENOMENA.find((x) => x.key === key)
  const st = evalRows(S, (s) => item.match(phenoCtxOf(s, 'sunrise')) > 0)
  phenoStats[key] = st
  const suffix = key === 'lightdust' ? '（上限：未计线上 pop≤25% 过滤）' : ''
  console.log(`  新 ${key}（${item.name}）${suffix}`, st)
}
if (Number(phenoStats.cloudsea.fpr.replace('%', '')) > 3.0 || Number(phenoStats.fogbow.fpr.replace('%', '')) > 1.5) {
  console.error('\n❌ 雾相关词条误触发率超标（cloudsea 上限 3.0%、fogbow 上限 1.5%），存在刷屏/挤占主词条风险')
  process.exit(1)
}

try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* Windows 占用忽略 */ }
