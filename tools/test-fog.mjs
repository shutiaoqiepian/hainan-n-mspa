#!/usr/bin/env node
/**
 * 雾卡与机场 METAR 单元回归测试（正式保留，不依赖外网与回测缓存）。
 * 跑法：node tools/test-fog.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mspa-fog-test-'))

async function loadTs(rel, name) {
  const out = path.join(tmp, `${name}.mjs`)
  await build({
    entryPoints: [path.join(ROOT, rel)],
    bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') }
  })
  return import(pathToFileURL(out).href)
}

let failures = 0
let passed = 0
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('✓ ' + name) }
  else { failures++; console.log('✗ ' + name + (extra ? '  → ' + extra : '')) }
}

const { computeFog, FOG_CARD_TITLE } = await loadTs('src/lib/forecast/fog.ts', 'fog')
const { parseMetar, summarizeAirport, resolveTrendUtc, hmBj } = await loadTs('src/lib/forecast/metar.ts', 'metar')
const { scoreOf } = await loadTs('src/lib/forecast/scoring.ts', 'scoring')
const { PHENOMENA, matchPhenomena, scopeOf, hoursOf } = await loadTs('src/data/forecast/phenomena.ts', 'pheno')
const { loadFogOnlineSeries } = await loadTs('src/lib/forecast/fogdata.ts', 'fogdata')

const T0 = Date.parse('2026-12-31T00:00:00+08:00')
const SR = Date.parse('2026-12-31T07:09:00+08:00')

function mkHour(h, o = {}) {
  return {
    ms: T0 + h * 3600e3,
    t2m: 18, td2m: 15, rh2m: 82, low: 10, mid: 0, high: 0,
    wind10: 2, windDir: 90, precipMm: 0, precipPrev6: 0,
    rh1000: 80, t1000: 17, z1000: 120, rh925: 65, t925: 14, z925: 780,
    rh850: 55, t850: 9, z850: 1500, sst: null, ...o
  }
}

function runSeries(overridesByHour, opts = {}) {
  const hours = []
  for (let h = 0; h <= 12; h++) hours.push(mkHour(h, overridesByHour[h] || {}))
  return computeFog({
    hours, groundElev: opts.groundElev ?? 10, lat: opts.lat ?? 20, lon: opts.lon ?? 110,
    sunriseMs: opts.sunriseMs === undefined ? SR : opts.sunriseMs,
    seaDirs: opts.seaDirs === undefined ? null : opts.seaDirs,
    sourceLabel: opts.sourceLabel || '单测数据'
  })
}

const onlyFog = (r) => r.paths.find((p) => p.key === 'radiation')?.active

/* ---------- 1. 2026-12-31 海口实测超级平流雾场景：海温 21°C 露点差 -4.5K，不得否决 ---------- */
{
  const overrides = {}
  for (let h = 3; h <= 9; h++) {
    overrides[h] = { t2m: 17.0, td2m: 16.8, rh2m: 99, low: 92, mid: 0, wind10: 1.0, rh1000: 97, z1000: 112, rh975: 86, z975: 325, rh925: 73, z925: 780, sst: 21 }
  }
  const r = runSeries(overrides, { groundElev: 10, seaDirs: [270, 315, 0, 45] })
  check('卡名固定为「平流雾 / 海雾 / 低空云海」', FOG_CARD_TITLE === '平流雾 / 海雾 / 低空云海')
  check('海口 12-31 冷面不满足但雾卡判潜势较高/中等（不被海温否决）', r.verdict === 'strong' || r.verdict === 'likely', `实际 verdict=${r.verdict}`)
  check('结果结构中已无旧 gate 一票否决字段', !('gate' in r))
  check('雾窗覆盖清晨 03–10 点主要时段', r.times.found && r.times.startHm === '03:00' && r.times.endHm === '10:00', JSON.stringify(r.times))
  check('雾顶高度估算落在 100–320 m 甜区附近', r.height.topBand === 'sweet' && r.height.aglFrom !== null && r.height.aglFrom >= 80 && r.height.aglTo <= 360, JSON.stringify(r.height))
  check('pct 与 basis 严格自洽', r.total === r.basis.filter((b) => b.state === 'ok' || b.state === 'no').length && r.pct === Math.round((r.hit / r.total) * 100))
}

/* ---------- 2. 海雾支路：暖湿空气过冷海面、向岸风命中；离岸风与内陆不命中 ---------- */
{
  const base = { t2m: 23.0, td2m: 21.5, rh2m: 92, low: 50, mid: 10, wind10: 4.2, sst: 20.0 } // d2m=1.5 >1.2 不走 A 路，专验海雾
  const on = runSeries({ 5: { ...base, windDir: 265 }, 6: { ...base, windDir: 265 } }, { groundElev: 5, seaDirs: [270] })
  const advOn = on.paths.find((p) => p.key === 'advection')
  check('平流海雾路：向岸风 + 露点高于海温时点亮', advOn.active && on.verdict !== 'none', advOn.detail)

  const off = runSeries({ 5: { ...base, windDir: 85 }, 6: { ...base, windDir: 85 } }, { groundElev: 5, seaDirs: [270] })
  const advOff = off.paths.find((p) => p.key === 'advection')
  check('平流海雾路：离岸风（来向与海方位夹角 180°）时不点亮并说明原因', !advOff.active && advOff.detail.includes('离岸'), advOff.detail)

  const inland = runSeries({ 5: { ...base, windDir: 265 }, 6: { ...base, windDir: 265 } }, { groundElev: 120, seaDirs: [] })
  check('内陆点即便 Marine 粗网格返回海温，也不点亮平流海雾', !inland.paths.find((p) => p.key === 'advection').active)
}

/* ---------- 3. 雨后不加成：只给背景提醒，不单独抬升 verdict ---------- */
{
  const wetBase = { t2m: 20, td2m: 18.4, rh2m: 90, low: 8, mid: 40, wind10: 2, precipPrev6: 3.5 } // 差一点点不达标且中云多
  const a = runSeries({ 5: wetBase, 6: wetBase }, { groundElev: 20 })
  const b = runSeries({ 5: { ...wetBase, precipPrev6: 0 }, 6: { ...wetBase, precipPrev6: 0 } }, { groundElev: 20 })
  check('雨后降水不作为加分路径（雨后与非雨后的结论档位一致）', a.verdict === b.verdict && onlyFog(a) === onlyFog(b), `${a.verdict} vs ${b.verdict}`)
  check('有雨后降水时在 guide 给出「雨后不作为加分项/低云碎云」提醒', a.guide.some((g) => g.includes('雨后')))
}

/* ---------- 4. 高原地下气压层排除（拉萨 groundElev=3650，1000 hPa 在地下） ---------- */
{
  const tibet = runSeries({
    5: { groundNote: '', t2m: -2, td2m: -3.8, rh2m: 80, wind10: 2, z1000: 200, rh1000: 99, z925: 2400, rh925: 100, z850: 3800, rh850: 45, mid: 0 }
  }, { groundElev: 3650, sunriseMs: null })
  const val = tibet.paths.find((p) => p.key === 'valley')
  check('拉萨地下 1000/925 hPa 外插层绝不被当成「脚下饱和山谷」', !val.active, val.detail)

  // 若 850 hPa（海拔 3750 m，离地 100 m）饱和且地面干爽，850 是真实地上层 → 山谷路允许点亮
  const tibetOk = runSeries({
    5: { t2m: 5, td2m: 0.5, rh2m: 62, wind10: 2, z1000: 200, rh1000: 99, z925: 2500, rh925: 99, z850: 3750, rh850: 98 }
  }, { groundElev: 3650, sunriseMs: null })
  check('高原真正位于地面之上的气压层（z850=3750 > 3650）仍可用于山谷云海', tibetOk.paths.find((p) => p.key === 'valley').active, tibetOk.paths.find((p) => p.key === 'valley').detail)
}

/* ---------- 5. 山谷云海：山顶干爽、脚下饱和，机位在雾顶之上 ---------- */
{
  const r = runSeries({
    5: { t2m: 14, td2m: 10, rh2m: 72, wind10: 3, mid: 10, z925: 720, rh925: 98, z850: 1500, rh850: 50, z1000: 100, rh1000: 100 }
  }, { groundElev: 1000, sunriseMs: SR })
  check('海拔 1000 m 机位：925 hPa（720 m）饱和且机位干爽时点亮山谷云海', r.paths.find((p) => p.key === 'valley').active)
  check('山谷云海机位相对位置为 aboveTop 且给出海拔区间', r.height.relative === 'aboveTop' && r.height.aslTo !== null && r.height.aslTo <= 1000, JSON.stringify(r.height))
}

/* ---------- 6. 半夜起雾、日出前散：不误导用户只踩日出点到场 ---------- */
{
  const r = runSeries({
    1: { t2m: 18, td2m: 17.8, rh2m: 99, low: 60, wind10: 1 },
    2: { t2m: 18, td2m: 17.8, rh2m: 99, low: 60, wind10: 1 },
    3: { t2m: 18, td2m: 17.8, rh2m: 99, low: 60, wind10: 1 }
  }, { groundElev: 15, sunriseMs: Date.parse('2026-12-31T06:30:00+08:00') })
  check('半夜雾窗识别为 01:00–04:00 且 goldenFrom 为空', r.times.found && r.times.startHm === '01:00' && r.times.endHm === '04:00' && r.times.goldenFrom === '', JSON.stringify(r.times))
  check('goldenNote 明确提示可能在日出前转淡、别只踩日出点', r.times.goldenNote.includes('转淡') || r.times.goldenNote.includes('散雾'), r.times.goldenNote)
}

/* ---------- 7. 文案 lint 不变量（含 times / height / paths 全字段扫描） ---------- */
{
  const BANNED = ['预报', '概率', '一定', '必然', '将出现', '肯定会', '准没错']
  const NEED_ONE = ['潜势', '符合度', '可能', '参考', '不是']
  let n = 0
  let bad = 0
  for (const spread of [0.2, 0.8, 1.6, 4]) {
    for (const w of [0.5, 3, 6.5, 11]) {
      for (const mid of [0, 20, 60]) {
        for (const sst of [null, 19.5, 28]) {
          for (const elev of [5, 800]) {
            const ov = { t2m: 22, td2m: 22 - spread, rh2m: 96 - spread * 4, low: 35, mid, wind10: w, windDir: 180, sst, z1000: elev + 100, rh1000: 80, z925: elev + 800, rh925: 60 }
            const r = runSeries({ 5: ov, 6: ov }, { groundElev: elev, seaDirs: sst != null ? [180] : [] })
            const textAll = [...r.guide, r.times.summary, r.times.goldenNote, r.height.rangeText, r.height.relativeText, r.height.tipText, ...r.paths.map((p) => p.detail)].join(' ')
            const hitBad = BANNED.filter((w) => textAll.includes(w))
            const u = r.basis.filter((b) => b.state === 'ok' || b.state === 'no')
            const okNeed = NEED_ONE.some((k) => r.guide.join(' ').includes(k))
            const okMiss = r.dataStatus === 'ok' || ['数据不足', '不完整', '实验性', '没有数据', '没有海温', '缺测', '没有观测'].some((k) => r.guide.join(' ').includes(k))
            if (hitBad.length || !okNeed || !okMiss || r.total !== u.length || (r.pct != null && r.pct !== Math.round(r.hit / r.total * 100))) {
              bad++
              if (bad <= 3) console.log('  文案违规样例:', hitBad, okNeed, okMiss, r.dataStatus)
            }
            n++
          }
        }
      }
    }
  }
  check(`雾卡多参数穷举（${n} 组，含全部展示字段）0 文案与自洽性违规`, bad === 0, `违规 ${bad} 组`)
}

/* ---------- 8. METAR 解析与趋势（真实海口浓雾报文格式） ---------- */
{
  const rep = parseMetar('2026-12-31T01:00:00.000Z', 'METAR ZJHK 310100Z 00000MPS 0200 R09/0225N FG VV003 17/16 Q1018 BECMG TL0140 0800 BKN005')
  check('METAR 0200 解析为 200 m、FG=true、静风 0 m/s、VV003 换算 91 m、RVR 225 m',
    rep !== null && rep.visM === 200 && rep.fg && rep.windMps === 0 && rep.vvM === 91 && rep.rvrMinM === 225)
  check('BECMG TL0140 解析为北京时 09:40，且不污染当前天气能见度',
    rep !== null && rep.trends.length === 1 && rep.trends[0].untilHm === '09:40' && rep.visM === 200, JSON.stringify(rep?.trends))

  const cross = parseMetar('2026-12-31T16:00:00.000Z', 'METAR ZJHK 311600Z 02003MPS 5000 SCT010 20/18 Q1017 BECMG TL2400 3000 BKN020')
  check('趋势段 BKN020 不被当成当前云底；TL2400 跨日换算为北京次日 08:00',
    cross !== null && cross.cloudBaseM === null && cross.trends[0]?.untilHm === '08:00' && new Date(cross.trends[0].untilMs).toISOString() === '2027-01-01T00:00:00.000Z')

  const cold = parseMetar('2027-01-01T00:00:00Z', 'METAR ZBAA 010000Z 27010KT 1/4SM R01/0200FT FG BKN002 M05/M08 Q1012 TEMPO 1200 VV003')
  check('零下温湿（M05/M08→-5/-8°C）与 KT 风（10KT→5.1 m/s）换算正确',
    cold !== null && cold.t2m === -5 && cold.td2m === -8 && Math.abs(cold.windMps - 5.1) < 0.05, JSON.stringify({ t: cold?.t2m, td: cold?.td2m, w: cold?.windMps }))

  // TEMPO 中含 SM 的能见度也应能解析（美国/国际混合报文）
  const nowMs = Date.parse('2026-12-31T02:00:00.000Z')
  const r1 = parseMetar('2026-12-31T01:00:00.000Z', 'METAR ZJHK 310100Z 00000MPS 0300 FG VV002 17/17 Q1017 BECMG TL0230 2000')
  const r2 = parseMetar('2026-12-31T01:30:00.000Z', 'METAR ZJHK 310130Z 00000MPS 0600 FG VV003 17/17 Q1017 BECMG TL0330 4000')
  const brief = summarizeAirport([r1, r2].filter(Boolean), { id: 'ZJHK', name: '海口机场', distKm: 20.8 }, nowMs)
  check('summarizeAirport 汇总最近报文与 2 条未过期趋势', brief.latest?.visText === '600 米' && brief.trends.length === 2 && brief.fogIn3h === true, JSON.stringify({ v: brief.latest?.visText, t: brief.trends.length }))
  const rExpired = parseMetar('2026-12-31T01:00:00.000Z', 'METAR ZJHK 310100Z 00000MPS 0300 FG VV002 BECMG TL0130 2000')
  const briefExp = summarizeAirport([rExpired].filter(Boolean), { id: 'ZJHK', name: '海口机场', distKm: 20.8 }, nowMs)
  check('summarizeAirport 过滤已过期（早于当前时刻）的趋势段', briefExp.trends.length === 0, JSON.stringify(briefExp.trends))
  // reportMs = 12-31 16:00 UTC（北京 01-01 00:00）发布 BECMG TL0200：指 UTC 次日凌晨 02:00 = 北京 01-01 10:00
  check('resolveTrendUtc 正确识别北京时间跨午夜场景下的次日 UTC 时刻', resolveTrendUtc(Date.parse('2026-12-31T16:00:00Z'), 2, 0) === Date.parse('2027-01-01T02:00:00Z'), hmBj(resolveTrendUtc(Date.parse('2026-12-31T16:00:00Z'), 2, 0)))
}

/* ---------- 9. 词条防刷屏、互不重叠与 Top 5 排序保护 ---------- */
{
  const byKey = (k) => PHENOMENA.find((p) => p.key === k)
  const cs = byKey('cloudsea'), ld = byKey('lightdust'), fb = byKey('fogbow')
  const ctx = (o = {}) => ({
    kind: 'sunrise', score: 60, high: 10, mid: 10, low: 30, aod: 0.2, pop: 10, rh: 90, vis: 24,
    cape: null, sunEl: 0, crep: 0, pillar: 0, clarity: 50, rainbow: 0, cloudBaseLow: 100,
    spread: 3, faceOff: false, antiFace: 0, layers: [], t2m: 20, td2m: 19, ...o
  })
  check('cloudsea 新判据在 d=1.2/low=50/mid=10 时返回 2', cs.match(ctx({ t2m: 20, td2m: 18.8, low: 50 })) === 2)
  check('cloudsea 在旧判据边界（m.rh 90, m.low 50 但 ECMWF d=2.5）不再误报', cs.match(ctx({ t2m: 20, td2m: 17.5, rh: 90, low: 50 })) === 0)

  let overlapCount = 0
  let fogbowSpamHigh = false
  for (const d of [0, 0.2, 0.4, 0.8, 1, 1.2, 2, 4]) {
    for (const low of [0, 10, 15, 20, 30, 44, 45, 50, 60, 80]) {
      for (const mid of [0, 20, 25, 40]) {
        const c = ctx({ t2m: 20, td2m: 20 - d, low, mid })
        if (cs.match(c) > 0 && ld.match(c) > 0) overlapCount++
      }
    }
  }
  check('cloudsea 与 lightdust 在所有低云/露点差组合上零重叠', overlapCount === 0, `重叠 ${overlapCount} 次`)
  check('fogbow 雾虹判据不含 GFS 能见度依赖', fb.match(ctx({ t2m: 20, td2m: 19.8, low: 60, mid: 10, vis: 24 })) === 1 && fb.match(ctx({ t2m: 20, td2m: 19.8, low: 10, mid: 10, vis: 0.5 })) === 0)

  // Top 5 保护：霞光高分/中高分场景里，轻雾/雾虹不得挤掉火烧云/小烧词条
  const sunsetBurn = matchPhenomena(ctx({ kind: 'sunset', score: 82, t2m: 20, td2m: 19.8, low: 60, mid: 10 }), 'lowSun')
  check('78–87 分霞光场景火烧云词条仍在 Top 5 内（不被雾词条挤掉）', sunsetBurn.some((t) => t.key === 'burn'), sunsetBurn.map((t) => t.key).join(','))

  // when 文本与 match 阈值同步
  check('三条词条 when 文案与实际阈值同步', cs.when.includes('1.2') && ld.when.includes('1.0') && fb.when.includes('0.4'))
}

/* ---------- 10. 主分隔离证明：wind10 单位换算绝不改变 scoreOf ---------- */
{
  const baseM = { high: 62, mid: 20, low: 8, aod: 0.12, pop: 5, rh: 70, t2m: 24, td2m: 23, vis: 12 }
  check('scoreOf 不受 wind10 数值影响（wind10=1 vs wind10=3.6 分数逐分相同）',
    scoreOf({ ...baseM, wind10: 1 }) === scoreOf({ ...baseM, wind10: 3.6 }))
}

try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ }


/* 追加护栏（2027-01-01 无头浏览器实测发现后回归）：无路径点亮时不得因 basis 百分比给「潜势偏弱」 */
{
  const dayStart = Date.parse('2027-01-02T00:00:00+08:00')
  // 复现三亚案例特征：部分湿度条目 ok 但露点差/风/低云不足以点亮任何路径
  const hours = Array.from({ length: 13 }, (_, h) => ({
    ms: dayStart + h * 3600e3,
    t2m: 26, td2m: 22.7, rh2m: 81, low: 40, mid: 20, high: 20,
    wind10: 4.416666666666667, windDir: 90,
    precipMm: 0, precipPrev6: 0,
    rh1000: 84, t1000: 25.5, z1000: 115,
    rh975: 78, z975: 320, rh925: 72, t925: 24, z925: 780, rh850: 60, t850: 18, z850: 1520,
    iconD2m: 4.2, iconLow: 40, sst: 27.5
  }))
  const r = computeFog({ hours, groundElev: 4, lat: 18.3, lon: 109.5, sunriseMs: Date.parse('2027-01-02T07:05:00+08:00'), seaDirs: [180, 225] })
  check('回归：无路径点亮时即使 pct≥50 结论也为 none',
    r.paths.every((p) => !p.active) && r.verdict === 'none' && r.pct != null && r.pct >= 50,
    `verdict=${r.verdict} pct=${r.pct} paths=${r.paths.filter((p) => p.active).length}`)
  const allStr = JSON.stringify([r.paths, r.basis, r.guide, r.times, r.height, r.verdictText])
  check('回归：用户可见文案不含「冷面」旧术语与长浮点小数', !allStr.includes('冷面') && !/\d+\.\d{3,}/.test(allStr))
}

/* 真实数据回放回归（2027-01-01 存档）：2026-12-31 清晨海口假日海滩坐标真实 ECMWF+ICON+Marine 序列
   对照同址就近机场 ZJHK 真实 AVWX METAR 报文（用户当日实拍超级平流雾的早晨）。零网络依赖。 */
{
  const fxPath = path.join(ROOT, 'tools/fixtures/haikou-2026-12-31-fog.json')
  const fx = JSON.parse(fs.readFileSync(fxPath, 'utf8'))
  const opts = {
    groundElev: fx.groundElev, lat: fx.lat, lon: fx.lon, sunriseMs: fx.sunriseMs, seaDirs: fx.seaDirs
  }
  const r = computeFog({ hours: fx.points, ...opts, sourceLabel: '12-31 海口真实历史序列回放' })
  check('12-31 真实数据：整卡结论为潜势较高（strong）且数据完整', r.verdict === 'strong' && r.dataStatus === 'ok', `verdict=${r.verdict} status=${r.dataStatus}`)
  check('12-31 真实数据：雾窗 00:00–10:00，黄金重叠段 06:28–08:28',
    r.times.found && r.times.startHm === '00:00' && r.times.endHm === '10:00' && r.times.goldenFrom === '06:28' && r.times.goldenTo === '08:28',
    JSON.stringify(r.times))
  check('12-31 真实数据：雾顶离地 120–330 m（甜区，对应楼尖穿雾）',
    r.height.topBand === 'sweet' && r.height.aglFrom === 120 && r.height.aglTo === 330, JSON.stringify(r.height))

  // 逐小时用生产 parseMetar 解析 ZJHK 真实报文里的 FG（雾）作为真值，与生产 computeFog 单小时结果对碰
  let compared = 0, matchCnt = 0, tpCnt = 0
  for (const p of fx.points) {
    const hr = new Date(p.ms + 8 * 3600e3).getUTCHours()
    const m = fx.metarReports.find((rep) => {
      const rh = new Date(rep.obsTime * 1000 + 8 * 3600e3).getUTCHours()
      return rh === hr && rep.obsTime * 1000 >= Date.parse('2026-12-31T00:00:00+08:00') && rep.obsTime * 1000 < Date.parse('2026-12-31T12:00:00+08:00')
    })
    if (!m) continue
    const truthFg = parseMetar(m.reportTime, m.rawOb).fg
    const one = computeFog({ hours: [p], ...opts, sourceLabel: '12-31 单小时核对' })
    const predFog = one.paths.some((x) => x.active)
    compared++
    if (predFog === truthFg) matchCnt++
    if (truthFg && predFog) tpCnt++
  }
  check('12-31 真实 METAR 逐小时真值对照：有报文的小时 100% 吻合且认出全部 10 个报雾小时',
    compared >= 11 && matchCnt === compared && tpCnt === 10, `比对 ${compared} 小时，吻合 ${matchCnt}，报雾认出 ${tpCnt}/10`)

  // 证明旧 GFS 能见度判据在这份真实数据上彻底失效：GFS 全程报 ~24 km 能见度
  check('12-31 真实数据：GFS 能见度整个上午假报 >20 km（旧 vis 判据必哑火）',
    fx.gfsVisMeters.every((v) => typeof v === 'number' && v > 20000), JSON.stringify(fx.gfsVisMeters.slice(0, 4)))

  // 雾虹/云海词条在当天 07:00 的真实上下文下能正常触发，且薄霭不与云海重叠
  const p7 = fx.points.find((p) => new Date(p.ms + 8 * 3600e3).getUTCHours() === 7)
  const ctx7 = {
    kind: 'sunrise', score: 70, high: p7.high ?? 0, mid: p7.mid ?? 0, low: p7.low ?? 0, aod: 0.2, pop: 10,
    rh: p7.rh2m, vis: fx.gfsVisMeters[7] / 1000, cape: null, sunEl: -1,
    crep: 0, pillar: 0, clarity: 0, rainbow: 0, cloudBaseLow: null, spread: p7.t2m - p7.td2m,
    faceOff: false, antiFace: 0, layers: [], t2m: p7.t2m, td2m: p7.td2m
  }
  const mByKey = (k) => PHENOMENA.find((x) => x.key === k).match(ctx7)
  check('12-31 真实数据：cloudsea 与 fogbow 词条触发，lightdust 因低云 100% 不与云海重叠',
    mByKey('cloudsea') === 2 && mByKey('fogbow') === 1 && mByKey('lightdust') === 0,
    `cloudsea=${mByKey('cloudsea')} fogbow=${mByKey('fogbow')} lightdust=${mByKey('lightdust')}`)
}

// 趋势「次日」标签按查看时刻重算的回归测试
{
  const info = { id: 'ZJHK', name: '海口机场', distKm: 20 }
  // 北京 12-31 23:00（UTC 15:00）发报，BECMG TL2350 = UTC 23:50 = 北京 01-01 07:50
  const raw = 'METAR ZJHK 311500Z 02001MPS 0400 FG VV004 16/16 Q1013 BECMG TL2350 0600'
  const rep = parseMetar('2026-12-31T15:00:00.000Z', raw)
  const viewSameDay = summarizeAirport(rep ? [rep] : [], info, Date.parse('2026-12-31T23:10:00+08:00'))
  const viewAfterMidnight = summarizeAirport(rep ? [rep] : [], info, Date.parse('2027-01-01T00:53:00+08:00'))
  check('METAR 趋势「次日」按查看日期算：23:10 看标「次日 07:50」，00:53 看改标当天「07:50」',
    viewSameDay.trends[0]?.text.includes('次日 07:50') === true &&
    viewAfterMidnight.trends[0]?.text.includes('至 07:50') === true &&
    !viewAfterMidnight.trends[0]?.text.includes('次日'),
    JSON.stringify({ a: viewSameDay.trends[0]?.text, b: viewAfterMidnight.trends[0]?.text }))
}

/* ---------- 审计补充回归（2027-01-01 全代码逐段检查修复项） ---------- */
{
  // FZFG 冻雾
  const fz = parseMetar('2027-01-01T00:00:00Z', 'METAR ZBAA 010000Z 00000MPS 0400 FZFG VV002 M03/M03 Q1020')
  check('FZFG 冻雾识别为 fg=true 且能见度 400 m', !!fz && fz.fg === true && fz.visM === 400, JSON.stringify(fz && { fg: fz.fg, vis: fz.visM }))

  // 雾虹时段归属：scope 落回 any 时「出现时间」会误写「全天」
  const fbItem = PHENOMENA.find((p) => p.key === 'fogbow')
  check('雾虹归入 lowSun：日出写「日出前后」、日落写「日落前后」，不再是「全天」',
    scopeOf(fbItem) === 'lowSun' && hoursOf(fbItem, 'dawn') === '日出前后' && hoursOf(fbItem, 'lowSun') === '日落前后',
    `scope=${scopeOf(fbItem)} dawn=${hoursOf(fbItem, 'dawn')} lowSun=${hoursOf(fbItem, 'lowSun')}`)

  // 海雾路中云 30%（>辐射路的 25，但在海雾放宽的 ≤35 内）时，路径点亮且依据不再自相矛盾标 ✗
  const sea = runSeries({
    5: { t2m: 22, td2m: 20.5, rh2m: 92, low: 50, mid: 30, wind10: 6, windDir: 270, sst: 20 }
  }, { groundElev: 5, seaDirs: [270] })
  const advHit = sea.paths.find((p) => p.key === 'advection')
  const midBasis = sea.basis.find((b) => b.label.includes('中云量'))
  check('海雾路中云 30%：海雾路径点亮且「中云量」依据同步判 ok（阈值 ≤35 已写入 need）',
    advHit.active && midBasis.state === 'ok' && midBasis.need.includes('35'),
    JSON.stringify({ adv: advHit.active, st: midBasis.state, need: midBasis.need }))

  // 露点差缺测（只有 RH）时应标 missing（?），不能当成不满足（✗）
  const onlyRh = computeFog({
    hours: [{ ...mkHour(5), t2m: null, td2m: null, rh2m: 90 }],
    groundElev: 10, lat: 20, lon: 110, sunriseMs: SR, seaDirs: [180]
  })
  const b0 = onlyRh.basis.find((b) => b.label.includes('近地面水汽'))
  check('露点差缺测只有 RH 时依据标 missing（不再误判 ✗）且不计入百分比分母',
    b0.state === 'missing' && !onlyRh.basis.filter((b) => b.state === 'ok' || b.state === 'no').includes(b0),
    JSON.stringify({ state: b0.state, value: b0.value }))

  // fogdata：ECMWF 请求失败时用 ICON 同小时温湿/风降级补齐，并标记 degraded
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const u = String(input instanceof Request ? input.url : input)
    const jsonRes = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.includes('marine-api.open-meteo.com')) return jsonRes({ hourly: { time: [], sea_surface_temperature: [] } })
    if (u.includes('models=ecmwf_ifs025')) return new Response('upstream fail', { status: 500 })
    if (u.includes('models=icon_seamless')) {
      const time = Array.from({ length: 13 }, (_, h) => `2027-01-05T${String(h).padStart(2, '0')}:00`)
      const hourly = {
        time,
        temperature_2m: time.map(() => 17),
        dew_point_2m: time.map(() => 16.8),
        relative_humidity_2m: time.map(() => 99),
        cloud_cover_low: time.map(() => 90),
        wind_speed_10m: time.map(() => 1.8), // km/h → 0.5 m/s
        wind_direction_10m: time.map(() => 90),
        relative_humidity_975hPa: time.map(() => 86),
        geopotential_height_975hPa: time.map(() => 325),
        relative_humidity_950hPa: time.map(() => 80),
        geopotential_height_950hPa: time.map(() => 560)
      }
      return jsonRes({ hourly, hourly_units: { wind_speed_10m: 'km/h' }, elevation: 12 })
    }
    return new Response('{}', { status: 404 })
  }
  try {
    const series = await loadFogOnlineSeries(20.1, 110.3, '2027-01-05')
    const pt = series && series.points[6]
    check('fogdata：ECMWF 失败时用 ICON 温湿/风向与 km/h→m/s 风速降级补齐并标记 degraded',
      !!series && series.degraded === true && !!pt && pt.t2m === 17 && pt.rh2m === 99 && pt.windDir === 90 && Math.abs(pt.wind10 - 0.5) < 1e-6,
      JSON.stringify({ degraded: series && series.degraded, pt: pt && { t: pt.t2m, rh: pt.rh2m, w: pt.wind10, wd: pt.windDir } }))
  } finally {
    globalThis.fetch = origFetch
  }
}

if (failures) {
  console.error(`\n❌ 雾卡/METAR 单测：通过 ${passed} 项，失败 ${failures} 项`)
  process.exit(1)
}
console.log(`\n✅ 雾卡/METAR 单测全部通过（${passed} 项）`)
