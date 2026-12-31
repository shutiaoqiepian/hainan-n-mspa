/**
 * 云种剖面数据源「先量不改」对照（台账 profile-data-source 的 how 第 1 步）
 *
 * 用法：node tools/compare-profile-sources.mjs
 * 只读 data/obs/ 下的历史快照与 METAR CSV，绝不写任何文件、不改历史档案。
 *
 * 两套被比较的对象（先把口径说清楚，避免拿两种不同定义硬比数值）：
 *   A. 机位面板「云层剖面 / 云种」来源：ECMWF IFS 单模式气压层云量
 *      快照里对应字段是 levelCover[{ hPa, coverPct, heightM }]（api.ts buildLevelCover，
 *      pr 来自 ['ecmwf_ifs025'] 的 cloud_cover_<hPa>hPa）。
 *      注意：快照没存各气压层的相对湿度 rh，所以这里只用真实的 coverPct/heightM 统计，
 *      不能 100% 复现线上 cloudProfile 里「RH≥80% 反推云量」的部分。
 *   B. 霞光计分用的三分量云量：多模式平均（默认 ECMWF / ICON / GFS）的
 *      cloud_cover_low / mid / high，快照字段是 row.low / row.mid / row.high。
 *
 * 为什么不能只看「两者差几个百分点」：
 *   气压层单层云量最大值 与 模式诊断的整层随机重叠云量 物理定义不同，
 *   差值里有「定义差」，不全是谁报错了。
 * 所以主结论看 A 级同址 METAR 判别力（口径同 tools/check-accuracy.mjs）：
 *   在「METAR 低云封挡（BKN/OVC 且云底 <2000 ft）」与「METAR 无云（CAVOK/NSC/SKC）」两组之间，
 *   谁的数值更能把这两类分开 —— 用 AUC（秩统计，不需要人为选阈值）和两组中位数。
 *   METAR 只能可靠分辨「无云 / 低云封挡」，分辨不了高云画布好坏，因此只拿低云做真值判据。
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const OBS = path.join(ROOT, 'data', 'obs')

function parseCsv(text) {
  const lines = text.split('\n')
  const head = lines[0].split(',').map((s) => s.trim())
  const out = []
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const cols = []
    let cur = '', q = false
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false
        else cur += c
      } else if (c === '"') q = true
      else if (c === ',') { cols.push(cur); cur = '' }
      else cur += c
    }
    cols.push(cur)
    const o = {}
    head.forEach((h, i) => (o[h] = (cols[i] ?? '').trim()))
    out.push(o)
  }
  return out
}

/* 与 tools/check-accuracy.mjs 的 truthOf 完全同口径 */
function truthOf(metar) {
  const clear = metar.clear === '1'
  const cover = Number(metar.cloud_max_cover || 0)
  const baseFt = metar.cloud_min_base_ft === '' ? null : Number(metar.cloud_min_base_ft)
  if (clear) return 'clear'
  if (cover >= 3 && baseFt != null && baseFt < 2000) return 'blocked'
  return 'other'
}

function median(xs) {
  if (!xs.length) return null
  const a = [...xs].sort((p, q) => p - q)
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2 * 10) / 10
}

/** AUC：随机取一个阳性样本，其指标值高于随机阴性样本的概率（平局计 0.5） */
function auc(pos, neg) {
  if (!pos.length || !neg.length) return null
  let s = 0
  for (const p of pos) {
    for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0
  }
  return Math.round((s / (pos.length * neg.length)) * 1000) / 1000
}

/* ---------- 读 METAR ---------- */
const metarFiles = readdirSync(OBS).filter((f) => f.startsWith('metar-') && f.endsWith('.csv'))
const byStation = new Map()
for (const f of metarFiles) {
  for (const m of parseCsv(readFileSync(path.join(OBS, f), 'utf8'))) {
    if (!byStation.has(m.station)) byStation.set(m.station, [])
    byStation.get(m.station).push(m)
  }
}

const spotsRaw = JSON.parse(readFileSync(path.join(ROOT, 'src/data/forecast/spots.json'), 'utf8'))
const spots = Array.isArray(spotsRaw) ? spotsRaw : (spotsRaw.spots || [])
const obsIcaoByName = new Map()
for (const s of spots) if (s.obs) obsIcaoByName.set(s.n, s.obs)

const snapFiles = readdirSync(OBS).filter((f) => f.startsWith('forecast-') && f.endsWith('.json'))

/* ---------- 第一块：全量快照里两套低云数值的描述差异（不要求 METAR） ---------- */
let totalRows = 0
let withLc = 0
const absDiffLow = []
for (const f of snapFiles) {
  const snap = JSON.parse(readFileSync(path.join(OBS, f), 'utf8'))
  for (const r of snap.rows || []) {
    totalRows++
    if (!Array.isArray(r.levelCover) || !r.levelCover.length || r.low == null) continue
    const lowLayers = r.levelCover.filter((l) => l.hPa >= 850 && l.coverPct != null)
    if (!lowLayers.length) continue
    withLc++
    const ecmLow = Math.max(...lowLayers.map((l) => l.coverPct))
    absDiffLow.push(Math.abs(ecmLow - r.low))
  }
}
const bigDiff = absDiffLow.filter((d) => d >= 20).length
console.log('========== 1. 全量存档：剖面气压层云量 vs 三模式平均云量（描述差异） ==========')
console.log(`快照总行数 ${totalRows}；同时有 levelCover 与 low 的行 ${withLc}`)
console.log('说明：A 取 850/925/1000 hPa 各层 coverPct 的最大值，B 取模式诊断 row.low（随机重叠整层云量），')
console.log('      两者定义不同，差值包含口径差，不能直接当成「谁误差大」。')
console.log(`两者 |差值| ≥20 个百分点：${bigDiff}/${withLc}（${(bigDiff / withLc * 100).toFixed(1)}%）`)

/* ---------- 第二块：A 级同址 METAR 判别力 ---------- */
// 指标定义（全部只用非 null 真实值）
const METRICS = [
  {
    key: 'ecmLowMax850',
    label: 'A1 剖面低层气压云量最大值（850/925/1000 hPa 最大 coverPct）',
    get: (lc) => {
      const v = lc.filter((l) => l.hPa >= 850 && l.coverPct != null).map((l) => l.coverPct)
      return v.length ? Math.max(...v) : null
    }
  },
  {
    key: 'multiLow',
    label: 'B  三模式平均低云量（row.low）',
    get: (lc, row) => (row.low == null ? null : Number(row.low))
  }
]

const samples = []
let pairedAll = 0
for (const f of snapFiles) {
  const snap = JSON.parse(readFileSync(path.join(OBS, f), 'utf8'))
  if (!snap.targetDate || !snap.targetTime) continue
  const targetMs = Date.parse(snap.targetDate + 'T' + snap.targetTime + ':00+08:00')
  if (isNaN(targetMs)) continue
  for (const r of snap.rows || []) {
    const icao = obsIcaoByName.get(r.n)
    if (!icao) continue
    if (!Array.isArray(r.levelCover) || !r.levelCover.length) continue
    const list = byStation.get(icao) || []
    let best = null, bestD = Infinity
    for (const m of list) {
      const t = Date.parse(m.time_utc)
      if (isNaN(t)) continue
      const d = Math.abs(t - targetMs)
      if (d < bestD) { bestD = d; best = m }
    }
    if (!best || bestD > 90 * 60 * 1000) continue
    const truth = truthOf(best)
    // 最低有效气压层高度，用来识别高原机场（低层离地高度失真）
    const heights = r.levelCover.map((l) => l.heightM).filter((h) => h != null)
    const minH = heights.length ? Math.min(...heights) : null
    pairedAll++
    const entry = { truth, prov: snap.prov, name: r.n, minH }
    for (const mt of METRICS) entry[mt.key] = mt.get(r.levelCover, r)
    if (entry.ecmLowMax850 == null || entry.multiLow == null) continue
    samples.push(entry)
  }
}

console.log('')
console.log('========== 2. A 级同址样本：谁能分开「METAR 无云」与「METAR 低云封挡」 ==========')
console.log(`A 级有剖面且配对到 ±90 分钟 METAR 的样本：${pairedAll}；两套低云指标都非缺测：${samples.length}`)
console.log('（这里排除了 profile 气压层缺测和 low 缺测，没有拿 0 顶替。）')

for (const label of ['全部有剖面 A 级样本', '剔除最低有效层位势高度 >800 m 的高原/低层缺测点']) {
  const sub = label.startsWith('全部') ? samples : samples.filter((s) => s.minH != null && s.minH <= 800)
  const clear = sub.filter((s) => s.truth === 'clear')
  const blocked = sub.filter((s) => s.truth === 'blocked')
  console.log(`\n—— ${label}：晴空 ${clear.length} 个、低云封挡 ${blocked.length} 个 ——`)
  for (const mt of METRICS) {
    const pv = blocked.map((s) => s[mt.key])
    const nv = clear.map((s) => s[mt.key])
    console.log(`${mt.label}`)
    console.log(`  封挡组中位数 ${median(pv)}%，晴空组中位数 ${median(nv)}%，区分 AUC = ${auc(pv, nv)}（越接近 1 分得越开，0.5 = 瞎猜）`)
  }
}

/* ---------- 第三块：按真实压差找分歧样本，看 METAR 支持谁 ---------- */
// 找「剖面低层说云多（≥50%）、三模式 low 说云少（≤25%）」和反过来的样本，看 METAR 晴空/封挡比例
const cases = [
  ['剖面低层 ≥50% 但三模式 low ≤25%（剖面报多云、均值报少云）', (s) => s.ecmLowMax850 >= 50 && s.multiLow <= 25],
  ['三模式 low ≥50% 但剖面低层 ≤25%（均值报多云、剖面报少云）', (s) => s.multiLow >= 50 && s.ecmLowMax850 <= 25]
]
console.log('')
console.log('========== 3. 分歧最大的两类样本里，METAR 实际看到了什么 ==========')
for (const [label, fn] of cases) {
  const sub = samples.filter(fn)
  const c = sub.filter((s) => s.truth === 'clear').length
  const b = sub.filter((s) => s.truth === 'blocked').length
  const o = sub.length - c - b
  console.log(`${label}：共 ${sub.length} 个 → METAR 无云 ${c}、低云封挡 ${b}、其他云况（SCT/FEW 等） ${o}`)
}
