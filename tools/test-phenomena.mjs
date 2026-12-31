#!/usr/bin/env node
/**
 * 天象词条回归测试（云遮挡闸门 + 派生机会分 + 文案/代码自洽）。
 * 跑法：node tools/test-phenomena.mjs
 *
 * 背景（2027-01-01）：不少词条只看「高云 + AOD + 分数」却不检查低云/中云遮挡，
 * 于是全阴（低95/中95/高90）还会出现「回光返照 / 幻日环 / 舞台光 / 玫瑰金 / 日晕」等
 * 需要直射阳光的卡片，而云隙光/日柱/彩虹的派生分也把中低云算得太轻。
 * 本测试锁住：① 厚云下这些词条一律不命中；② 正常天气下它们仍能命中（没修成死词条）；
 * ③ when 文案里的阈值数字与代码一致（防负优化四件套第 2 条）。
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mspa-pheno-test-'))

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

const S = await loadTs('src/lib/forecast/scoring.ts', 'scoring')
const { PHENOMENA, matchPhenomena, matchOtherTimes } = await loadTs('src/data/forecast/phenomena.ts', 'pheno')
const byKey = Object.fromEntries(PHENOMENA.map((p) => [p.key, p]))

function layer(level, height, cover, code, genus, t, lit = true) {
  return { level, height, cover, rh: 90, t, td: t - 2, code, genus, species: '', base: null, top: null, lit, note: '' }
}

/** 用真实 scoring 派生分构造上下文；score 可显式给，便于单独测云遮挡闸门 */
function mk(o = {}) {
  const m = {
    high: o.high ?? 0, mid: o.mid ?? 0, low: o.low ?? 0, rh: 60, pop: o.pop ?? 10,
    t2m: 20, td2m: 14, wind10: 2, vis: o.vis ?? 30, aod: o.aod ?? 0.2
  }
  const sun = { el: o.el ?? 0, az: 250 }
  const layers = o.layers ?? []
  return {
    kind: o.kind ?? 'sunset',
    score: o.score ?? S.scoreOf(m),
    high: m.high, mid: m.mid, low: m.low, aod: m.aod, pop: m.pop,
    rh: m.rh, vis: m.vis, cape: o.cape ?? 800,
    sunEl: sun.el,
    crep: S.crepuscularOf(m, sun, { face: 0.95, cloudBase: o.cloudBase ?? 1200 }),
    pillar: S.pillarOf(m, sun, layers),
    clarity: S.clarityOf(m),
    rainbow: S.rainbowOf(m, { el: o.rainbowEl ?? 25, az: 120 }, o.cape ?? 800, o.rainNear ?? false),
    cloudBaseLow: o.cloudBase ?? 1200,
    spread: o.spread ?? 3,
    faceOff: o.faceOff ?? false,
    antiFace: o.antiFace ?? 0.9,
    layers, t2m: m.t2m, td2m: m.td2m
  }
}

/* 每条需要「阳光/天空没被挡」的词条：理想天气（基准） + 三种挡光明细 */
const IDEAL = {
  halo: { el: 20, high: 55, low: 15, mid: 20 },
  sundog: { el: 20, high: 55, low: 15, mid: 20 },
  circumzenithal: { el: 25, high: 55, low: 15, mid: 20 },
  halo46: { el: 20, high: 65, low: 15, mid: 20 },
  parhelic: { el: 10, high: 55, low: 15, mid: 20 },
  circumhorizon: { el: 62, high: 50, low: 10, mid: 10 },
  iridescence: { el: 25, high: 20, low: 15, mid: 45, aod: 0.2, pop: 10, layers: [layer(700, 4500, 45, 'Ac', '高积云', -5)] },
  goldedge: { el: 10, high: 20, low: 20, mid: 40, score: 40 },
  pinkdusk: { el: 0, high: 50, low: 20, mid: 30, aod: 0.15, score: 60, layers: [layer(300, 9000, 50, 'Ci', '卷云', -40)] },
  afterglow: { el: -3, kind: 'sunset', high: 40, low: 15, mid: 30 },
  sunriseglow: { el: -3, kind: 'sunrise', high: 40, low: 15, mid: 30 },
  venusbelt: { el: -4, high: 30, low: 15, mid: 30 },
  goldenhour: { el: 4, high: 20, low: 25, mid: 40 },
  bluehour: { el: -6, high: 20, low: 25, mid: 40 },
  greenslash: { el: 0, high: 20, low: 5, mid: 15, vis: 30 },
  rosegold: { el: 2, high: 40, low: 25, mid: 40, aod: 0.18 },
  glitter: { el: 2, high: 20, low: 15, mid: 30 },
  moonhalo: { el: -15, high: 50, low: 20, mid: 25, pop: 10 },
  mooncorona: { el: -15, high: 20, low: 20, mid: 50, pop: 10, layers: [layer(700, 4500, 45, 'Ac', '高积云', -5)] },
  rainbow: { el: 25, rainbowEl: 25, low: 15, mid: 30, high: 20, pop: 60, cape: 1300, rainNear: true },
  doublerainbow: { el: 25, rainbowEl: 25, low: 15, mid: 30, high: 20, pop: 60, cape: 1300, rainNear: true },
  pillar: { el: 2, low: 10, mid: 20, high: 50, layers: [layer(500, 5500, 40, 'Ci', '卷云', -22), layer(300, 9000, 30, 'Ci', '卷云', -42)] },
  crepuscular: { el: 0, low: 10, mid: 50, high: 30 },
  anticrepuscular: { el: 0, low: 10, mid: 50, high: 30, antiFace: 0.9 },
  stage: { el: 2, low: 20, mid: 40, high: 30 },
  knife: { el: 2, low: 0, mid: 40, high: 30, aod: 0.1, pop: 5 },
  sunbeam: { el: 2, low: 10, mid: 50, high: 30 },
  cloudshadow: { el: 2, low: 25, mid: 40, high: 30 },
  skylight: { el: 0, low: 35, mid: 10, high: 10 }
}

const BLOCKED = {
  '全阴(低95/中95/高90)': { low: 95, mid: 95, high: 90 },
  '低云挡死(低92/中10/高55)': { low: 92, mid: 10, high: 55 },
  '中云挡死(低10/中95/高45)': { low: 10, mid: 95, high: 45 }
}

console.log('\n— 云遮挡闸门：厚云时不应命中 —')
for (const [key, ideal] of Object.entries(IDEAL)) {
  const p = byKey[key]
  if (!p) { check(key + ' 存在', false); continue }
  check(`${key} 理想天气可命中`, p.match(mk(ideal)) > 0, `match=${p.match(mk(ideal))}`)
}
for (const [bname, blk] of Object.entries(BLOCKED)) {
  for (const [key, ideal] of Object.entries(IDEAL)) {
    const c = mk({ ...ideal, high: blk.high, mid: blk.mid, low: blk.low })
    const v = byKey[key].match(c)
    check(`${key}｜${bname} → 0`, v === 0, `match=${v}`)
  }
}

console.log('\n— 派生机会分：下层云遮挡 —')
{
  const open = mk({ el: 0, low: 10, mid: 0, high: 45 })
  const blocked = mk({ el: 0, low: 10, mid: 95, high: 45 })
  check('云隙光：中云 95 挡住高云缝（< 45）', blocked.crep < 45, `crep=${blocked.crep}`)
  check('云隙光：中云打开时仍正常（≥45）', open.crep >= 45, `crep=${open.crep}`)
  check('云隙光：中云遮挡后分数低于打开时', blocked.crep < open.crep)

  const pOpen = mk({ el: 2, low: 10, mid: 20, high: 50, layers: [layer(500, 5500, 40, 'Ci', '卷云', -22)] })
  const pBlocked = mk({ el: 2, low: 10, mid: 95, high: 50, layers: [layer(500, 5500, 40, 'Ci', '卷云', -22)] })
  check('日柱：中云 95 时 < 35', pBlocked.pillar < 35, `pillar=${pBlocked.pillar}`)
  check('日柱：中云 20 时 ≥ 35', pOpen.pillar >= 35, `pillar=${pOpen.pillar}`)

  const rOpen = mk({ rainbowEl: 25, low: 15, mid: 30, pop: 60, cape: 1300, rainNear: true })
  const rLow = mk({ rainbowEl: 25, low: 92, mid: 10, pop: 60, cape: 1300, rainNear: true })
  const rMid = mk({ rainbowEl: 25, low: 10, mid: 95, pop: 60, cape: 1300, rainNear: true })
  check('彩虹：低云 92 时 < 35', rLow.rainbow < 35, `rainbow=${rLow.rainbow}`)
  check('彩虹：中云 95 时 < 35', rMid.rainbow < 35, `rainbow=${rMid.rainbow}`)
  check('彩虹：正常阵雨 ≥ 35', rOpen.rainbow >= 35, `rainbow=${rOpen.rainbow}`)
}

console.log('\n— 显示层：全阴/挡光时 Top 5 不出现靠阳光的卡片 —')
{
  const blockedKeys = new Set(Object.keys(IDEAL))
  const layersOvercast = [
    layer(850, 1500, 95, 'St', '层云', 12, false),
    layer(700, 3000, 95, 'Ns', '雨层云', 3, false),
    layer(300, 9000, 90, 'Cs', '卷层云', -38, false)
  ]
  const overcast = mk({ low: 95, mid: 95, high: 90, el: 0, pop: 80, aod: 0.35, layers: layersOvercast, cloudBase: 600 })
  const tips = matchPhenomena(overcast, 'lowSun')
  check('全阴日落 Top 5 无任何靠阳光的词条', tips.every((t) => !blockedKeys.has(t.key)),
    tips.map((t) => t.key).join(','))
  check('全阴日落仍有云形态词条可看', tips.length > 0, `len=${tips.length}`)

  const dayBlocked = mk({ low: 10, mid: 95, high: 45, el: 30, kind: 'sunrise' })
  check('中云挡死的白天「其它时段」不报日晕族', matchOtherTimes(dayBlocked, 'day').length === 0,
    matchOtherTimes(dayBlocked, 'day').map((t) => t.key).join(','))
  const nightBlocked = mk({ low: 90, mid: 10, high: 55, el: -15, pop: 10 })
  check('低云挡死的夜间「其它时段」不报月晕/月华', matchOtherTimes(nightBlocked, 'night').length === 0,
    matchOtherTimes(nightBlocked, 'night').map((t) => t.key).join(','))
}

console.log('\n— 死词条修复：烧空（放空）在真实日落高度可触发 —')
{
  const p = byKey['noshow']
  const base = { el: -0.74, score: 20, high: 40, mid: 50, low: 30 }
  check('烧空：el=-0.74、低分、有云 → 命中', p.match(mk(base)) > 0)
  check('烧空：el=0.5（太阳还在地平线上）→ 0', p.match(mk({ ...base, el: 0.5 })) === 0)
  check('烧空：综合分 45 → 0', p.match(mk({ ...base, score: 45 })) === 0)
  check('烧空：云量和 25%（全晴）→ 0', p.match(mk({ ...base, high: 15, mid: 5, low: 5 })) === 0)
  check('烧空：when 写明 太阳高度 ≤0°', p.when.includes('太阳高度 ≤0°'))
}

console.log('\n— 死词条修复：环地平弧在太阳最高时段（≥58°）可触发且排得进前 2 —')
{
  const p = byKey['circumhorizon']
  const peak = mk({ el: 62, high: 55, low: 10, mid: 10 })
  const low30 = mk({ el: 30, high: 55, low: 10, mid: 10 })
  const peak57 = mk({ el: 57, high: 55, low: 10, mid: 10 })
  check('环地平弧：el=62 命中', p.match(peak) > 0)
  check('环地平弧：el=57 不命中', p.match(peak57) === 0)
  const peakTips = matchOtherTimes(peak, 'day')
  check('高峰时段单独评估：环地平弧进前 2', peakTips.some((t) => t.key === 'circumhorizon'), peakTips.map((t) => t.key).join(','))
  const merged = matchOtherTimes([low30, peak], 'day')
  check('双时段合并：环地平弧进前 2', merged.some((t) => t.key === 'circumhorizon'), merged.map((t) => t.key).join(','))
  check('双时段合并：仍保留最常见的晕族', merged.some((t) => t.key === 'circumzenithal' || t.key === 'halo'), merged.map((t) => t.key).join(','))
  check('只传 30° 时段：不报环地平弧', !matchOtherTimes(low30, 'day').some((t) => t.key === 'circumhorizon'))
  check('空上下文数组返回空', matchOtherTimes([], 'day').length === 0)
}

console.log('\n— 文案/代码自洽：when 里写的阈值必须能对上代码 —')
{
  const TEXT = {
    halo: '低云+中云 ≤60%',
    sundog: '低云+中云 ≤60%',
    circumzenithal: '低云+中云 ≤60%',
    halo46: '低云+中云 ≤60%',
    parhelic: '低云+中云 ≤60%',
    circumhorizon: '低云+中云 ≤60%',
    moonhalo: '低云+中云 ≤60%',
    pinkdusk: '低云+中云 ≤85%',
    afterglow: '低云+中云 ≤85%',
    sunriseglow: '低云+中云 ≤85%',
    goldedge: '低云 ≤50%、中云 ≤80%',
    iridescence: '低云 ≤35%、中云 ≤70%',
    venusbelt: '中云 ≤50%',
    goldenhour: '低云+中云 ≤85%',
    bluehour: '低云+中云 ≤85%',
    greenslash: '低云 ≤8%、中云 ≤30%、高云 ≤50%',
    rosegold: '低云+中云 ≤85%',
    glitter: '低云 ≤25%、中云 ≤50%',
    mooncorona: '中云总量 ≤70%、低云 ≤35%、高云 ≤50%',
    rainbow: '低云+中云 50% 起折减、≥95% 视为全挡',
    pillar: '高/中/低云量',
    crepuscular: '中低云遮挡',
    skylight: '云隙光机会分 ≥45'
  }
  for (const [key, needle] of Object.entries(TEXT)) {
    const p = byKey[key]
    check(`${key} when 写明「${needle}」`, !!p && p.when.includes(needle), p ? p.when : 'missing')
  }
}

console.log(`\n${failures === 0 ? '✅' : '❌'} 天象词条测试：${passed} 项通过，${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
