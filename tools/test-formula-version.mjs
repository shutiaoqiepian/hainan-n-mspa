/**
 * 评分公式版本开关的契约测试（不需要框架）。
 *
 * 背景：2026-11-07 主人授权「为优化算法可以改公式」后，在 `ScoreOpts` 预埋了
 * `formula?: ScoreFormula`（当前只有 'v1'）。这个测试守四条不变量：
 *
 *   1. **不传 formula ≡ 历史 scoreOf**（逐位一致，老快照可复算）
 *   2. **显式传 'v1' ≡ 不传**（显式声明不改变任何数值）
 *   3. **未知版本必须抛错**，不许静默回退到 v1（否则会造出"假 v2"数据）
 *   4. **AGENTS.md 的 9 组自测基准未变**（公式本体没被这次改动碰到）
 *
 * 用法：node tools/test-formula-version.mjs
 */

import { mkdtempSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()

async function load() {
  const { build } = await import('esbuild')
  const tmp = mkdtempSync(path.join(tmpdir(), 'mspa-formula-'))
  const entry = path.join(tmp, 'entry.ts')
  await writeFile(entry, `
export { scoreOf, scoreOfAt } from '@/lib/forecast/scoring'
`, 'utf8')
  const outfile = path.join(tmp, 'm.mjs')
  await build({
    entryPoints: [entry], bundle: true, format: 'esm', platform: 'node',
    outfile, alias: { '@': path.join(ROOT, 'src') }, logLevel: 'error'
  })
  return import(pathToFileURL(outfile).href)
}

const M = await load()
let pass = 0, fail = 0
const check = (label, cond, detail) => {
  if (cond) { pass++; console.log('  ✅ ' + label) }
  else { fail++; console.log('  ❌ ' + label + (detail != null ? '  → ' + detail : '')) }
}

/** 覆盖各种情况：好天、无高云、厚云、高 AOD、高降水、全缺测 */
const SAMPLES = [
  { high: 62, mid: 20, low: 8, rh: 70, pop: 5, aod: 0.12 },
  { high: 3, mid: 5, low: 10, rh: 60, pop: 0, aod: 0.1 },
  { high: 20, mid: 10, low: 15, rh: 65, pop: 0, aod: 0.15 },
  { high: 66, mid: 30, low: 12, rh: 72, pop: 0, aod: 0.18 },
  { high: 60, mid: 20, low: 80, rh: 85, pop: 10, aod: 0.2 },
  { high: 95, mid: 85, low: 90, rh: 92, pop: 70, aod: 0.4 },
  { high: 60, mid: 20, low: 10, rh: 70, pop: 5, aod: 0.85 },
  { high: 92, mid: 40, low: 20, rh: 78, pop: 10, aod: 0.25 },
  { high: null, mid: null, low: null, rh: null, pop: null, aod: null }
]

console.log('\n[1] 不传 formula ≡ scoreOf（逐位一致）')
for (const [i, m] of SAMPLES.entries()) {
  const a = M.scoreOf(m)
  const b = M.scoreOfAt(m)
  check(`样本 ${i + 1}：${a} === ${b}`, a === b, `scoreOf=${a}, scoreOfAt=${b}`)
}

console.log('\n[2] 显式 formula:\'v1\' ≡ 不传')
for (const [i, m] of SAMPLES.entries()) {
  const a = M.scoreOfAt(m)
  const b = M.scoreOfAt(m, { formula: 'v1' })
  check(`样本 ${i + 1}：${a} === ${b}`, a === b, `不传=${a}, 显式v1=${b}`)
}

console.log('\n[3] 带其它 opts 时版本闸门不干扰数值')
const withOpts = { midLift: 0.3, horizonBlock: 0.9, rainRelief: 0.5, sunEl: 8 }
for (const [i, m] of SAMPLES.slice(0, 5).entries()) {
  const a = M.scoreOfAt(m, withOpts)
  const b = M.scoreOfAt(m, { ...withOpts, formula: 'v1' })
  check(`样本 ${i + 1}：${a} === ${b}`, a === b, `${a} vs ${b}`)
}

console.log('\n[4] 未知版本必须抛错（不许静默回退 v1）')
for (const bad of ['v2', 'v3', '', 'V1']) {
  let threw = false
  let msg = ''
  try {
    /* 故意绕过 TS 类型：模拟运行时的调用方传错版本 */
    M.scoreOfAt(SAMPLES[0], { formula: bad })
  } catch (e) {
    threw = true
    msg = String(e && e.message)
  }
  check(
    `formula:${JSON.stringify(bad)} → 抛错`,
    threw && /未知的评分公式版本/.test(msg),
    threw ? `错误信息不符：${msg}` : '没有抛错（危险：会被当成 v1）'
  )
}

console.log('\n[5] AGENTS.md 的 9 组自测基准未被改动')
const BASELINE = [
  { m: { high: 62, mid: 20, low: 8, aod: 0.12, pop: 5, rh: 70 }, want: 86 },
  { m: { high: 3, mid: 5, low: 10, aod: 0.1, pop: 0, rh: 60 }, want: 0 },
  { m: { high: 20, mid: 10, low: 15, aod: 0.15, pop: 0, rh: 65 }, want: 7 },
  { m: { high: 66, mid: 30, low: 12, aod: 0.18, pop: 0, rh: 72 }, want: 80 },
  { m: { high: 60, mid: 20, low: 80, aod: 0.2, pop: 10, rh: 85 }, want: 12 },
  { m: { high: 95, mid: 85, low: 90, aod: 0.4, pop: 70, rh: 92 }, want: 1 },
  { m: { high: 60, mid: 20, low: 10, aod: 0.85, pop: 5, rh: 70 }, want: 43 },
  { m: { high: 92, mid: 40, low: 20, aod: 0.25, pop: 10, rh: 78 }, want: 21 },
  { m: { high: null, mid: null, low: null, aod: null, pop: null, rh: null }, want: 4 }
]
for (const [i, { m, want }] of BASELINE.entries()) {
  const got = M.scoreOfAt(m, { formula: 'v1' })
  check(`基准 ${i + 1}：期望 ${want}，实得 ${got}`, got === want, `差 ${got - want}`)
}

console.log('')
if (fail) {
  console.error(`✗ 公式版本契约：${pass} 通过，${fail} 失败`)
  process.exit(1)
}
console.log(`✓ 公式版本契约：${pass}/${pass} 全部通过`)
