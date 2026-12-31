import { SCORE_MAX, aodBand } from '@/data/forecast/levels'
import type { CloudLayer, Measure, Profile, RawPoint, Spot, SunPos } from '@/lib/forecast/types'
import { sunElevation } from './sun'

export function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v))
}

/* ---------- 评分 ---------- */

/* 高云是火烧云的“画布”。
   最佳区间 55–78%；低于 8% 基本没得烧；高于 78% 多为厚层云，反而挡光。
   注：模式对薄卷云常有漏报，所以低端做了缓坡而不是一刀切 */
export function fHigh(h: number): number {
  if (h < 8) return 0
  if (h <= 55) return (h - 8) / 47
  if (h <= 78) return 1
  return 0.25 + 0.75 * (100 - h) / 22
}

/* 低云挡地平线，越少越好 */
export function fLow(l: number): number {
  return clamp(1 - l / 82, 0, 1)
}

/* 中云适中最好，太厚会盖住 */
export function fMid(m: number): number {
  if (m <= 55) return 1
  return clamp(1 - (m - 55) / 40, 0, 1)
}

export function fAod(a: number): number {
  return aodBand(a).v
}

/* 下雨、起雾都不利 */
export function fWet(pop: number, rh: number): number {
  const p = pop < 40 ? 1 : pop < 70 ? 0.62 : 0.22
  const r = rh > 93 ? 0.5 : rh > 88 ? 0.78 : 1
  return p * r
}

/* 评分：乘法结构，任何一项差都会被放大，而不是被别的项补回来。
   再用 1.8 次方整体压缩——“条件好”不等于“一定烧”，
   误差总云量预报的 TCC 只有 0.47（1 天时效），所以必须保守。 */
/** 过滤掉 null / NaN / Infinity / 超范围的值，返回可参与计算的数或 null */
function num(v: number | null | undefined, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  if (v < min || v > max) return fallback
  return v
}

/* ---------- 物理修正项（2026-10-25 新增）----------
   下面三项都不改 scoreOf 的公式形状，只是往里补信号：
     ① 斜程 AOD：日落时光线是横穿大气的，光程是正午的十几到几十倍，
        同样的 AOD 在太阳低时消光严重得多；而原实现把 AOD 当与太阳高度无关。
     ② 地平线遮挡：原实现只看「我头顶的低云」，
        但真正杀死日落的是「太阳落下那个方向的低云」——两个完全不同的位置。
     ③ 雨停转好：降水把气溶胶洗掉、云开始裂，常出大烧；
        原实现只看降水概率（pop），雨停了 pop 仍然高，于是继续按坏天气罚。 */

/** 大气质量（Kasten–Young，1990）：光线穿过大气的相对光程 */
export function airmass(elDeg: number): number {
  /* 太阳在地平线下时直接光路断开，用地面斜程的保守值封顶 */
  const el = elDeg > 0 ? elDeg : 0
  const m = 1 / (Math.sin(el * Math.PI / 180) + 0.50572 * Math.pow(el + 6.07995, -1.6364))
  return clamp(m, 1, 38)
}

/** 斜程修正后的「等效 AOD」。
    比值 = 该小时的大气质量 / 基准大气质量：
      · 传 refMass（推荐）：以窗口内三个小时的平均光程为基准，
        整个窗口平均下来不改变分数水平，只调整小时之间的相对大小；
      · 传 refEl：以某个太阳高度为基准（2° ≈ 目标时刻）；
      · 都不传：按太阳高度 2° 算。 */
export function aodSlant(
  aod: number,
  sunEl: number | null | undefined,
  ref?: { refEl?: number | null; refMass?: number | null }
): number {
  if (sunEl == null || !Number.isFinite(sunEl)) return aod
  const refMass = ref?.refMass
  const refEl = ref?.refEl
  const base = refMass != null && Number.isFinite(refMass)
    ? refMass
    : airmass(refEl != null && Number.isFinite(refEl) ? refEl : 2)
  const ratio = airmass(sunEl) / (base || 1)
  /* 太阳低于地平线时照亮云层的路径更长，1.6 倍封顶；太阳高时最多降到 0.45 倍 */
  return clamp(aod * clamp(ratio, 0.45, 1.6), 0, 5)
}

/**
 * 评分公式的版本标识。
 *
 * 目前**只有 `'v1'`** —— 这是 2026-11-07 主人授权「为优化算法可以改公式」之后
 * 预埋的版本开关骨架（见 docs/ALGORITHM-COLLAB.md 红线 1 / §1.2）。
 *
 * 将来加 v2 时按这里的规矩来：
 *   · 把 `'v2'` 加进这个联合类型，并在 `scoreOfAt` 里开一条独立分支；
 *   · **v1 分支永远保留且逐位不变**（历史快照 `data/obs/forecast-*.json` 要能复算）；
 *   · `api.ts` 显式传版本，页面才会切到新分；不传时代码走 v1。
 */
export type ScoreFormula = 'v1'

export interface ScoreOpts {
  /** 该小时的太阳高度角（度）；给了就启用斜程 AOD 修正 */
  sunEl?: number | null
  /** 斜程修正的基准太阳高度（通常取目标时刻，保证目标小时的分数不变） */
  aodRefEl?: number | null
  /** 斜程修正的基准大气质量（窗口平均光程，推荐：不改变整体水平） */
  aodRefMass?: number | null
  /** 地平线遮挡系数 0–1：1 = 太阳方向干净，0.4 = 完全被低云封住 */
  horizonBlock?: number | null
  /** 雨停转好系数 0–1：1 = 两小时内停过雨且现在不再下，0 = 无此项 */
  rainRelief?: number | null
  /**
   * 中云的「画布抬升量」0–1（C 方案，见 midcloud.ts）。
   * 不传 / 传 0 → 与历史分数逐位一致（所有历史快照都能复算）。
   *
   * ★ 这是唯一会**抬高**分数的选项，所以只增不减的规则写在本函数里：
   *     h' = h + (1 − h) × lift
   *   · lift = 0 时 h' = h，与不传完全一样；
   *   · h' 永远 ≤ 1，且高云本来就好（h 接近 1）时几乎抬不动；
   *   · 为什么不是「把中云量加进高云量」：那样会跨过 fHigh 的 55% 平台跳台阶，
   *     实测一次 +61 分，太猛。详见 midcloud.ts 的 MidEvaluation.lift。
   */
  midLift?: number | null
  /**
   * 评分公式版本。**不传 = `'v1'`**，与历史快照逐位一致。
   *
   * 目前只接受 `'v1'`。传其它值会**直接抛错**，而不是静默按 v1 算 ——
   * 静默回退会让人以为自己在跑新公式、实际拿到旧分，等于造假数据。
   * 加 v2 的步骤见 `ScoreFormula` 的注释与 `docs/ALGORITHM-COLLAB.md` §1.2。
   */
  formula?: ScoreFormula
}

/**
 * 单个小时的完整评分。
 * 不传 opts 时与 scoreOf 完全等价（历史上所有分数都能对它复算）。
 */
export function scoreOfAt(m: Measure, opts: ScoreOpts = {}): number {
  /* 版本闸门（2026-11-07 预埋）：目前只认 'v1'。
     故意「未知版本直接抛错」而不是回退到 v1 —— 静默回退会让人以为在跑新公式，
     实际拿到的是旧分，等于造假数据。加 v2 时在这里开分支，v1 路径保持逐位不变。 */
  const formula = (opts.formula ?? 'v1') as string
  if (formula !== 'v1') {
    throw new Error(
      `scoreOfAt: 未知的评分公式版本 "${formula}"（当前只支持 'v1'）。` +
        ' 加 v2 的步骤见 docs/ALGORITHM-COLLAB.md §1.2。'
    )
  }

  /* 缺数据时按“最不利”处理：宁可低估，也不虚高。
     注意 NaN / Infinity 也会被当成缺测 —— 否则分数会变成 NaN 直接显示在页面上。 */
  const high = num(m.high, 90, 0, 100)
  const mid = num(m.mid, 60, 0, 100)
  const low = num(m.low, 70, 0, 100)
  const pop = num(m.pop, 60, 0, 100)
  const rh = num(m.rh, 90, 0, 100)
  const aodRaw = num(m.aod, 0.4, 0, 5)

  /* 画布可用度 h。默认只由高云决定，与历史完全一致。
     传了 midLift 才把「能透光的中云」折算进来（只增不减、永远 ≤ 1）。 */
  const h0 = clamp(fHigh(high), 0, 1)
  const lift = opts.midLift != null && Number.isFinite(opts.midLift) ? clamp(opts.midLift, 0, 1) : 0
  /* 中云只能在「高云画布不够」时补。高云超过甜区顶点（>78%，厚卷层云压满整天）时，
     问题不是画布少，而是整片云挡光 —— 加中云救不回来，反而会造出假高分。
     55% 是 fHigh 平台的起点；55–78% 区间 fHigh 恒为 1，本来也抬不动。 */
  const canLift = high <= 55
  const h = lift > 0 && canLift ? clamp(h0 + (1 - h0) * lift, 0, 1) : h0

  /* 没有高云画布、中云也帮不上 → 0 分（与历史一致） */
  if (h <= 0) return 0

  const lowF = 0.3 + 0.7 * fLow(low)
  const midF = 0.72 + 0.28 * fMid(mid)

  /* 气溶胶对色彩饱和度影响很大，权重比原来更重；
     给了太阳高度就按斜程换算一次等效 AOD */
  const aodEff = opts.sunEl === undefined
    ? aodRaw
    : aodSlant(aodRaw, opts.sunEl, { refEl: opts.aodRefEl, refMass: opts.aodRefMass })
  const aodF = 0.55 + 0.45 * fAod(clamp(aodEff, 0, 5))

  /* 下雨/起雾基本没戏，惩罚也要更重 */
  const wetF = 0.55 + 0.45 * fWet(pop, rh)

  let raw = h * lowF * midF * aodF * wetF

  /* ② 太阳方向的低云会挡掉整条光路（不是头顶的低云） */
  if (opts.horizonBlock != null) raw *= clamp(opts.horizonBlock, 0, 1)

  /* ③ 雨停转好：最多把被高 pop 压掉的分数找回一小部分，不许凭空加分 */
  if (opts.rainRelief != null && opts.rainRelief > 0) {
    /* 只给 3%：raw 进 1.8 次方后约等于 +5 分，属于「把误判的坏天气摘掉一点」的量级，
       再多就成了凭空加分 */
    raw *= 1 + 0.03 * clamp(opts.rainRelief, 0, 1)
  }

  const score = 100 * Math.pow(clamp(raw, 0, 1), 1.8)

  /* 兜底：任何意外都不让 NaN 流到界面上 */
  if (!Number.isFinite(score)) return 0
  return Math.round(Math.min(SCORE_MAX, score))
}

/** 基线评分（未加物理修正项），保留给历史对照与测试 */
export function scoreOf(m: Measure): number {
  return scoreOfAt(m)
}


/* ---------- 云底高度 ----------
   抬升凝结高度 LCL ≈ 125 × (气温 − 露点)，单位米。
   这是气象上最常用的估算式，误差在几百米量级，但足够判断“低云会不会挡住地平线”。 */
export function lclMeters(t: number | null, td: number | null): number | null {
  if (t == null || td == null) return null
  return Math.max(0, Math.round(125 * (t - td)))
}

/* ---------- 通透度 ----------
   摄影里的“水晶天 / 玻璃天”：气溶胶低、能见度高、云量少。 */
export function clarityOf(m: Measure): number {
  const aod = m.aod ?? 0.25
  const aodF = aod <= 0.12 ? 1 : aod <= 0.2 ? 0.92 : aod <= 0.3 ? 0.8 :
               aod <= 0.5 ? 0.6 : aod <= 0.8 ? 0.36 : 0.18

  const vis = m.vis
  const visF = vis == null ? 0.8 : vis >= 25 ? 1 : vis >= 15 ? 0.85 : vis >= 8 ? 0.65 : 0.4

  const total = clamp((m.high || 0) + (m.mid || 0) + (m.low || 0), 0, 100)
  const cloudF = total <= 20 ? 1 : total <= 45 ? 0.88 : total <= 70 ? 0.68 : 0.45

  const lowF = 1 - clamp((m.low || 0) / 100, 0, 1) * 0.35

  return Math.round(clamp(100 * aodF * visF * cloudF * lowF, 0, 100))
}

/* ---------- 云隙光（丁达尔 / 曙暮光条 / 耶稣光）----------
   和「太阳光柱」是两回事。旧版把两者混在一个“光柱”指数里，
   所以数值总是不对味。分开算：

   云隙光 = 太阳低 + 云有缝隙 + 低云不封地平线 + 空气里有散射介质
     · 太阳高度：-6°~+4° 最出戏（光条最长、明暗对比最强）；
       高于 18° 基本只剩普通斜射光。
     · 缝隙：一片云的“边缘密度”在云量 50% 附近最大（4c(1-c)），
       全晴没云没光条、全阴没有缝。中/高/低云各算一次取最大。
     · 低云：挡地平线就看不到光条落点。
     · 介质：AOD 太低（<0.08）空气太干净，光路看不见；
       0.15–0.5 最好；>0.8 变成漫射灰。
     · 降水：小雨柱反而能出“耶稣光打雨幕”，暴雨则全糊。 */
function edgeDensity(cover: number | null): number {
  if (cover == null) return 0
  const c = clamp(cover, 0, 100) / 100
  return c < 0.08 ? 0 : 4 * c * (1 - c)
}

export function crepuscularOf(
  m: Measure,
  sun: SunPos | null,
  opts?: { face?: number; cloudBase?: number | null }
): number {
  if (!sun) return 0
  const el = sun.el

  let sunF: number
  if (el >= -6 && el <= 4) sunF = 1
  else if (el > 4 && el <= 10) sunF = 0.8
  else if (el > 10 && el <= 18) sunF = 0.42
  else if (el < -6 && el >= -10) sunF = 0.55
  else sunF = 0.08

  /* 缝隙：中云、高云、低云各算一次，取最大（光条可以从任何一层漏下来）。
     2027-01-01 修正「云多挡完还报云隙光」：高云有缝、但中云 95% 盖在下面时，
     光条到不了地面（实测 低10/中95/高45 旧公式仍给 62 分，Top 5 冒出舞台光/反云隙光）。
     所以从某层漏下的光要乘以下层（中/低云）的透光率（1 − 覆盖率）：
       低云有缝：× 0.75，再 × 中云透光率（中云盖满时低云缝里只有灰幕、没有亮光条）
       中云有缝：× 低云透光率
       高云有缝：× 中云透光率 × 低云透光率
     （高云薄、透明度高，不算遮挡层。）
     另外要有“云”这件事本身：全晴 5% 云量谈不上云缝，最多算孤立积云的偶然光柱。 */
  const lowOpen = 1 - clamp(m.low ?? 0, 0, 100) / 100
  const midOpen = 1 - clamp(m.mid ?? 0, 0, 100) / 100
  const gapMid = edgeDensity(m.mid) * lowOpen
  const gapHigh = edgeDensity(m.high) * midOpen * lowOpen
  const gapLow = edgeDensity(m.low) * 0.75 * midOpen
  const gap = Math.max(gapMid, gapHigh, gapLow)
  const mostCover = Math.max(m.high ?? 0, m.mid ?? 0, m.low ?? 0)
  const presence = clamp(mostCover / 30, 0, 1)
  const gapF = presence * (0.15 + 0.85 * gap)

  /* 低云压住地平线：光条落点被吃掉 */
  const low = m.low ?? 0
  const lowF = low <= 20 ? 1 : 1 - clamp((low - 20) / 75, 0, 1) * 0.82

  /* 散射介质：和火烧云相反 —— 太干净反而看不见光条（pristine clear air produces
     invisible rays），0.1–0.5 最好，>0.8 变漫射灰。见 research/rays.md B.3 */
  const aod = m.aod ?? 0.25
  const aodF = aod < 0.05 ? 0.4 : aod < 0.1 ? 0.7 : aod <= 0.5 ? 1 : aod <= 0.8 ? 0.6 : 0.25

  const pop = m.pop ?? 0
  const popF = pop >= 80 ? 0.35 : pop >= 55 ? 0.6 : pop >= 30 ? 0.9 : 1

  const vis = m.vis
  const visF = vis == null ? 0.9 : vis >= 20 ? 1 : vis >= 10 ? 0.85 : vis >= 5 ? 0.6 : 0.35

  /* 低云云底太低时，云自己也成了“墙”，光条落不下来 */
  const cb = opts?.cloudBase ?? null
  const baseF = cb == null ? 1 : cb < 250 ? 0.55 : cb < 500 ? 0.75 : cb < 900 ? 0.9 : 1

  /* 朝向：面向太阳才看得到顺光光条；背对只剩反云隙光 */
  const faceF = opts?.face != null ? 0.55 + 0.45 * clamp(opts.face, 0, 1) : 1

  /* 0.85 的保守系数：几何上的“有缝”只是必要条件，不等于一定出片。
     没有历史回测，所以宁可低估；上限压到 95，避免出现“满分光柱”。 */
  const v = 100 * sunF * gapF * lowF * aodF * popF * visF * baseF * faceF
  return Math.round(clamp(v * 0.85, 0, 95))
}

/* ---------- 太阳光柱（日柱 / sun pillar）----------
   冰晶云里的片状冰晶把太阳光镜面反射成一根竖直光柱。
   判据（和云隙光完全不同，旧版没算这一块）：
     · 太阳高度 -8°~+5°：光柱高度随太阳高度变化，最低时最长
     · 必须是真的冰晶云：500 hPa ≤ -18℃、300 hPa ≤ -35℃
     · 高空云要薄：云量 10–60% 最好（太厚挡光，太薄不够亮）
     · 低云要少：< 25%，否则把太阳和光柱一起挡掉；中云 ≤30% 最好，厚中云同样挡光（2027-01-01 补）
     · 空气别太脏：AOD < 0.5，否则对比度被糊掉 */
export function pillarOf(m: Measure, sun: SunPos | null, layers?: CloudLayer[]): number {
  if (!sun) return 0
  const el = sun.el

  /* atoptics 的观测：太阳 9° 高仍有明显的下柱，日落后 30–60 分钟内光柱反而增强。
     所以窗口比旧版宽得多：-6°~+20° 都可能，-2°~+8° 最好；见 research/rays.md A.2 */
  let sunF: number
  if (el >= -2 && el <= 8) sunF = 1
  else if (el > 8 && el <= 20) sunF = 1 - (el - 8) / 12 * 0.55        /* +8°→+20°：1 → 0.45 */
  else if (el < -2 && el >= -6) sunF = 1 + (el + 2) / 4 * 0.45        /* -2°→-6°：1 → 0.55 */
  else sunF = 0

  /* 冰晶条件：高空温度 */
  let iceF = 0.75
  if (layers && layers.length) {
    const t500 = layers.find((l) => l.level === 500)?.t ?? null
    const t300 = layers.find((l) => l.level === 300)?.t ?? null
    if (t500 != null && t500 <= -18) iceF = 1
    else if (t500 != null && t500 > -10) iceF = 0.45
    if (t300 != null && t300 > -30) iceF = Math.min(iceF, 0.5)
  }

  const highCover = m.high ?? 0
  const highF = highCover < 8 ? 0.15
    : highCover <= 30 ? 0.75
      : highCover <= 60 ? 1
        : highCover <= 80 ? 0.6
          : 0.3

  const low = m.low ?? 0
  const lowF = low <= 15 ? 1 : low <= 30 ? 0.8 : low <= 55 ? 0.5 : 0.22

  /* 2027-01-01：中云（As / Ns / Ac 等）厚时同样会把太阳到冰晶云的光路挡掉。
     旧公式只看高云、低云，低10/中95 仍给 36 分（≥35 误报日柱）。
     中云 ≤30% 才当无遮挡，越厚扣得越狠（95%+ 时 ×0.1）。 */
  const mid = m.mid ?? 0
  const midF = mid <= 30 ? 1 : mid <= 50 ? 0.85 : mid <= 70 ? 0.55 : mid <= 85 ? 0.25 : 0.1

  /* 光柱要“亮结构 + 暗背景”，空气越干净对比越强，AOD >0.5 开始明显吃亏 */
  const aod = m.aod ?? 0.25
  const aodF = aod <= 0.3 ? 1 : aod <= 0.5 ? 0.8 : aod <= 0.8 ? 0.5 : 0.25

  const popF = (m.pop ?? 0) >= 70 ? 0.4 : 1
  const visF = m.vis == null ? 0.9 : m.vis >= 15 ? 1 : m.vis >= 8 ? 0.8 : 0.5

  /* 光柱是罕见现象：几何条件齐了也只给“有机会”级别，
     再乘 0.6 压一档 —— 所以**实际满值是 60**，不是 88。
     词条判据（phenomena.ts 的 pillar）必须按 60 标定，写 ≥70 会永不可达。 */
  const v = 100 * sunF * iceF * highF * lowF * midF * aodF * popF * visF
  return Math.round(clamp(v * 0.6, 0, 88))
}

/* ---------- 彩虹 ----------
   几何：太阳高度必须在 3°–42° 之间（低于 42° 才会出现）；
   天气：附近要有阵性降水，同时太阳还得能照进来；
   对流：CAPE 高说明有对流单体，比“大范围降水概率”更有意义。 */
export function rainbowOf(m: Measure, sun: SunPos | null, cape: number | null, rainNear: boolean): number {
  if (!sun) return 0
  const el = sun.el
  if (el < 3 || el > 42) return 0

  const sunF = el <= 30 ? 1 : 1 - (el - 30) / 12 * 0.8

  const rainF = rainNear ? 1 : ((m.pop || 0) >= 40 ? 0.85 : (m.pop || 0) >= 25 ? 0.55 : 0.15)
  if (!rainNear && (m.pop || 0) < 15) return 0

  const convF = cape != null && cape >= 1200 ? 1 : cape != null && cape >= 600 ? 0.8 : 0.6

  /* 2027-01-01：旧 openF 从低云+中云 70% 才开始扣、最多扣 70%，导致
     低云 92% + 中云 10% 仍得 43 分（≥35 误报彩虹）、全阴也有 20 分。
     彩虹要太阳照进雨幕：中低云合计 50% 起线性折减，≥95% 视为全挡（只留 10%）。 */
  const lowMid = (m.low || 0) + (m.mid || 0)
  const openF = 1 - clamp((lowMid - 50) / 45, 0, 1) * 0.9

  return Math.round(clamp(100 * sunF * rainF * convF * openF, 0, 100))
}

export function clarityLabel(v: number): string {
  return v >= 85 ? '水晶天' : v >= 70 ? '玻璃天' : v >= 55 ? '通透' : v >= 40 ? '一般' : '发灰'
}
/* 四个机会指数都是经验公式打分，未做概率标定，标签只描述条件齐备程度，不写「很可能」「概率低」 */
export function raysLabel(v: number): string {
  return v >= 70 ? '条件较齐' : v >= 45 ? '有机会' : v >= 25 ? '条件一般' : '条件偏弱'
}
export function pillarLabel(v: number): string {
  return v >= 55 ? '条件较齐' : v >= 35 ? '有机会' : v >= 20 ? '条件一般' : '条件偏弱'
}
export function rainbowLabel(v: number): string {
  return v >= 60 ? '条件较齐' : v >= 35 ? '有机会' : v >= 15 ? '条件偏弱' : '条件不足'
}

/* ---------- 鲜亮度（彩色程度）----------
   摄影里的「鲜艳度」。注意这一项**不是** SunsetBot 的 0–2.5 口径，
   本站在界面上永远写清是本站的 0–100 分，避免拿去和别人比数字。

   和「通透」的区别：
     · 通透看「干不干净」—— 越干净越高，没有云这一项；
     · 鲜亮度看「颜色能不能出来」—— 太干净反而只剩蓝，
       需要少量散射介质 + AOD 在 0.06–0.5 之间，且太阳离地平线要近（红光占主导）。
   所以雾霾天通透低、鲜亮度也低；水晶天通透满分，但鲜亮度只是「湛蓝」，
   真正「火烧」要的是干净的云 + 恰当的薄雾 + 低太阳角。 */
export function vividnessOf(m: Measure, sun: SunPos | null): number {
  if (!sun) return 0
  const el = sun.el

  let sunF: number
  if (el >= -6 && el <= 4) sunF = 1
  else if (el > 4 && el <= 10) sunF = 0.9
  else if (el > 10 && el <= 25) sunF = 0.62
  else if (el < -6 && el >= -10) sunF = 0.55
  else sunF = 0.2

  /* 散射介质：太少只剩纯蓝，太多发灰发浑 */
  const aod = m.aod ?? 0.25
  const aodF = aod < 0.06 ? 0.45
    : aod <= 0.12 ? 0.78
      : aod <= 0.3 ? 1
        : aod <= 0.5 ? 0.85
          : aod <= 0.8 ? 0.5
            : 0.24

  /* 着色要有载体：云不能太多也不能没有 */
  const high = m.high ?? 0
  const mid = m.mid ?? 0
  const low = m.low ?? 0
  const canvas = clamp(Math.max(high, mid * 0.9, low * 0.55) / 60, 0, 1)

  /* 挡住太阳的方向就什么颜色都看不到 */
  const lowF = low >= 80 ? 0.3 : low >= 55 ? 0.6 : low >= 30 ? 0.85 : 1

  const pop = m.pop ?? 0
  const popF = pop >= 70 ? 0.5 : pop >= 45 ? 0.78 : 1

  const vis = m.vis
  const visF = vis == null ? 0.9 : vis >= 20 ? 1 : vis >= 10 ? 0.85 : vis >= 5 ? 0.6 : 0.35

  return Math.round(clamp(100 * sunF * aodF * (0.25 + 0.75 * canvas) * lowF * popF * visF, 0, 100))
}

/** 鲜亮度文字档（本站口径；与「通透」的五档刻意区分） */
export function vividLabel(v: number): string {
  return v >= 80 ? '火烧'
    : v >= 62 ? '橙金'
      : v >= 45 ? '粉紫'
        : v >= 28 ? '湛蓝'
          : v >= 14 ? '淡彩'
            : '近灰'
}

/** 一层云能不能被低角度阳光从下方照亮 —— 直接给结论，不让人自己推 */
export function layerVerdict(l: CloudLayer): string {
  if (l.code === '--') return '这一层无云，不能当发光画布'

  /* ★ 必须按高度分开说，且不能写死「太阳落到地平线下」——日出时太阳是从地平线升上来。
     中高云在日出前/日落后一段时间仍可能被照到；低云更常只亮边缘或成剪影。 */
  const isLow = l.height < 2000

  if (l.lit) {
    if (l.cover < 15) return '薄云但量太少，面积偏小'
    return isLow
      ? '低云，较可能只在边缘被照亮形成金边，整片染色能力弱'
      : '中高云且遮挡较少，低角度阳光有机会从下方照亮（火烧云的主要画布）'
  }
  if (isLow) {
    return l.cover >= 60
      ? '低云偏多偏厚，容易挡住地平线方向的光'
      : '低云，较可能呈暗色剪影，薄边有时会被照亮'
  }
  return l.cover >= 60
    ? '这层云偏厚，阳光较难穿透'
    : '按当前湿度和下方遮挡估算，这层云透光条件偏弱'
}

/** 「日柱 / 太阳光柱」差在哪：一行文字，给界面直接显示 */
export function sunPillarNote(
  layers: CloudLayer[],
  sunAz: number | null,
  opts?: { score?: number; sunEl?: number | null }
): string {
  const t500 = layers.find((l) => l.level === 500)?.t ?? null
  const t300 = layers.find((l) => l.level === 300)?.t ?? null
  const high = layers.filter((l) => l.height >= 6000)
  const highCover = high.reduce((s, l) => Math.max(s, l.cover), 0)
  const iceOk = (t500 == null || t500 <= -18) && (t300 == null || t300 <= -30)
  const el = opts?.sunEl
  /* 旧版最后一支不看实际机位朝向也不看分数，只要云温合适就一律说「与机位朝向不匹配」，
     结果朝向正对的机位也被安上一个假原因。现在按真实判据顺序说。 */
  if (el != null && Number.isFinite(el) && (el < -6 || el > 20)) {
    return '当前太阳高度 ' + el.toFixed(1) + '° 不在光柱角度窗口（−6°～20°）内'
  }
  if (highCover < 8) return '高空几乎没云，缺冰晶载体'
  if (!iceOk) return '高空温度条件偏弱（光柱判据参考 500 hPa ≤ −18℃、300 hPa ≤ −30℃）'
  if (highCover > 80) return '高空云量较多（>80%），透光条件受限'
  return '高空有薄云且温度条件合适，光柱机会分 ' + (opts?.score ?? 0) +
    '（未直接判现场冰晶与方位匹配，分数为综合指数，太阳方位 ' +
    (sunAz == null ? '缺测' : sunAz + '°') + '）'
}

/* 彩虹：太阳高度 4–40°，且日落前两小时内有像样的降水概率
   教程要点：虹总在太阳对面，太阳低于 42° 才可能形成 */
export function rainbowHint(
  spot: Spot,
  times: string[],
  idx: number,
  prof: Profile | null,
  popAt: (k: number) => number | null
): boolean {
  /* 对流旺盛时降水概率会被低估，CAPE 作为补充判据 */
  const convective = !!prof && typeof prof.cape === 'number' && prof.cape >= 1500

  for (let back = 2; back >= 0; back--) {
    const k = idx - back
    if (k < 0) continue

    const popK = popAt(k)
    if (!(popK != null && popK >= 30) && !convective) continue

    const ms = Date.parse(times[k] + ':00+08:00')
    if (isNaN(ms)) continue

    const el = sunElevation(ms, spot.lat, spot.lon)
    if (el >= 4 && el <= 40) return true
  }
  return false
}

/* 高空湿度剖面 → 粗判云在哪个高度
   对应教程里的「斜温图」思路：湿度饱和的层次就是云层所在
   气压层高度：850≈1500m 700≈3000m 500≈5500m 400≈7200m */
export function profileOf(pr: RawPoint | null | undefined, idx: number): Profile | null {
  if (!pr || !pr.hourly) return null

  const h = pr.hourly
  function v(name: string): number | null {
    const arr = h[name]
    if (!arr) return null
    const x = arr[idx]
    return Number.isFinite(x) ? (x as number) : null
  }

  const rh850 = v('relative_humidity_850hPa')
  const rh700 = v('relative_humidity_700hPa')
  const rh500 = v('relative_humidity_500hPa')
  const rh400 = v('relative_humidity_400hPa')
  const blh = v('boundary_layer_height')
  const cape = v('cape')

  const lowWet = rh850 != null && rh850 >= 80
  const midWet = rh700 != null && rh700 >= 80
  const highWet = (rh500 != null && rh500 >= 60) || (rh400 != null && rh400 >= 60)

  let label: string
  let mod: number

  /* 标签按实际判据（850/700/500/400 hPa 相对湿度）说人话：
     rh850 ≥80% 只代表低层湿，不等于 METAR 那种「低云封挡」，也不直接等于地平线不清。 */
  if (lowWet && highWet) {
    label = '低层与高层湿度都偏高（850 hPa ≥80%）'
    mod = 0.72
  } else if (lowWet) {
    label = '低层湿度偏高（850 hPa ≥80%）'
    mod = 0.82
  } else if (highWet) {
    label = '高层偏湿、低层干爽'
    mod = 1.1
  } else if (midWet) {
    label = '中层湿度偏高（700 hPa ≥80%）'
    mod = 0.95
  } else {
    label = '各层偏干，云量条件偏少'
    mod = 0.9
  }

  /* 边界层很浅：霾和雾贴着地面，低角度视野差 */
  if (blh != null && blh < 350 && mod > 0.7) {
    label += ' · 边界层浅'
    mod *= 0.94
  }

  return { label: label, mod: mod, cape: cape }
}
