/**
 * 预测页文案自检（跑在 node 里，不需要浏览器）。
 *
 *   node tools/test/text-lint.mjs
 *
 * 为什么要有它：2026-11-05 用户报「预测页描述语言很多纰漏」，
 * 一次扫出 7 类问题，全部是**不会报错、只能靠人眼发现**的那种：
 *   1) 「地平线略毛」—— 圈内口语，不是可验证的判据
 *   2) 「高云落在 40–80% 理想区间」—— 代码里真正满分是 55–78%
 *   3) pros 说「地平线干净」、headline 说「低云是主要短板」—— 同一段话自相矛盾
 *   4) 「日出后 10 分钟内的回光」—— 回光返照只在日落后出现，物理错误
 *   5) headline 和 advice 都写「重点赌云缝」—— 重复
 *   6) 「系数 0.85」—— 页面上从没解释过这个数是什么意思
 *   7) 「太阳沉入海面」—— 全国 224 机位含 24 个山顶机位和大量内陆机位
 *   8) 「积云会烧成湛蓝」—— 湛蓝是晴空底色，低云只会成剪影
 *
 * 这些用类型检查和构建都发现不了，所以单独做一次穷举扫描。
 */
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const r = await build({
  entryPoints: [path.join(ROOT, 'src/lib/forecast/interpret.ts')],
  bundle: true, format: 'esm', write: false, platform: 'node',
  alias: { '@': path.join(ROOT, 'src') }
})
const { interpret } = await import(
  'data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'))

const mk = (o) => ({
  kind: 'sunset', score: 60, levelName: '小烧',
  m: { high: 50, mid: 20, low: 18, aod: 0.2, pop: 10, rh: 75, vis: 20, t2m: 26 },
  sun: { el: -1, az: 253 }, spread: 4, faceOff: false, face: '西',
  cloudBaseLow: 1200, layers: [], cape: 300, day: 0, ...o
})

const problems = []
const push = (label, kind, detail) => problems.push({ label, kind, detail })

function scan(label, res, kind) {
  const all = [res.headline, res.advice, ...res.pros, ...res.cons].join(' ')
  if (/略毛/.test(all)) push(label, '口语', '含「略毛」')
  if (/海面|海边|靠海/.test(all)) push(label, '地形预设', '含「海面/海边/靠海」')
  if (/系数 \d\./.test(all)) push(label, '术语未解释', '含裸「系数 0.x」')
  if (/理想 40–80|40–80% 的理想/.test(all)) push(label, '区间不符', '高云理想区间应为 55–78%')
  if (/地平线干净|基本不挡|不挡地平线/.test(all) && /短板是低云|低云遮挡（/.test(res.headline)) {
    push(label, '自相矛盾', '低云被说干净，又说是主要短板')
  }
  if (/日出/.test(all) && /回光/.test(res.advice)) push(label, '物理错误', '日出建议里出现「回光」')
  if (res.advice.includes('重点赌云缝') && res.headline.includes('重点赌云缝')) {
    push(label, '重复', 'headline 与 advice 都含「重点赌云缝」')
  }
  /* 2026-12-31 文案专项补充护栏 */
  if (/一年里排得上号|机位会很挤|一两分钟|就能出片/.test(all)) {
    push(label, '无依据断言', '出现「一年排得上号 / 机位很挤 / 一两分钟 / 就能出片」')
  }
  if (/%%|0\.95 折|不在画面里|能看全太阳|雨后常出|多留 10 分钟/.test(all)) {
    push(label, '措辞或符号硬伤', all)
  }
  if (kind === 'sunrise' && /夕阳|落日/.test(all)) {
    push(label, '日出混入夕阳措辞', all)
  }
}

let n = 0
for (const kind of ['sunrise', 'sunset'])
  for (const score of [10, 25, 40, 50, 60, 66, 70, 80, 88, 95])
    for (const high of [0, 10, 30, 45, 55, 65, 80, 95])
      for (const low of [0, 20, 45, 70])
        for (const aod of [0.08, 0.25, 0.45, 0.9])
          for (const pop of [5, 45, 80]) {
            scan(`${kind}/score${score}/h${high}/l${low}/a${aod}/p${pop}`,
              interpret(mk({ kind, score, m: { high, mid: 20, low, aod, pop, rh: 75, vis: 20, t2m: 26 } })), kind)
            n++
          }

// 高云文案方向：低于 55% 不能说「偏多」，高于 78% 不能说「少于/够铺开」
for (const high of [0, 5, 8, 20, 30, 40, 45, 55, 65, 78, 80, 85, 93, 100]) {
  const res = interpret(mk({ score: 80, m: { ...mk({}).m, high } }))
  const t = [...res.pros, ...res.cons].find((x) => x.startsWith('高云')) ?? ''
  if (high < 55 && /偏多/.test(t)) push(`high=${high}`, '方向说反', `高云 ${high}% 被说成偏多`)
  if (high > 78 && /少于|够铺开/.test(t)) push(`high=${high}`, '方向说反', `高云 ${high}% 被说成偏少`)
}

/* ============================================================
   雾文案专项检查（2026-11-05 加；2027-01-01 适配三路并联版）
   ------------------------------------------------------------
   为什么单独一段：雾的百分比是「环境符合度 n/m」，最容易被写成「成雾概率 80%」。
   把这条边界、结论与路径点亮自洽、小数格式化做成机器检查，而不是靠人记（交接文档 §47）。
   ============================================================ */
{
  const fr = await build({
    entryPoints: [path.join(ROOT, 'src/lib/forecast/fog.ts')],
    bundle: true, format: 'esm', write: false, platform: 'node',
    alias: { '@': path.join(ROOT, 'src') }
  })
  const { computeFog } = await import(
    'data:text/javascript;base64,' + Buffer.from(fr.outputFiles[0].text).toString('base64'))

  /* 禁用的词：出现在雾文案里就是「把提示说成了预报」 */
  const BANNED = ['预报', '概率', '一定', '必然', '将出现', '肯定会', '准没错']
  /* 至少要有其中一个，表明它还是「提示」口吻 */
  const NEED_ONE = ['潜势', '符合度', '可能', '参考', '不是']

  /* 2027-01-01 多路径重构后的穷举：直接传 00–12 时逐小时序列，调生产 computeFog。
     保留原四条铁律（禁用词 / 提示口吻 / 数据缺测明说 / 百分比自洽），
     并新增三条防负优化护栏（不再返回 gate、不设雨后路径、没雾窗就不能给「潜势中等/较高」）。 */
  const dayStart = Date.parse('2027-01-02T00:00:00+08:00')
  const sunriseMs = Date.parse('2027-01-02T07:05:00+08:00')
  const mkHours = (o) => Array.from({ length: 13 }, (_, h) => ({
    ms: dayStart + h * 3600e3,
    t2m: o.t, td2m: o.t - o.spread, rh2m: o.rh,
    low: o.low, mid: o.mid, high: 20,
    wind10: o.wind, windDir: o.wdir,
    precipMm: o.rain ? 0.5 : 0, precipPrev6: o.rain ? 3.2 : 0,
    rh1000: o.rh, t1000: o.t - 0.5, z1000: 120,
    rh975: o.rh975, z975: 320,
    rh925: o.rh925, t925: o.t - 1, z925: 780,
    rh850: 70, t850: o.t - 5, z850: 1520,
    iconD2m: o.iconSpread, iconLow: o.low, sst: o.sst
  }))

  let fogN = 0
  for (const t of [20, 26]) {
    for (const spread of [0.2, 1.0, 1.8, 4.5]) {
      for (const rh of [78, 91, 96]) {
        for (const wind of [0.8, 2.5, 6.0, 11]) {
          for (const low of [8, 35]) {
            for (const mid of [8, 30]) {
              for (const sst of [null, 20.5, 28.5]) {
                for (const wdir of [10, 190]) {
                  const o = {
                    t, spread, rh, wind, low, mid, sst, wdir,
                    rh975: rh, rh925: spread < 1.2 ? 92 : 76,
                    iconSpread: spread <= 1.8 ? 1.1 : 3.0,
                    rain: (spread + wdir) % 2 > 0.5
                  }
                  for (const site of [{ groundElev: 10, seaDirs: [0] }, { groundElev: 650, seaDirs: [] }, { groundElev: null, seaDirs: null }]) {
                    const res = computeFog({
                      hours: mkHours(o),
                      groundElev: site.groundElev,
                      lat: 20, lon: 110, sunriseMs,
                      seaDirs: site.seaDirs,
                      sourceLabel: '文案自检'
                    })
                    fogN++
                    const label = `T=${t}/d=${spread}/w=${wind}/SST=${sst}/sea=${JSON.stringify(site.seaDirs)}/wd=${wdir}`
                    const guideText = res.guide.join(' ')
                    const allText = [
                      guideText, res.verdictText, res.sourceNote,
                      res.times.summary, res.times.goldenNote, res.times.extraNote || '',
                      res.height.rangeText, res.height.relativeText, res.height.tipText,
                      ...res.paths.map((p) => `${p.name} ${p.detail}`),
                      ...res.basis.map((b) => `${b.label} ${b.value} ${b.need} ${b.why}`)
                    ].join(' ')

                    for (const w of BANNED) {
                      if (allText.includes(w)) {
                        push(label, '雾文案禁用词', `输出文案里出现了「${w}」—— 雾是潜势提示，不能说成预报/概率`)
                      }
                    }
                    if (!NEED_ONE.some((w) => guideText.includes(w))) {
                      push(label, '雾文案缺提示口吻', '指导里既没写「潜势」也没写「符合度/可能/参考/不是」')
                    }
                    if (res.dataStatus !== 'ok') {
                      const okWords = ['数据不足', '不完整', '实验性', '没有数据', '没有海温', '缺测', '没有观测']
                      if (!okWords.some((w) => guideText.includes(w))) {
                        push(`dataStatus=${res.dataStatus}`, '雾数据缺失未说明',
                          '数据不齐时必须明说，不能让人以为是「确定没有雾」')
                      }
                    }
                    if ('gate' in res) {
                      push(label, '过时字段残留', 'FogResult 不应再返回 gate（冷面一票否决已取消）')
                    }
                    if (res.paths.some((p) => p.key === 'postRain')) {
                      push(label, '雨后路径复活', '按用户经验与回测证据，雨后不设加分路径')
                    }
                    if (!res.times.found && (res.verdict === 'strong' || res.verdict === 'likely')) {
                      push(label, '结论与时间窗矛盾', '没有连成片的命中时间窗，却给了「潜势中等/较高」')
                    }
                    const anyPathOn = res.paths.some((p) => p.active)
                    if (!anyPathOn && res.verdict !== 'none' && res.verdict !== 'missing') {
                      push(label, '结论与路径点亮矛盾', `三条路径均未点亮，verdict 却是 ${res.verdict}（${res.verdictText}）`)
                    }
                    if (anyPathOn && res.verdict !== 'strong' && res.verdict !== 'likely') {
                      push(label, '结论与路径点亮矛盾', `有路径点亮，verdict 却是 ${res.verdict}`)
                    }
                    if (/\d+\.\d{3,}/.test(allText)) {
                      const bad = allText.match(/.{0,12}\d+\.\d{3,}.{0,12}/)?.[0]
                      push(label, '雾文案未格式化小数', `输出里出现长浮点数：${bad}（展示前请用 r1()/Math.round()）`)
                    }
                    const usable = res.basis.filter((b) => b.state === 'ok' || b.state === 'no')
                    if (res.total !== usable.length) {
                      push(label, '雾分母算错', `total=${res.total} 但可判定条数=${usable.length}`)
                    }
                    const okCount = usable.filter((b) => b.state === 'ok').length
                    if (res.hit !== okCount) {
                      push(label, '雾分子算错', `hit=${res.hit} 但实际 ok 条数=${okCount}`)
                    }
                    const expectPct = res.total ? Math.round((res.hit / res.total) * 100) : null
                    if (res.pct !== expectPct) {
                      push(label, '雾百分比算错', `pct=${res.pct} 应为 ${expectPct}`)
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  /* 再补「核心数据全缺测」分支 */
  {
    const res = computeFog({
      hours: [], groundElev: 10, lat: 20, lon: 110, sunriseMs, seaDirs: [0]
    })
    fogN++
    if (res.dataStatus !== 'missing' || res.pct !== null || res.verdict !== 'missing') {
      push('空序列', '雾缺测兜底异常', JSON.stringify({ s: res.dataStatus, pct: res.pct }))
    }
  }
  console.log(`  雾判据扫描 ${fogN} 种组合`)
}

console.log(`扫描 ${n} 种参数组合`)

/* 天象词库：出现时间必须跟当前时段（日出/日落）一致，拍摄提示不得长 */
{
  const pr = await build({
    entryPoints: [path.join(ROOT, 'src/data/forecast/phenomena.ts')],
    bundle: true, format: 'esm', write: false, platform: 'node',
    alias: { '@': path.join(ROOT, 'src') }
  })
  const { PHENOMENA, hoursOf, scopeOf } = await import(
    'data:text/javascript;base64,' + Buffer.from(pr.outputFiles[0].text).toString('base64'))
  for (const p of PHENOMENA) {
    if (p.shoot && p.shoot.length > 14) {
      push(p.key, '拍摄提示过长', `shoot 超过 14 字：${p.shoot}`)
    }
    const s = scopeOf(p)
    if (s === 'lowSun' || s === 'dawn') {
      const wDawn = hoursOf(p, 'dawn')
      if (/日落|夕阳/.test(wDawn)) push(p.key, '日出时段配日落时间', wDawn)
    }
  }
}
if (problems.length) {
  console.log(`❌ 发现 ${problems.length} 处问题：`)
  const byKind = {}
  for (const p of problems) (byKind[p.kind] ??= []).push(p)
  for (const [k, list] of Object.entries(byKind)) {
    console.log(`  [${k}] ${list.length} 处，例：${list[0].label} — ${list[0].detail}`)
  }
  process.exit(1)
}
console.log('✅ 文案自检全部通过')
