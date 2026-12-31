/**
 * 平流雾 / 海雾 / 低空云海 —— 多路径并联的「低空雾层环境潜势」引擎。
 * ============================================================
 *
 * ★ 2027-01-01 重构依据（用户拍板 + 离线回测双重支撑）
 *   1. 摄影圈说的「平流雾」含义宽：离地大致几十到三四百米、上面不怎么挡光、
 *      能把楼尖/山体托出来的一层低空雾海，摄影上都归这一类。
 *      旧卡只认「露点 > 海温（冷面条件）」还把它做成一票否决，导致
 *      2026-12-31 海口超级平流雾（机场报 FG、能见度 200 m、RVR 225 m）被误杀成「冷面不满足」。
 *      现在：取消一切海温一票否决，成因改为三路并联（OR），满足一类就算。
 *   2. 不设「雨后雾」加分路径（用户 2027-01-01 经验：「雨后几乎没有可拍的平流雾」）：
 *      - 摄影上：雨后整层空气潮湿，低空常挂低云/碎雨云，云底低且上面不透光，
 *        更像阴云压顶，不是「脚下白海、头顶干净」的平流雾品相。
 *      - 回测上：把前 6h 有雨（prec6≥0.5 mm）拿来做放宽判据的门票，
 *        只多带进假雾桶、真雾增量为 0。降水字段保留，只用于「雨后背景提醒」。
 *   3. 修掉风速单位错配：上游 wind_speed_10m 返回 km/h，旧 fog.ts 当 m/s 用，
 *      风速被放大 3.6 倍（微风 1 m/s 被当成 3.6 m/s 甚至更高），现在数据入口统一换成 m/s。
 *
 * ★ 离线回测证据（样本：29 个机场，2026-10-23～12-31 北京时，
 *    当地日出前 3h～后 2h 窗口，共 4,654 个小时桶：56 个 METAR FG 正样本 + 4,598 个无 FG 对照；
 *    时间切分点 2026-11-20 00:00，训练集 41 正 / 测试集 15 正。
 *    复算方法见 tools/backtest-fog.mjs 与 docs/handoff/ 雾专题记录）
 *    - 旧口径（三模式平均 d2m≤1.5、rh2m≥93、风 2–8 m/s）：
 *      全量召回仅 10.7%（6/56），留出测试集召回 6.7%（1/15）。
 *    - 新口径 A 路（ECMWF 近饱和 d2m≤1.2、rh2m≥93、low≥15 + 风≤5、中云≤25）：
 *      全量召回 83.9%，FPR 3.50%。
 *    - 新口径 A OR B（B＝ICON 印证路 d2m≤1.8、iconD2m≤1.2、两模式至少一家 low≥30，同过风与中云）：
 *      全量召回 92.9%（52/56）、FPR 6.15%（TP=52, FP=283/4598）；
 *      训练集召回 95.1% / FPR 5.19%；时间留出测试集召回 86.7%（13/15）/ FPR 7.26%。
 *    - 平流海雾支路（露点−海温≥−0.3 K、d2m≤2.2、rh≥90、风 1.5–7.5 m/s、中云≤35）叠加（不筛风向口径）：
 *      生产 computeFog 全并联（strong/likely 命中）在机场样本上召回仍 92.9%，FPR 6.20%（FP 285），
 *      主要价值是把风速窗口扩到 7.5 m/s；线上页面额外叠加「向岸风夹角 ≤75° + 20 km 内有海（seaDirs 非空）」
 *      约束，只会比 6.20% 更少假报。tools/backtest-fog.mjs 直接调生产 computeFog 复算并锁死 83.9/3.50 与 92.9/6.15。
 *      注：山谷云海支路面向 ≥200 m 山地机位，平地机场样本覆盖不到，属按气压层海拔几何判读，
 *      尚未做独立山地观测样本回测，界面如实标注这一点。
 *
 * ★ 文案纪律（tools/test/text-lint.mjs 强校验）
 *   guide 里禁止出现「预报 / 概率 / 一定 / 必然 / 将出现 / 肯定会 / 准没错」，
 *   必须含「潜势 / 符合度 / 可能 / 参考 / 不是」之一；数据非完整时必须写明缺测/不完整。
 */

import type {
  FogBasis, FogHeight, FogHourPoint, FogPathHit, FogResult, FogTimes
} from './types'

export const FOG_CARD_TITLE = '平流雾 / 海雾 / 低空云海'

export const FOG_RULES = {
  radD2m: 1.2,
  radRh: 93,
  radLow: 15,
  branchB_eD2m: 1.8,
  branchB_iD2m: 1.2,
  branchB_low: 30,
  windMaxMain: 5,
  midMaxMain: 25,
  adv: {
    tdSstMin: -0.3,
    d2mMax: 2.2,
    rhMin: 90,
    windMin: 1.5,
    windMax: 7.5,
    midMax: 35,
    onshoreDeg: 75
  },
  valley: {
    minGroundElev: 200,
    minBelowM: 30,
    layerRhMin: 95,
    spotD2mMin: 2,
    windMax: 6
  },
  /** 上方层湿度达到该值视为「湿层」（估算雾顶的连续湿层判据） */
  layerWetRh: 90
} as const

export interface FogComputeInput {
  /** 目标日凌晨整点序列（内部只取北京时 0–12 点，按时间升序） */
  hours: FogHourPoint[]
  /** 机位地面海拔（米，海拔基准 ASL；DEM 离线表或模式 elevation） */
  groundElev: number | null
  lat: number
  lon: number
  /** 目标日当地日出的 UTC 毫秒时间戳（不是固定北京时间 7 点） */
  sunriseMs: number | null
  /** 机位朝海方向方位角列表（0=北，90=东……向外 20 km 有海的方向）；空数组＝内陆无海，null＝未计算 */
  seaDirs: number[] | null
  /** 数据来源说明（展示给用户） */
  sourceLabel?: string
}

/* ---------------- 基础小工具 ---------------- */

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function hmBj(ms: number): string {
  const d = new Date(ms + 8 * 3600e3)
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

function bjHour(ms: number): number {
  return new Date(ms + 8 * 3600e3).getUTCHours()
}

function r1(v: number): number {
  return Math.round(v * 10) / 10
}

function round10(v: number): number {
  return Math.round(v / 10) * 10
}

function median(nums: number[]): number | null {
  const a = nums.filter((v) => Number.isFinite(v)).slice().sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 马格努斯公式：已知气温与露点算相对湿度（%），用于 rh2m 缺测时的精确回算（非拟合估计） */
function magnusRh(t: number, td: number): number {
  const es = (x: number) => 6.112 * Math.exp((17.67 * x) / (x + 243.5))
  const rh = (100 * es(td)) / es(t)
  return Math.max(0, Math.min(100, rh))
}

function rh2mOf(p: FogHourPoint): number | null {
  if (p.rh2m != null && Number.isFinite(p.rh2m)) return p.rh2m
  if (p.t2m != null && p.td2m != null && Number.isFinite(p.t2m) && Number.isFinite(p.td2m)) {
    return r1(magnusRh(p.t2m, p.td2m))
  }
  return null
}

function spreadOf(p: FogHourPoint): number | null {
  if (p.t2m == null || p.td2m == null) return null
  if (!Number.isFinite(p.t2m) || !Number.isFinite(p.td2m)) return null
  // 判据比较保持原始精度（不在比阈值前四舍五入到 0.1），只在显示文字里 r1()
  return p.t2m - p.td2m
}

/** 角度最短夹角（0–180°）。风向约定：风「从」哪个方向吹来 */
function angleDiff(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360 + 540) % 360 - 180)
  return d
}

interface LevelSample {
  name: string
  /** 离地高度（米）；山谷模式下保留为相对地面高度，可为负 */
  agl: number
  /** 海拔 ASL（米） */
  asl: number
  rh: number
}

/** 取一个气压层样本：剔除地下外插层与离地太近（<15 m）的层 */
function pressureSample(
  name: string, z: number | null, rh: number | null, groundElev: number | null
): LevelSample | null {
  const zz = numOrNull(z)
  const rr = numOrNull(rh)
  if (zz == null || rr == null) return null
  if (zz < -100 || zz > 12000) return null
  const base = groundElev != null ? groundElev : 0
  const agl = zz - base
  // 高原防地下层（拉萨海拔约 3650 m，模式仍返回 1000 hPa 的地下外插高度）
  if (groundElev != null && zz <= groundElev + 5) return null
  if (Math.abs(agl) < 15) return null
  return { name, agl: r1(agl), asl: r1(zz), rh: rr }
}

/** 把离地距离小于 30 m 的相邻层合并（湿度取平均），避免间距过近估出过窄的雾顶区间 */
function mergeCloseLevels(list: LevelSample[]): LevelSample[] {
  const sorted = list.slice().sort((a, b) => a.agl - b.agl)
  const out: LevelSample[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && Math.abs(s.agl - last.agl) < 30) {
      last.agl = r1((last.agl + s.agl) / 2)
      last.asl = r1((last.asl + s.asl) / 2)
      last.rh = r1((last.rh + s.rh) / 2)
      last.name = `${last.name}/${s.name}`
    } else {
      out.push({ ...s })
    }
  }
  return out
}

/* ---------------- 单小时三路径评估 ---------------- */

interface HourEval {
  p: FogHourPoint
  d2m: number | null
  rh: number | null
  w: number | null
  low: number | null
  mid: number | null
  branchA: boolean
  branchB: boolean
  radActive: boolean
  radStrength: number
  radHow: string
  advActive: boolean
  advStrength: number
  advDetail: string
  advWindOk: boolean
  hasSea: boolean
  tdSst: number | null
  onshoreDiff: number | null
  valleyActive: boolean
  valleyStrength: number
  valleyDetail: string
  valleyLayerAsl: number | null
  anyActive: boolean
  strength: number
}

function evalHour(p: FogHourPoint, groundElev: number | null, seaDirs: number[] | null): HourEval {
  const R = FOG_RULES
  const d2m = spreadOf(p)
  const rh = rh2mOf(p)
  const w = numOrNull(p.wind10)
  const low = numOrNull(p.low)
  const mid = numOrNull(p.mid)
  const iconD2m = numOrNull(p.iconD2m ?? null)
  const iconLow = numOrNull(p.iconLow ?? null)

  const windOkCommon = w == null || w <= R.windMaxMain
  const midOkCommon = mid == null || mid <= R.midMaxMain

  const branchA =
    d2m != null && rh != null &&
    d2m <= R.radD2m && rh >= R.radRh &&
    (low == null || low >= R.radLow) &&
    windOkCommon && midOkCommon

  const branchB =
    d2m != null && d2m <= R.branchB_eD2m &&
    iconD2m != null && iconD2m <= R.branchB_iD2m &&
    ((low ?? 0) >= R.branchB_low || (iconLow ?? 0) >= R.branchB_low) &&
    windOkCommon && midOkCommon

  const radActive = branchA || branchB
  let radStrength = 0
  if (radActive) {
    radStrength = branchA ? 78 : 66
    if (d2m != null && d2m <= 0.6) radStrength += 8
    if (rh != null && rh >= 97) radStrength += 6
    if (mid != null && mid <= 10) radStrength += 4
    if (branchA && branchB) radStrength += 6
    radStrength = Math.min(98, radStrength)
  } else {
    // 未命中时的接近程度（只用于展示路径强弱，不参与 active 判定）
    if (d2m != null) radStrength = d2m <= 2.5 ? Math.round(50 * (1 - (d2m - 1.2) / 1.8)) : 10
    if (!midOkCommon || !windOkCommon) radStrength = Math.min(radStrength, 20)
    radStrength = Math.max(0, radStrength)
  }
  const radHow = branchA && branchB
    ? 'ECMWF 单模式判据与 ICON 双模式印证均成立'
    : branchA
      ? 'ECMWF 近地接近饱和（A 路），中云与风速同时满足'
      : branchB
        ? 'ECMWF 与 ICON 两个模式都给出近地近饱和（B 路印证），弥补了单模式低云量低估'
        : '近地露点差/湿度、风速或中云「保温被」条件尚未同时到位'

  /* ---- 平流海雾（暖湿空气流过冷海面） ---- */
  const hasSea = seaDirs == null ? true : seaDirs.length > 0
  const wd = numOrNull(p.windDir)
  let onshoreDiff: number | null = null
  let advDirOk = true
  if (seaDirs && seaDirs.length > 0 && wd != null) {
    onshoreDiff = Math.round(Math.min(...seaDirs.map((sd) => angleDiff(wd, sd))))
    advDirOk = onshoreDiff <= R.adv.onshoreDeg
  }

  const tdSst = d2m != null && p.t2m != null && p.sst != null
    ? r1((p.t2m - d2m) - p.sst)
    : null

  const advW = numOrNull(p.wind10)
  const advWText = advW != null ? r1(advW) : null
  const advWindOk =
    advW != null && advW >= R.adv.windMin && advW <= R.adv.windMax

  const advMeteor =
    p.sst != null && tdSst != null &&
    tdSst >= R.adv.tdSstMin &&
    d2m != null && d2m <= R.adv.d2mMax &&
    rh != null && rh >= R.adv.rhMin &&
    advWindOk &&
    (mid == null || mid <= R.adv.midMax)

  const advActive = Boolean(advMeteor && hasSea && advDirOk)
  let advStrength = 0
  if (advActive) {
    advStrength = 72
    if (tdSst != null && tdSst >= 0.5) advStrength += 10
    if (onshoreDiff != null && onshoreDiff <= 45) advStrength += 8
    if (mid != null && mid <= 20) advStrength += 6
    advStrength = Math.min(95, advStrength)
  }
  let advDetail: string
  if (advActive) {
    advDetail = `露点高于（或贴近）海温 ${tdSst != null && tdSst >= 0 ? '+' : ''}${tdSst} K，风速 ${advWText} m/s` +
      (onshoreDiff != null ? `，来向与海面方向夹角 ${onshoreDiff}°（向岸风）` : '，风向缺测未核向岸夹角')
  } else if (p.sst == null) {
    advDetail = hasSea ? '该点没有海温数据，平流海雾路未评估' : '内陆无近海水面，平流海雾不适用'
  } else if (!hasSea) {
    advDetail = '机位 20 km 范围内无海面（DEM 判定），虽有粗网格海温数值也不按海雾算'
  } else if (!advDirOk) {
    advDetail = `风从陆地吹向海面（来向与海方位最小夹角 ${onshoreDiff}°），离岸风不利于海雾推向岸边`
  } else {
    advDetail = `水汽温差或风速条件未齐（露点−海温 ${tdSst != null ? (tdSst >= 0 ? '+' : '') + tdSst + ' K' : '缺测'}，风速 ${advWText ?? '缺测'} m/s，需 ${R.adv.windMin}–${R.adv.windMax} m/s 且露点−海温 ≥${R.adv.tdSstMin} K）`
  }

  /* ---- 山谷 / 山岳云海（脚下谷地饱和，机位所在高度干爽） ---- */
  const V = R.valley
  let valleyLayerName = ''
  let valleyLayerAsl: number | null = null
  let valleyLayerRh: number | null = null
  if (groundElev != null && groundElev >= V.minGroundElev) {
    const cand = [
      { name: '850 hPa', z: p.z850, rh: p.rh850 },
      { name: '925 hPa', z: p.z925, rh: p.rh925 },
      { name: '1000 hPa', z: p.z1000, rh: p.rh1000 }
    ]
      .map((c) => ({ name: c.name, z: numOrNull(c.z), rh: numOrNull(c.rh) }))
      .filter((c): c is { name: string; z: number; rh: number } => c.z != null && c.rh != null)
      .filter((c) => c.z < groundElev - V.minBelowM)
      .sort((a, b) => b.z - a.z)
    if (cand.length) {
      valleyLayerName = cand[0].name
      valleyLayerAsl = cand[0].z
      valleyLayerRh = cand[0].rh
    }
  }
  const valleyActive =
    groundElev != null && groundElev >= V.minGroundElev &&
    valleyLayerRh != null && valleyLayerRh >= V.layerRhMin &&
    d2m != null && d2m >= V.spotD2mMin &&
    (w == null || w <= V.windMax)

  let valleyDetail = ''
  if (valleyActive) {
    valleyDetail = `脚下 ${valleyLayerName}（海拔约 ${valleyLayerAsl != null ? Math.round(valleyLayerAsl) : '—'} m，低于机位）湿度 ${Math.round(valleyLayerRh!)}%，而机位处露点差 ${r1(d2m)} K 较干爽`
  } else if (groundElev == null) {
    valleyDetail = '机位地面海拔缺测，山谷云海路未评估'
  } else if (groundElev < V.minGroundElev) {
    valleyDetail = `机位海拔约 ${Math.round(groundElev)} m，地势较低，山谷云海多指山体上方观景台（本卡按低空雾层看）`
  } else if (valleyLayerRh == null) {
    valleyDetail = `机位海拔约 ${Math.round(groundElev)} m，但低于机位 ${V.minBelowM} m 以上的气压层缺测或缺失（如高山高过 850 hPa 等压面）`
  } else {
    valleyDetail = `脚下 ${valleyLayerName} 湿度约 ${Math.round(valleyLayerRh)}%（需 ≥${V.layerRhMin}%），机位露点差 ${d2m != null ? r1(d2m) + ' K' : '缺测'}（需 ≥${V.spotD2mMin} K 才分得出「上面干爽、下面起云」）`
  }

  const anyActive = radActive || advActive || valleyActive
  const strength = Math.max(radActive ? radStrength : 0, advActive ? advStrength : 0, valleyActive ? 86 : 0)

  return {
    p, d2m, rh, w, low, mid,
    branchA, branchB, radActive, radStrength, radHow,
    advActive, advStrength, advDetail, advWindOk, hasSea, tdSst, onshoreDiff,
    valleyActive, valleyStrength: valleyActive ? 86 : 0, valleyDetail, valleyLayerAsl,
    anyActive, strength
  }
}

/* ---------------- 时间窗计算 ---------------- */

interface Run {
  iStart: number
  iEnd: number
  hitCount: number
  sMs: number
  eMs: number
  score: number
}

function computeTimes(evals: HourEval[], sunriseMs: number | null): { times: FogTimes; bestRun: Run | null } {
  const n = evals.length
  if (!n) {
    return {
      times: {
        found: false, startHm: '', endHm: '', goldenFrom: '', goldenTo: '',
        summary: '没有可用的凌晨时段数据', goldenNote: '', extraNote: null
      },
      bestRun: null
    }
  }

  // 连续命中小段：允许中间隔 1 个未命中整点合并
  const runs: Run[] = []
  let cur: { iStart: number; lastHit: number; hitCount: number } | null = null
  for (let i = 0; i < n; i++) {
    if (evals[i].anyActive) {
      if (!cur) cur = { iStart: i, lastHit: i, hitCount: 1 }
      else if (i - cur.lastHit <= 2) { cur.lastHit = i; cur.hitCount++ }
      else {
        runs.push(makeRun(cur, evals, sunriseMs))
        cur = { iStart: i, lastHit: i, hitCount: 1 }
      }
    }
  }
  if (cur) runs.push(makeRun(cur, evals, sunriseMs))

  runs.sort((a, b) => b.score - a.score)
  const best = runs[0] || null

  if (!best) {
    return {
      times: {
        found: false, startHm: '', endHm: '', goldenFrom: '', goldenTo: '',
        summary: '凌晨 00–12 时这一段里，三路条件没有连成小时的命中信号',
        goldenNote: '没有找出明确的起雾时间窗，不能据此认定别的时间也绝对没有',
        extraNote: null
      },
      bestRun: null
    }
  }

  const startHm = hmBj(best.sMs)
  const endHm = hmBj(best.eMs)
  const summary = `${startHm}–${endHm} 前后环境条件较吻合（窗口内命中 ${best.hitCount} 个整点）`

  const otherRuns = runs.filter((r) => r !== best)
  let extraNote: string | null = otherRuns.length
    ? `另有次要参考时段：${otherRuns.slice(0, 2).map((r) => `${hmBj(r.sMs)}–${hmBj(r.eMs)}`).join('、')}`
    : null
  if (best.hitCount <= 1) {
    const singleNote = `只命中了 ${startHm.slice(0, 2)} 点这 1 个整点，持续性偏弱，可能是薄雾或短暂低空雾`
    extraNote = extraNote ? `${extraNote}；${singleNote}` : singleNote
  }

  let goldenFrom = ''
  let goldenTo = ''
  let goldenNote = ''
  if (sunriseMs == null || !Number.isFinite(sunriseMs)) {
    goldenNote = '缺少当地日出时刻数据，未计算日出前后的光线重叠时段'
  } else {
    const gFrom = Math.max(best.sMs, sunriseMs - 45 * 60e3)
    const gTo = Math.min(best.eMs, sunriseMs + 75 * 60e3)
    if (gFrom < gTo) {
      goldenFrom = hmBj(gFrom)
      goldenTo = hmBj(gTo)
      if (best.sMs > sunriseMs - 20 * 60e3) {
        goldenNote = `雾起得偏晚（主要窗口 ${startHm} 才开始），日出（${hmBj(sunriseMs)}）前后的重叠参考段约 ${goldenFrom}–${goldenTo}，刚起雾时可能偏薄，可多留二三十分钟看发展`
      } else {
        goldenNote = `当地日出 ${hmBj(sunriseMs)}。把雾窗与「日出前 45 分钟～日出后 75 分钟」叠在一起，光线与雾同在的参考时段约 ${goldenFrom}–${goldenTo}`
      }
    } else {
      goldenNote = `主要雾窗在 ${startHm}–${endHm}，可能在当地日出（${hmBj(sunriseMs)}）前 45 分钟以上就转淡；如果只踩日出点去，有可能赶上散雾后的空档，建议按 ${startHm}–${endHm} 安排到场时间`
    }
  }

  return {
    times: { found: true, startHm, endHm, goldenFrom, goldenTo, summary, goldenNote, extraNote },
    bestRun: best
  }
}

function makeRun(
  c: { iStart: number; lastHit: number; hitCount: number },
  evals: HourEval[],
  sunriseMs: number | null
): Run {
  const sMs = evals[c.iStart].p.ms
  const eMs = evals[c.lastHit].p.ms + 3600e3
  let overlapMin = 0
  if (sunriseMs != null && Number.isFinite(sunriseMs)) {
    const a = Math.max(sMs, sunriseMs - 45 * 60e3)
    const b = Math.min(eMs, sunriseMs + 75 * 60e3)
    overlapMin = Math.max(0, (b - a) / 60e3)
  } else {
    // 没有日出时刻时，优先偏向 05:00–08:00 北京时清晨段（北京小时 = (ms+8h) % 24h）
    const bjOffset = 8 * 3600e3
    const dayStartUtc = Math.floor((sMs + bjOffset) / (24 * 3600e3)) * 24 * 3600e3 - bjOffset
    const a = Math.max(sMs, dayStartUtc + 5 * 3600e3)
    const b = Math.min(eMs, dayStartUtc + 8 * 3600e3)
    overlapMin = Math.max(0, (b - a) / 60e3)
  }
  let strSum = 0
  for (let i = c.iStart; i <= c.lastHit; i++) if (evals[i].anyActive) strSum += evals[i].strength
  const score = overlapMin * 2 + c.hitCount * 15 + strSum * 0.25
  return { iStart: c.iStart, iEnd: c.lastHit, hitCount: c.hitCount, sMs, eMs, score }
}

/* ---------------- 高度区间估算 ---------------- */

interface HourTop {
  aglFrom: number | null
  aglTo: number | null
  aslFrom: number | null
  aslTo: number | null
  open: boolean
  valleyMode: boolean
}

function estimateOneHour(ev: HourEval, groundElev: number | null): HourTop {
  const base = groundElev != null ? groundElev : 0
  const wetRh = FOG_RULES.layerWetRh

  // 山谷模式：机位干爽、脚下层湿，雾面在机位下方（用海拔高度 ASL 表达，避免负「离地高度」）
  if (ev.valleyActive && !ev.radActive && groundElev != null) {
    const below: LevelSample[] = []
    const allLevels: LevelSample[] = []
    const pushLv = (name: string, z: number | null, rh: number | null) => {
      const s = pressureSample(name, z, rh, null) // 不按 groundElev 过滤，山谷要看脚下的层
      if (!s) return
      const realAgl = z! - groundElev
      if (z! <= groundElev + 5) return // 仍剔除地下外插
      if (z! < groundElev - 15) below.push({ ...s, agl: r1(realAgl) })
      allLevels.push({ ...s, agl: r1(realAgl) })
    }
    pushLv('1000', ev.p.z1000, ev.p.rh1000)
    pushLv('975', ev.p.z975 ?? null, ev.p.rh975 ?? null)
    pushLv('950', ev.p.z950 ?? null, ev.p.rh950 ?? null)
    pushLv('925', ev.p.z925, ev.p.rh925)
    pushLv('850', ev.p.z850, ev.p.rh850)

    // 地面本身是干点（rh2m < 90），拿机位地面高度当 bracket 的自然上界
    const groundRh = ev.rh ?? 0
    const dryAbove = allLevels
      .filter((s) => s.asl > (ev.valleyLayerAsl ?? 0) && s.asl < groundElev && s.rh < wetRh)
      .sort((a, b) => a.asl - b.asl)[0]
    let aslTo: number
    if (dryAbove) aslTo = dryAbove.asl
    else if (groundRh < wetRh) aslTo = groundElev
    else aslTo = groundElev + 50 // 极端情况兜底

    const wetBelow = below.filter((s) => s.rh >= wetRh).sort((a, b) => b.asl - a.asl)[0]
    const aslFrom = wetBelow ? wetBelow.asl : (ev.valleyLayerAsl ?? groundElev - 300)
    const lo = Math.min(round10(aslFrom), round10(aslTo - 30))
    const hi = Math.max(round10(aslTo), lo + 30)
    return {
      aglFrom: null, aglTo: null, aslFrom: lo, aslTo: hi,
      open: false, valleyMode: true
    }
  }

  /* 地面起雾模式：仅当该小时地面雾路径成立（或近地层本身 ≥90% 接近饱和）时才从地面往上找连续湿层。
     防止在近地没雾时去抓一两公里高处的一片云，输出与结论矛盾的「假雾顶」。 */
  if (!ev.radActive && !ev.advActive && (ev.rh == null || ev.rh < wetRh)) {
    return { aglFrom: null, aglTo: null, aslFrom: null, aslTo: null, open: false, valleyMode: false }
  }

  const samples: LevelSample[] = []
  const r2 = ev.rh
  if (r2 != null) samples.push({ name: '2m', agl: 0, asl: base, rh: r2 })
  const above = mergeCloseLevels([
    pressureSample('1000', ev.p.z1000, ev.p.rh1000, groundElev),
    pressureSample('975', ev.p.z975 ?? null, ev.p.rh975 ?? null, groundElev),
    pressureSample('950', ev.p.z950 ?? null, ev.p.rh950 ?? null, groundElev),
    pressureSample('925', ev.p.z925, ev.p.rh925, groundElev),
    pressureSample('850', ev.p.z850, ev.p.rh850, groundElev)
  ].filter((s): s is LevelSample => s != null).map((s) => ({ ...s, agl: r1(s.asl - base), asl: s.asl })))
    .filter((s) => s.agl >= 15)

  for (const s of above) samples.push(s)
  samples.sort((a, b) => a.agl - b.agl)

  if (above.length === 0) {
    return { aglFrom: null, aglTo: null, aslFrom: null, aslTo: null, open: false, valleyMode: false }
  }

  // 从地面往上走：找到「湿层链」的最后一个湿点，以及它上面的首个干点（rh < 90）
  let lastWetAgl: number | null = null
  let dryAgl: number | null = null

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    if (lastWetAgl == null) {
      if (s.rh >= wetRh) lastWetAgl = s.agl
      continue
    }
    if (s.agl <= lastWetAgl) continue
    if (s.rh >= wetRh) {
      lastWetAgl = s.agl
    } else {
      dryAgl = s.agl
      break
    }
  }

  if (lastWetAgl == null) {
    // 2m 和近地层都没到 90%，只有个别层湿：给从该层起的保守范围
    const anyWet = samples.find((s) => s.rh >= wetRh)
    if (!anyWet) {
      return { aglFrom: null, aglTo: null, aslFrom: null, aslTo: null, open: false, valleyMode: false }
    }
    lastWetAgl = anyWet.agl
  }

  if (dryAgl != null && dryAgl > lastWetAgl) {
    const lo = round10(lastWetAgl)
    const hi = Math.max(round10(dryAgl), lo + 30)
    const aslLo = groundElev != null ? lo + groundElev : lo
    const aslHi = groundElev != null ? hi + groundElev : hi
    return {
      aglFrom: lo, aglTo: hi, aslFrom: aslLo, aslTo: aslHi,
      open: false, valleyMode: false
    }
  }

  // 一直到最高可用气压层都还湿（≥90%）：给得出下界，给不出可靠上界（或已连成厚低云）
  return {
    aglFrom: round10(lastWetAgl), aglTo: null,
    aslFrom: groundElev != null ? round10(lastWetAgl) + groundElev : round10(lastWetAgl),
    aslTo: null, open: true, valleyMode: false
  }
}

function computeHeight(
  evals: HourEval[], sampleIndices: number[], groundElev: number | null, valleyOverall: boolean
): FogHeight {
  const tops = sampleIndices.map((i) => estimateOneHour(evals[i], groundElev)).filter((t) =>
    t.aslFrom != null
  )

  const unknownText = groundElev != null
    ? '可用的上方气压层湿度数据不足，暂时估不出雾顶区间'
    : '缺机位海拔与上方气压层数据，暂时估不出雾顶区间'

  if (!tops.length) {
    return {
      aglFrom: null, aglTo: null, aslFrom: null, aslTo: null,
      topBand: 'unknown', relative: 'unknown',
      rangeText: unknownText,
      relativeText: '雾顶高度未给出（雾过程未成立或上方高度层缺测）',
      tipText: '没有明确的雾过程时不硬估雾顶高度，免得误导你按某个高度去爬楼。到现场先看地面能见度本身够不够。'
    }
  }

  // 若山谷模式占优（机位干爽、雾在脚下），单独按山谷模式出结果
  const valleyTops = tops.filter((t) => t.valleyMode)
  if (valleyOverall && valleyTops.length) {
    const aslFrom = round10(median(valleyTops.map((t) => t.aslFrom!))!)
    const aslTo = Math.max(round10(median(valleyTops.map((t) => t.aslTo!))!), aslFrom + 30)
    const belowLo = Math.max(0, Math.round(groundElev! - aslTo))
    const belowHi = Math.max(belowLo, Math.round(groundElev! - aslFrom))
    // 机位是否在雾上：由机位自身的近地饱和度直接决定（山谷路判据本身要求机位露点差 ≥2 K 干爽），
    // 不被「上界因层间距限制给到机位海拔」这个区间不确定度误判成 nearTop
    const d2mMed = median(sampleIndices.map((i) => evals[i].d2m).filter((v): v is number => v != null))
    const spotDry = d2mMed == null || d2mMed >= FOG_RULES.valley.spotD2mMin
    const aboveTop = spotDry
    const rangeLine = belowLo >= 15
      ? `估算云雾顶面海拔约 ${aslFrom}–${aslTo} 米（机位海拔约 ${Math.round(groundElev!)} 米，比机位低约 ${belowLo}–${belowHi} 米）`
      : `估算云雾顶面海拔约 ${aslFrom}–${aslTo} 米（区间上界受气压层间距限制给到机位高度，但机位处露点差约 ${d2mMed != null ? r1(d2mMed) : '—'} K 偏干爽，雾面主体在脚下）`
    return {
      aglFrom: null, aglTo: null, aslFrom, aslTo,
      topBand: aboveTop ? 'sweet' : 'thick',
      relative: aboveTop ? 'aboveTop' : 'nearTop',
      rangeText: rangeLine,
      relativeText: aboveTop
        ? '机位处空气相对干爽、饱和层在脚下气压层，机位处于雾面之上（山谷路径按气压层高度差判读，尚未做山地实测回测）'
        : '雾面估算高度贴近机位海拔，机位可能擦着雾顶边缘',
      tipText: aboveTop
        ? '这种「上面干爽、脚下成海」是山谷云海想要的结构；重点看日出方向山脊后面有没有阳光透进来，以及头顶中云有没有把光挡住。'
        : '雾顶贴着山顶时，站在山顶可能时而在雾里、时而露出来，适合等风把雾面吹开一条缝的瞬间。'
    }
  }

  const closed = tops.filter((t) => !t.open && t.aglTo != null)
  const groundElevOk = groundElev != null

  if (closed.length * 2 >= tops.length) {
    const aglFrom = round10(median(closed.map((t) => t.aglFrom!))!)
    const aglTo = Math.max(round10(median(closed.map((t) => t.aglTo!))!), aglFrom + 30)
    const aslFrom = groundElevOk ? aglFrom + Math.round(groundElev!) : aglFrom
    const aslTo = groundElevOk ? aglTo + Math.round(groundElev!) : aglTo
    const midAgl = (aglFrom + aglTo) / 2
    const topBand: FogHeight['topBand'] = midAgl < 100 ? 'thin' : midAgl <= 400 ? 'sweet' : 'thick'
    const rangeText = groundElevOk
      ? `估算雾顶高度：离地约 ${aglFrom}–${aglTo} 米（对应海拔约 ${aslFrom}–${aslTo} 米）`
      : `估算雾顶高度区间约 ${aglFrom}–${aglTo} 米（机位地面海拔缺测，这里按海平面高度层近似，仅供参考）`

    let tipText = ''
    if (topBand === 'sweet') {
      tipText = `这个高度带接近摄影常说的「平流雾甜区」。若你所在楼栋或机位高度落在离地 ${aglFrom}–${aglTo} 米之间，有机会拍到楼尖/山尖穿出雾面的画面；想完全站到雾海之上俯瞰，参考离地约 ${aglTo + 30}–${aglTo + 100} 米。`
    } else if (topBand === 'thin') {
      tipText = `雾顶估得偏低（多在离地 ${aglTo} 米以内），属于贴地薄雾到浅雾层：低角度拍树影、水面、田埂或路灯氛围更好，楼尖云海要靠高处往下看才明显。`
    } else {
      tipText = `雾顶估得偏高（离地中值超过 400 米），可能是较厚的雾层或与低云连在一起；地面容易全天发暗，能不能拍到光要看中云与上方低云漏不漏光。`
    }

    return {
      aglFrom, aglTo, aslFrom, aslTo, topBand,
      relative: 'inFog',
      rangeText,
      relativeText: '近地面接近饱和，机位地面多半处在雾层里；楼尖/山尖是否露出来取决于建筑高度与上面区间上限',
      tipText
    }
  }

  // 敞口：低层湿、上面更高层也湿，只有下界没有可靠上界
  const aglFrom = round10(median(tops.map((t) => t.aglFrom ?? 0))!)
  const aslFrom = groundElevOk ? aglFrom + Math.round(groundElev!) : aglFrom
  return {
    aglFrom, aglTo: null, aslFrom, aslTo: null,
    topBand: 'open',
    relative: 'inFog',
    rangeText: groundElevOk
      ? `估算雾层下界在离地约 ${aglFrom} 米附近，但上方气压层仍接近饱和，雾顶上限估不出来（海拔下界约 ${aslFrom} 米）`
      : `低层偏湿、上方气压层仍湿，雾层向上延伸较高（参考下界约 ${aglFrom} 米）`,
    relativeText: '机位近地面在湿层内；上方连续偏湿，存在连成厚低云压顶的可能',
    tipText: `「下面湿、上面也湿」时容易变成满天低云而不是边界清楚的雾海。若要到雾面上方，保守参考至少离地 ${aglFrom + 100}–${aglFrom + 200} 米以上再肉眼看；若头顶已是灰白一整片，升高也未必透光。`
  }
}

/* ---------------- 主入口 ---------------- */

export function computeFog(inp: FogComputeInput): FogResult {
  const groundElev = inp.groundElev != null && Number.isFinite(inp.groundElev) ? inp.groundElev : null
  const seaDirs = inp.seaDirs ?? null

  // 只保留目标日北京时 0–12 点，升序去重（给了 sunriseMs 时严格对齐其北京日历日，防跨日缓存混入）
  const seen = new Set<number>()
  const targetDay = inp.sunriseMs != null && Number.isFinite(inp.sunriseMs)
    ? new Date(inp.sunriseMs + 8 * 3600e3).toISOString().slice(0, 10)
    : null
  const pts = (inp.hours || [])
    .filter((p) => p && Number.isFinite(p.ms))
    .filter((p) => bjHour(p.ms) <= 12)
    .filter((p) => targetDay == null || new Date(p.ms + 8 * 3600e3).toISOString().slice(0, 10) === targetDay)
    .slice()
    .sort((a, b) => a.ms - b.ms)
    .filter((p) => { if (seen.has(p.ms)) return false; seen.add(p.ms); return true })

  const evals = pts.map((p) => evalHour(p, groundElev, seaDirs))

  const coreOk = evals.some((ev) => ev.d2m != null || ev.rh != null)
  if (!pts.length || !coreOk) {
    const missingPct: number | null = null
    return {
      pct: missingPct, hit: 0, total: 0,
      basis: [{
        label: '核心温湿数据', state: 'missing', value: '缺测',
        need: '气温、露点或相对湿度至少一项',
        why: '凌晨时段没有可用的温湿度数据，算不出环境潜势。'
      }],
      dataStatus: 'missing', verdict: 'missing', verdictText: '数据不足',
      paths: defaultPathsUnassessed(),
      scenes: [],
      times: computeTimes(evals, inp.sunriseMs).times,
      height: computeHeight([], [], groundElev, false),
      sourceNote: inp.sourceLabel || '气象数据未取到',
      guide: [
        '凌晨时段的气象数据不足（核心温湿缺测），这次无法给出雾层潜势参考。',
        '海温只影响平流海雾这一条路径，不再卡其他成因；有数据后满足任一主路径都可以参考。'
      ]
    }
  }

  const { times, bestRun } = computeTimes(evals, inp.sunriseMs)

  // 代表小时：优先主命中段里「真命中且离日出最近」的小时，保证依据列表与结论不打架；
  // 无命中段则取离日出最近的可算小时（此时 verdict 落在 none，除非数据不足为 missing）。
  let repIdx = 0
  {
    const targetMs = inp.sunriseMs != null && Number.isFinite(inp.sunriseMs)
      ? inp.sunriseMs - 30 * 60e3
      : (() => {
          const d = new Date(evals[0].p.ms + 8 * 3600e3)
          return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5, 30) - 8 * 3600e3
        })()
    const allIdx = evals.map((_, i) => i)
    const inRun = bestRun
      ? Array.from({ length: bestRun.iEnd - bestRun.iStart + 1 }, (_, k) => bestRun.iStart + k)
      : []
    const inRunActive = inRun.filter((i) => evals[i].anyActive)
    const allActive = allIdx.filter((i) => evals[i].anyActive)
    let pool = inRunActive.length ? inRunActive
      : allActive.length ? allActive
        : allIdx.filter((i) => evals[i].d2m != null || evals[i].rh != null)
    if (!pool.length) pool = allIdx
    let bestD = Infinity
    for (const i of pool) {
      const d = Math.abs(evals[i].p.ms - targetMs)
      if (d < bestD) { bestD = d; repIdx = i }
    }
  }

  const rep = evals[repIdx]
  const hitIndices = evals.map((ev, i) => (ev.anyActive ? i : -1)).filter((i) => i >= 0)
  const valleyOverall = hitIndices.some((i) => evals[i].valleyActive) && !hitIndices.some((i) => evals[i].radActive || evals[i].advActive)

  // 路径说明：该路径有命中小时时，取其中最强一小时的说明；未命中时取代表小时的未满足原因
  const bestOf = (pick: (e: HourEval) => boolean, str: (e: HourEval) => number): HourEval => {
    const pool = evals.filter(pick)
    if (!pool.length) return rep
    return pool.reduce((a, b) => (str(b) > str(a) ? b : a), pool[0])
  }
  const radRep = bestOf((e) => e.radActive, (e) => e.radStrength)
  // 海雾路未命中时，取「离代表小时最近且海温有数据」的小时解释原因，避免拿无海温的空档小时掩盖离岸风等真实原因
  const advRep = (() => {
    const anyAdv = evals.some((e) => e.advActive)
    if (anyAdv) return bestOf((e) => e.advActive, (e) => e.advStrength)
    const withSst = evals.filter((e) => e.p.sst != null)
    if (!withSst.length) return rep
    return withSst.reduce((a, b) =>
      (Math.abs(b.p.ms - rep.p.ms) < Math.abs(a.p.ms - rep.p.ms) ? b : a), withSst[0])
  })()
  const valRep = bestOf((e) => e.valleyActive, (e) => e.valleyStrength)
  const inPrimary = (i: number): boolean =>
    bestRun ? i >= bestRun.iStart && i <= bestRun.iEnd : true
  const hourLabel = (e: HourEval): string => `（参考时次 ${hmBj(e.p.ms)}${inPrimary(evals.indexOf(e)) ? '' : '，次要时段'}）`

  const paths: FogPathHit[] = [
    {
      key: 'radiation',
      name: '辐射雾 / 城市低空雾',
      active: evals.some((ev) => ev.radActive),
      strength: Math.max(...evals.map((ev) => (ev.radActive ? ev.radStrength : 0)), 0),
      detail: radRep.radHow + hourLabel(radRep)
    },
    {
      key: 'advection',
      name: '平流海雾（暖湿空气过海）',
      active: evals.some((ev) => ev.advActive),
      strength: Math.max(...evals.map((ev) => (ev.advActive ? ev.advStrength : 0)), 0),
      detail: advRep.advDetail + hourLabel(advRep)
    },
    {
      key: 'valley',
      name: '山谷云海（上干下湿）',
      active: evals.some((ev) => ev.valleyActive),
      strength: Math.max(...evals.map((ev) => (ev.valleyActive ? ev.valleyStrength : 0)), 0),
      detail: valRep.valleyDetail + hourLabel(valRep)
    }
  ]

  const surfaceHitIdx = evals
    .map((ev, i) => (ev.radActive || ev.advActive ? i : -1))
    .filter((i) => i >= 0 && (!bestRun || (i >= bestRun.iStart && i <= bestRun.iEnd)))
  const sampleIndices = valleyOverall
    ? (bestRun
        ? Array.from({ length: bestRun.iEnd - bestRun.iStart + 1 }, (_, k) => bestRun.iStart + k).filter((i) => evals[i].valleyActive)
        : evals.map((ev, i) => (ev.valleyActive ? i : -1)).filter((i) => i >= 0))
    : surfaceHitIdx
  const height = computeHeight(
    evals,
    sampleIndices.length ? sampleIndices : [],
    groundElev,
    valleyOverall
  )
  // 区分「雾路径根本没成立」与「雾成立了但高度层缺测」：前者直接说明未估算，不赖数据
  if (!sampleIndices.length && height.topBand === 'unknown') {
    height.rangeText = '当前时段雾成因路径没有整体成立，未估算雾顶高度'
    height.relativeText = '雾层未形成明显连片条件，机位与雾面的上下关系未给出'
  }

  /* ---- 6 条环境依据（pct = 满足数 ÷ 可判定数） ---- */
  const basis: FogBasis[] = []
  const R = FOG_RULES

  // 1 近地面饱和度（山谷路径看脚下层，不要求地面饱和）
  if (valleyOverall) {
    basis.push({
      label: '近地面水汽',
      state: 'na',
      value: rep.d2m != null ? `露点差 ${r1(rep.d2m)} K（机位干爽）` : '未按地面判',
      need: '山谷路不要求地面饱和',
      why: '山谷云海看的是脚下山谷饱和、机位所在高度干爽；地面不湿反而说明机位没被雾埋住。'
    })
  } else if (rep.d2m == null) {
    /* 露点差缺测（例如只有湿度没有温露点）时不判这条：标 missing 而不是 ✗，避免把「不知道」当成「不满足」 */
    basis.push({
      label: '近地面水汽（露点差 / 湿度）', state: 'missing',
      value: rep.rh != null ? `露点差缺测，RH ${Math.round(rep.rh)}%` : '缺测',
      need: `露点差 ≤${R.radD2m} K 且 RH ≥${R.radRh}%`,
      why: '贴近饱和是起雾最直接的物理条件；露点差缺测时不判这条，也不把它当成不满足。'
    })
  } else {
    const ok = rep.branchA || rep.branchB || rep.advActive
    basis.push({
      label: '近地面水汽（露点差 / 湿度）',
      state: ok ? 'ok' : 'no',
      value: `${rep.d2m != null ? `露点差 ${r1(rep.d2m)} K` : '露点差缺测'}，RH ${rep.rh != null ? Math.round(rep.rh) + '%' : '缺测'}`,
      need: `露点差 ≤${R.radD2m} K 且 RH ≥${R.radRh}%（ICON 印证路露点差 ≤${R.branchB_eD2m} K）`,
      why: '真雾的露点差中位数只有约 0.3°C。旧规则把风下限定在 2 m/s、只看三模式平均湿度，会把静风浓雾和 ECMWF 单模式雾漏掉。'
    })
  }

  // 2 风速
  if (rep.w == null) {
    basis.push({
      label: '10 m 风速', state: 'missing', value: '缺测',
      need: `≤${R.windMaxMain} m/s（海雾 ${R.adv.windMin}–${R.adv.windMax} m/s）`,
      why: '风速已统一换算为米每秒（m/s）。'
    })
  } else {
    const ok = rep.w <= R.windMaxMain || (rep.advWindOk && rep.hasSea)
    basis.push({
      label: '10 m 风速',
      state: ok ? 'ok' : 'no',
      value: `${r1(rep.w)} m/s`,
      need: `辐射/城市雾 ≤${R.windMaxMain} m/s；海雾 ${R.adv.windMin}–${R.adv.windMax} m/s`,
      why: '实测真雾的风速中位数约 1.6 m/s，静风到 1–2 级微风最容易攒出浓雾；风太大（超过 5 m/s）容易把雾搅散或抬成低云，但平流海雾在 5–7.5 m/s 向岸风时仍能上岸。'
    })
  }

  // 3 中云「保温被」
  if (rep.mid == null) {
    basis.push({
      label: '中云量（夜间保温被）', state: 'missing', value: '缺测',
      need: `≤${R.midMaxMain}%`,
      why: '中云会阻挡地面夜间向外太空辐射散热。'
    })
  } else {
    /* 与成因路径阈值保持一致：辐射/城市低空雾要求中云 ≤25%，平流海雾放宽到 ≤35% */
    const midOk = rep.mid <= R.midMaxMain || (rep.advActive && rep.mid <= R.adv.midMax)
    basis.push({
      label: '中云量（夜间保温被）',
      state: midOk ? 'ok' : 'no',
      value: `${Math.round(rep.mid)}%`,
      need: `辐射/城市雾 ≤${R.midMaxMain}%；平流海雾 ≤${R.adv.midMax}%`,
      why: '中云像一床被子捂住地面，夜里地面降不到露点温度就很难起雾——这解释了盆地为什么常「湿度 95% 却只是阴天」。回测真雾里 75% 的样本中云量为 0%。'
    })
  }

  // 4 雾顶上方是否有干层（品相：雾海 vs 低云压顶）
  if (height.topBand === 'unknown') {
    basis.push(sampleIndices.length
      ? {
          label: '雾顶上方干层', state: 'missing', value: '上方层缺测',
          need: '上方气压层湿度降到 90% 以下',
          why: '缺少上方气压层湿度，判断不了雾上面是不是干爽。'
        }
      : {
          label: '雾顶上方干层', state: 'na', value: '雾过程未成立，未评',
          need: '先看近地水汽、风与中云是否成雾',
          why: '地面雾条件本身没成立时不评雾顶品相，避免这一项重复扣分或制造矛盾。'
        })
  } else if (height.topBand === 'open') {
    basis.push({
      label: '雾顶上方干层', state: 'no', value: '上方数百米仍偏湿',
      need: '近地层之上能找到明显干层（RH <90%）',
      why: '上面干、下面湿，雾顶才是平的「云海面」；上面一直湿，容易连成一整片低云把天光全挡住。'
    })
  } else {
    basis.push({
      label: '雾顶上方干层',
      state: 'ok',
      value: height.relative === 'aboveTop' ? '机位处干爽、雾在脚下' : '雾层之上有较干的空气',
      need: '近地层之上能找到明显干层（RH <90%）',
      why: '上面干、下面湿，雾顶才是平的「云海面」，太阳出来时也更容易把雾面照亮而不是整片挡死。'
    })
  }

  // 5 模式低云量（弱参考）
  if (rep.low == null && rep.p.iconLow == null) {
    basis.push({
      label: '低云量（模式弱参考）', state: 'missing', value: '缺测',
      need: `≥${R.radLow}%（薄雾可不满足）`,
      why: '模式低云量对贴地薄雾经常低估，只作弱参考。'
    })
  } else {
    const lv = rep.low ?? 0
    const ilv = rep.p.iconLow ?? null
    const ok = lv >= R.radLow || (ilv != null && ilv >= R.radLow)
    basis.push({
      label: '低云量（模式弱参考）',
      state: ok ? 'ok' : 'no',
      value: `ECMWF ${rep.low != null ? Math.round(rep.low) + '%' : '—'}${ilv != null ? ` / ICON ${Math.round(ilv)}%` : ''}`,
      need: `≥${R.radLow}%（薄雾常不满足，不单独否决）`,
      why: '雾在模式里有时不算「低云」而算边界层雾，格点低云量可能只有 5–18%（例如成都平原）。所以这条只做旁证，低云报低不等于没有雾。'
    })
  }

  // 6 海温/冷面条件（只对应平流海雾这一条路径，缺海温不扣分不否决）
  if (rep.p.sst == null) {
    basis.push({
      label: '海温与露点关系（仅供海雾参考）',
      state: rep.hasSea ? 'missing' : 'na',
      value: rep.hasSea ? '近海但海温缺测' : '该点不临近期海面',
      need: '露点 − 海温 ≥ −0.3 K（仅平流海雾路需要）',
      why: '海温只决定「暖湿空气流过冷海面」这一类平流海雾，不是全部雾的门槛。海面不够冷照样可以有夜间辐射雾、城市低空雾和山谷云海。'
    })
  } else {
    const advColdOk = rep.tdSst != null && rep.tdSst >= R.adv.tdSstMin
    basis.push({
      label: '海温与露点关系（仅供海雾参考）',
      state: !rep.hasSea ? 'na' : advColdOk ? 'ok' : 'no',
      value: `海温 ${r1(rep.p.sst)}°C，露点−海温 ${rep.tdSst != null ? (rep.tdSst >= 0 ? '+' : '') + rep.tdSst + ' K' : '缺测'}`,
      need: `露点 − 海温 ≥ ${R.adv.tdSstMin} K（仅平流海雾路）`,
      why: rep.hasSea
        ? (advColdOk
            ? '暖湿空气的露点够得着（或高于）海面温度，空气贴海面流动时容易被冷却凝结，海雾这条路的水汽温差条件成立。'
            : '露点比海温低较多，空气流过海面时不容易被冷却到饱和，海雾这条路暂不占优势；但夜间地面辐射降温起雾不受海温限制。')
        : '周边无海，海温格点值可能是粗网格插到陆地上，不作为判断依据。'
    })
  }

  const usable = basis.filter((b) => b.state === 'ok' || b.state === 'no')
  const hit = usable.filter((b) => b.state === 'ok').length
  const total = usable.length
  const pct = total ? Math.round((hit / total) * 100) : null

  const windMissing = rep.w == null
  const vertMissing = sampleIndices.length > 0 && height.topBand === 'unknown'
  const dataStatus: FogResult['dataStatus'] = !coreOk
    ? 'missing'
    : windMissing || vertMissing
      ? 'partial'
      : 'ok'

  /* ---- 总体结论档位 ---- */
  let verdict: FogResult['verdict']
  let verdictText: string
  if (dataStatus === 'missing') {
    verdict = 'missing'
    verdictText = '数据不足'
  } else if (hitIndices.length > 0) {
    const strongHour = evals.some((ev) => ev.anyActive && ev.strength >= 88 && ev.mid != null && ev.mid <= 20)
    verdict = strongHour ? 'strong' : 'likely'
    verdictText = strongHour ? '潜势较高' : '潜势中等'
  } else {
    /* 结论必须与「是否有成因路径点亮」严格自洽（2027-01-01 无头浏览器实测抓出：
       曾出现三路全未点亮、雾窗与高度都说没雾，却因 basis 满足 3/5=60% 显示「潜势偏弱」的矛盾）。
       pct 只是环境条目的算术符合度，不再单独抬升结论档位。 */
    verdict = 'none'
    verdictText = '三路未点亮，暂无明显信号'
  }

  /* ---- 场景标签（简短，无夸张承诺） ---- */
  const scenes: string[] = []
  if (paths[1].active) scenes.push('向岸海雾上岸', '海岸平流雾')
  if (valleyOverall) scenes.push('山顶云海', '云雾穿谷')
  if (paths[0].active) {
    if (height.topBand === 'sweet') scenes.push('低空雾海', '楼尖/山尖穿雾')
    else if (height.topBand === 'thin') scenes.push('贴地晨雾', '薄霭层次')
    else if (height.topBand === 'thick' || height.topBand === 'open') scenes.push('偏厚雾层', '低云接地风险')
    else scenes.push('清晨雾环境')
  }
  // scenes 只列有路径支撑的形态标签；无路径点亮时不硬贴「高湿边缘环境」等标签。

  /* ---- 指导文案（严格避开禁用词：预报 / 概率 / 一定 / 必然 / 将出现 / 肯定会 / 准没错） ---- */
  const guide: string[] = []
  guide.push('这组结果算的是环境潜势与符合度，只作参考，不代表现场就会起雾；三条成因路径满足任意一条整体条件，卡片的结论就会点亮。')

  if (times.found) {
    guide.push(`时间参考：${times.summary}。${times.goldenNote}。`)
  } else {
    guide.push(`时间参考：${times.summary}，${times.goldenNote}。`)
  }

  guide.push(`高度与机位：${height.rangeText}。${height.relativeText}。`)

  // 海温解释（正名：海温不再当总闸）
  if (rep.p.sst == null && rep.hasSea) {
    guide.push('这次海温没有取到（没有海温数据），只影响「平流海雾」这一条路径；上面卡片的辐射雾与山谷云海判断本来就不需要海温。')
  } else if (!rep.hasSea) {
    guide.push('该机位 20 公里范围内没有海面（按地形高度表判定），平流海雾不参与点亮；主要参考辐射雾/城市低空雾或山谷云海路径。')
  } else if (!paths[1].active) {
    guide.push('平流海雾这条路这次没满足，不代表清晨没雾——夜长风静时的地面辐射冷却、盆地水汽滞留同样能起大雾，看「辐射雾 / 城市低空雾」那条是否点亮即可。')
  }

  // 上方透光：中云/高云和雨后
  if (rep.mid != null && rep.mid > R.midMaxMain) {
    guide.push(`这次中云量约 ${Math.round(rep.mid)}%，夜间地面像被厚被子捂着，不容易靠辐射降温起雾；即使已有外来海雾飘进来，头顶中云厚也会把光线滤掉，画面容易偏灰平。`)
  } else if (rep.p.high != null && rep.p.high >= 30 && rep.p.high <= 80) {
    guide.push(`高云量约 ${Math.round(rep.p.high)}%：适量高云在日出后可能给雾顶染上颜色，但若高云变成厚密卷层云挡住初升太阳，雾面会只剩漫射白光。`)
  }

  // 雨后背景提醒（不加成，只提示）
  const maxRain = Math.max(...evals.map((ev) => numOrNull(ev.p.precipPrev6) ?? 0), 0)
  if (maxRain >= 0.5) {
    guide.push(`注意：模型显示起雾前 6 小时累计降水约 ${r1(maxRain)} 毫米。雨后低空常残留低云和碎雨云、云底低且上方透光差，照片容易是灰蒙蒙一片而不是干净雾海，故雨后不作为加分项。`)
  }

  if (dataStatus !== 'ok') {
    guide.push('部分气象字段缺测（数据不完整），比如风速或上方气压层湿度没取全；对应条目已标「?」且没计入百分比，结论请降低一档看待。')
  }

  guide.push('网格模式分辨率在 9–25 公里左右，海岸线和山谷里的雾位置与散雾时间常和格点差一两个小时。出发前 1–2 小时看一眼下面就近机场的实况能见度、雾码 FG 和气象部门趋势，比单看模式更接近现场。')

  const hasIcon = evals.some((ev) => ev.p.iconD2m != null)
  const sourceNote = (inp.sourceLabel || '在线 ECMWF 与 ICON 逐小时数据') +
    (hasIcon ? '' : '（当前序列未含 ICON 印证层，走 ECMWF 单模式 A 路）') +
    '；下方就近机场实况（如展示）来自 NOAA 航空气象中心公开 METAR 报文'

  return {
    pct, hit, total, basis, dataStatus,
    verdict, verdictText, paths, scenes, times, height,
    guide, sourceNote
  }
}

function defaultPathsUnassessed(): FogPathHit[] {
  return [
    { key: 'radiation', name: '辐射雾 / 城市低空雾', active: false, strength: 0, detail: '缺凌晨温湿数据，未评估' },
    { key: 'advection', name: '平流海雾（暖湿空气过海）', active: false, strength: 0, detail: '缺凌晨温湿数据，未评估' },
    { key: 'valley', name: '山谷云海（上干下湿）', active: false, strength: 0, detail: '缺凌晨温湿数据，未评估' }
  ]
}
