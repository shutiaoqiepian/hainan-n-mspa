/* ============================================================
   自动气象解读
   ------------------------------------------------------------
   参考 SunsetBot「详细预报」的写法：不只给一个分数，还要说清
   「为什么是这个分、哪一项在加分、哪一项在拖后腿」。
   全部由规则拼出，没有新的数据假设；数字都说清单位。
   ============================================================ */

import { LEVELS, aodBand } from '@/data/forecast/levels'
import type { CloudLayer, Conflict, Interpretation, KindKey, Measure, SunPos } from './types'
import { fAod, fHigh, fLow, fWet } from './scoring'

export interface InterpretInput {
  kind: KindKey
  score: number
  levelName: string
  m: Measure
  sun: SunPos | null
  spread: number
  faceOff: boolean
  face: string
  cloudBaseLow: number | null
  layers: CloudLayer[]
  cape: number | null
  day: number
  /** 旧口径的云层结构判断（profileOf 的结论），可选：有就写进解读 */
  profileLabel?: string
  profileMod?: number
}

const pct = (v: number | null): string => Math.round(v ?? 0) + '%'

/* 结论句式用的三个门槛，直接取自等级阈值，不再写死 82/66/48 ——
   改档位（比如这次把最高档改名）时，文案不会和等级表失步。 */
const bound = (name: string, dflt: number): number =>
  LEVELS.find((l) => l.name === name)?.min ?? dflt
const B_TOP = bound('大烧', 82)   // 82
const B_GOOD = bound('中烧', 66)  // 66
const B_OK = bound('小烧', 48)    // 48
const B_MAX = bound('世纪大烧', 92) // 92

export function interpret(i: InterpretInput): Interpretation {
  const pros: string[] = []
  const cons: string[] = []
  const m = i.m
  const high = m.high ?? 0
  const mid = m.mid ?? 0
  const low = m.low ?? 0
  const aod = m.aod ?? 0.25
  const pop = m.pop ?? 0

  /* ---- 高云：画布 ----
     ★ 区间必须和 scoring.ts 的 fHigh() 一致，否则文案会自相矛盾：
       fHigh: <8 → 0（没得烧）；8–55 → 线性爬坡；55–78 → 满分 1.0；>78 → 递减。
       原来这里写「30% 以上就落在理想区间」，但 30–55 其实只有 0.47–0.94 分，
       用户看到「30% 落在理想区间」配一个低分，会以为算错了。 */
  if (high < 8) {
    cons.push('高云只有 ' + pct(high) + '，不足以形成火烧云的“画布”')
  } else if (high < 40) {
    cons.push('高云 ' + pct(high) + ' 偏少，只能烧出一角，形不成整片')
  } else if (high < 55) {
    pros.push('高云 ' + pct(high) + '，够铺开，但还没到最理想的量')
  } else if (high <= 78) {
    pros.push('高云 ' + pct(high) + '，正好在 55–78% 的最佳区间，是火烧云最标准的画布')
  } else if (high <= 92) {
    cons.push('高云 ' + pct(high) + ' 偏多，容易糊成一整片，只剩边缘能烧')
  } else {
    cons.push('高云接近满云（' + pct(high) + '），太阳光被挡在外面')
  }

  /* ---- 低云：挡不挡地平线 ----
     ★ 「地平线略毛」是追霞圈口语，不是可验证的判据，这里换成能指认现象的说法：
       低云 15–30% 的实际影响是「太阳落到底部那条云带里会被切成几段」，
       而不是画质变“毛”。 */
  /* ★ 全国 224 机位里有 24 个山顶机位（五台山、五指山主峰、梧桐山…），
     还有西藏/新疆/内蒙古/青海等大量内陆机位。
     原来这里写死「沉入海面」，对它们全是错的。
     改成中立说法：日出「升起」、日落「落下」，后面统一用「地平线」。 */
  const horizonAct = i.kind === 'sunrise' ? '升起' : '落下'
  /* 注意：low 是区域平均低云量，不等于日出/日落方位地平线无遮挡（那部分由 horizonBlock 处理） */
  if (low <= 15) {
    pros.push('低云少（' + pct(low) + '），头顶及周边低层云量不多')
  } else if (low <= 30) {
    pros.push('低云 ' + pct(low) + '，低层云遮挡相对较轻')
  } else if (low <= 60) {
    cons.push('低云 ' + pct(low) + '，太阳' + horizonAct + '前后可能受到低云遮挡')
  } else {
    cons.push('低云 ' + pct(low) + '，遮挡较重，太阳可能较早被低云遮住')
  }

  /* ---- 中云：厚不厚（阈值对齐 scoring.ts 的 fMid：≤55% 满分，55% 起递减） ---- */
  if (mid > 70) {
    cons.push('中云 ' + pct(mid) + ' 偏多偏厚，容易遮挡阳光')
  } else if (mid > 55) {
    cons.push('中云 ' + pct(mid) + ' 开始超出满分区间（55% 以内不扣中云因子）')
  } else if (mid >= 35) {
    pros.push('中云 ' + pct(mid) + '，按评分规则中云项不扣分（55% 以内）')
  }

  /* ---- 通透度 ---- */
  const band = aodBand(aod)
  if (aod <= 0.15) {
    pros.push('AOD ' + aod.toFixed(2) + '（' + band.name + '），气溶胶少、空气较通透')
  } else if (aod <= 0.3) {
    pros.push('AOD ' + aod.toFixed(2) + '（' + band.name + '），气溶胶不算多')
  } else if (aod <= 0.5) {
    cons.push('AOD ' + aod.toFixed(2) + '（' + band.name + '），气溶胶偏多，空气通透度一般')
  } else {
    cons.push('AOD ' + aod.toFixed(2) + '（' + band.name + '），气溶胶较浓，空气通透度偏低')
  }

  /* ---- 降水 / 湿度（pop 是降水概率，不是云底厚度观测，不能拿 pop 推云底） ---- */
  if (pop >= 70) {
    cons.push('降水概率 ' + pct(pop) + '，下雨影响观赏和行程的风险较高')
  } else if (pop >= 40) {
    cons.push('降水概率 ' + pct(pop) + '，有阵雨风险（若雨后云隙打开也可能转好）')
  }

  const rh = m.rh
  if (rh != null && rh >= 93) {
    cons.push('2 米湿度 ' + pct(rh) + '，接近饱和，有起雾风险')
  }

  /* ---- 云底高度：LCL 只是凝结高度估算，只有确有低云时才能说「低云底」，且不等于地面雾 ---- */
  if (i.cloudBaseLow != null && i.cloudBaseLow < 400 && low >= 25) {
    cons.push('估算低云云底约 ' + i.cloudBaseLow + ' 米（偏低），近地面到云底的空间较小，注意低层遮挡')
  }

  /* ---- 能见度 ---- */
  if (m.vis != null && m.vis < 8) {
    cons.push('能见度 ' + Math.round(m.vis) + ' km 偏低，远景和地平线容易发灰')
  }

  /* ---- 模式分歧 ---- */
  if (i.spread >= 18) {
    cons.push('模式分歧标准差 ' + i.spread + ' 分，预报把握偏低，出发前可再对照临近预报')
  }

  /* ---- 朝向 ---- */
  if (i.faceOff) {
    /* 不写「太阳不在画面里」：35° 偏差在广角镜头里照样进画，只是机位标注朝向不符 */
    cons.push('太阳方位与机位标注朝向（朝' + i.face + '）偏差较大，已按朝向规则扣分')
  }

  /* ---- 云种补充 ---- */
  const gen = genusPhrase(i.layers, i.kind)
  if (gen) pros.push(gen)

  /* ---- 云层垂直结构（旧口径里最容易被忽略的一项）---- */
  if (i.profileMod != null && i.profileMod < 0.92 && i.profileLabel) {
    cons.push('高空湿度剖面修正不利：' + i.profileLabel +
      '（这一项会把分数乘以 ' + i.profileMod.toFixed(2) + '，约扣 ' + Math.round((1 - i.profileMod) * 100) + '%）')
  }

  /* ---- 时效 ---- */
  if (i.day === 1) {
    cons.push('这是明天的预报，时效更长、误差可能更大，分数已乘以 0.95（打 95 折）')
  }

  /* ---- 找主导因子：分数是乘法，最弱的一项决定结果 ----
     这样解读能解释“明明高云 53% 为什么还是低分”。 */
  const factors: Array<{ name: string; v: number; say: string }> = [
    { name: '高云画布', v: Math.max(0.05, fHigh(high)),
      say: '高云 ' + pct(high) + (high < 8 ? '，几乎没有' : high < 55 ? '，偏少' : high <= 78 ? '，量正好' : '，偏多挡光') },
    { name: '低云遮挡', v: 0.3 + 0.7 * fLow(low),
      say: '低云 ' + pct(low) + (low <= 30 ? '，遮挡较轻' : low <= 60 ? '，可能遮挡地平线' : '，明显压住地平线') },
    { name: '通透度', v: 0.55 + 0.45 * fAod(aod), say: 'AOD ' + aod.toFixed(2) + '（' + band.name + '）' },
    { name: '降水湿度', v: 0.55 + 0.45 * fWet(pop, rh ?? 80), say: '降水 ' + pct(pop) + '、湿度 ' + pct(rh) }
  ]
  if (i.profileMod != null) {
    factors.push({ name: '云层结构', v: i.profileMod, say: i.profileLabel ?? '云层结构' })
  }
  factors.sort((a, b) => a.v - b.v)

  /* ★ 原来不管系数多少都直接叫「主要短板」，导致低云 0% 时
     也出现「地平线干净」和「低云遮挡是主要短板」同时出现在一段话里。
     系数是乘法链里的一项，各因子的下限不同（低云最低 0.3、通透最低 0.55），
     所以「最低」不代表「差」。这里改成：
       · 系数 < 0.7 才算真的拖后腿，值得点名为短板；
       · 都在 0.7 以上时，说「没有明显短板」，并给出最接近下限的那一项作为参照。
     0.7 这个门槛：低于它意味着该项把总分砍掉了 30% 以上，肉眼可辨。 */
  const SHORT_BOARD = 0.7
  const weakest = factors.find((f) => f.v < SHORT_BOARD) ?? null
  /** 短板的中文说法：带系数，并解释「系数是什么」 */
  /* f.v 是乘法链里的因子，外面还会取 1.8 次方，不能把 f.v×100 说成「子项得分」 */
  const weakPhrase = (f: { name: string; v: number; say: string }): string =>
    f.name + '（' + f.say + '，对总分拖累较明显）'
  /* 没有明显短板时的说法。
     ★ 这里**不能**点名具体是哪一项 —— 哪怕它是「最低」的，只要没低于 0.7，
       点它的名就会和上面 pros 里的「地平线干净」直接打架
       （实测：低云 15% 时 pros 说地平线干净，headline 说最弱是低云遮挡）。
       说「各项均衡」就够了，用户不需要知道哪一项相对最低。 */
  const noWeak = '各项条件比较均衡，没有哪一项明显拖后腿'
  /* 挑「最值得说」的优点。
     ★ 不能直接取系数最高的那一项：高云 65%（满分 1.0）、AOD 0.12（满分 1.0）、
       降水 5%（满分 1.0）三项并列时，按数组顺序会选中「降水 5%」——
       这对用户几乎没信息量（晴天本来就很少下雨）。
       乘法评分下「并列满分」很常见，所以按下面的优先级取第一个满分/接近满分的项：
         高云（画布）> 通透度 > 低云 > 降水湿度
       高云排第一：它是火烧云的必要条件，也是用户最想知道的「今天天上有没有东西可烧」。 */
  const STRONG_PRIORITY = ['高云画布', '通透度', '低云遮挡', '降水湿度', '云层结构']
  /* 高云只要 ≥0.75（约 43% 以上），就是比「降水概率低」更值得说的信息 ——
     用户关心的是「天上有没有东西可烧」，不是「会不会下雨」。

     ★ 加权必须是**硬提升**而不是加一个小数：各项系数上限都是 1.0，
       高云 0.787 加 0.15 只有 0.937，仍然输给降水的 1.0，等于没加权（实测踩过）。
       所以只要高云达到门槛，直接把它抬到 2.0（远高于任何真实系数），
       保证它排第一；这改变的是「先说哪一项」，不改变分数本身。 */
  const strongScore = (f: { name: string; v: number }): number =>
    f.name === '高云画布' && f.v >= 0.75 ? 2 : f.v
  const strongest = [...factors]
    .sort((a, b) => strongScore(b) - strongScore(a) ||
      STRONG_PRIORITY.indexOf(a.name) - STRONG_PRIORITY.indexOf(b.name))[0]

  /** 最强项的表达。降水/湿度做优点时信息量低，换成更具体的说法 */
  const strongPhrase = (): string => {
    switch (strongest.name) {
      case '降水湿度':
        return pop <= 25 ? '降水概率较低（' + pct(pop) + '）' : '近地面湿度条件尚可（' + pct(rh) + '）'
      case '通透度':
        return '空气较通透（AOD ' + aod.toFixed(2) + '，' + band.name + '）'
      case '低云遮挡':
        return '低云不多（' + pct(low) + '），低层遮挡相对较轻'
      case '高云画布':
        /* 只有真的落在 55–78% 才能说「量正合适」。
           低于 55% 是「少」，高于 78% 是「多」，方向相反，不能共用一句
           （实测：高云 80% 曾被说成「略少于最佳量」）。 */
        if (high >= 55 && high <= 78) {
          return '高云 ' + pct(high) + '，在画布最佳区间（55–78%）内'
        }
        return high < 55
          ? '高云 ' + pct(high) + '，有一定云量但少于 55–78% 的最佳区间'
          : '高云 ' + pct(high) + '，云量偏多，存在糊成一片或挡光风险'
      default:
        return strongest.say
    }
  }

  /* ---- 结论 ----
     ★ 三种情况分别说，不再一律套「最弱的是 X」：
       · 有短板（系数 <0.7）→ 点名短板，这是用户最需要知道的信息
       · 没短板但分数不高 → 说明是「各项都平平、没有拖累也没有加成」
         这才是真实原因（乘法结构里，全项 0.85 也会把满分压到 50 分左右）
       · 分数高 → 说最强项，而不是把「降水 10%」这种常态当优点 */
  const hasWeak = weakest !== null
  let headline: string
  if (i.score >= B_MAX) {
    /* 原文写「一年里也没几次」，与本站自己的存档对不上：
       1054 份快照、6889 个机位日里 ≥92 只有 4 条（0.06%），
       摊到单个机位约五年一次，不是「一年几次」。改成不编频率的说法。 */
    headline = '这是「世纪大烧」档：' + strongPhrase() + '，各项都在线，本站历史上极少报出'
  } else if (i.score >= B_TOP) {
    headline = '条件较好（大烧档）：' + strongPhrase() + '，综合分达到「大烧」线'
  } else if (i.score >= B_GOOD) {
    headline = hasWeak
      ? '可以跑：' + strongPhrase() + '；主要短板是' + weakPhrase(weakest)
      : '可以跑：' + strongPhrase() + '；' + noWeak
  } else if (i.score >= B_OK) {
    headline = hasWeak
      ? '就近可以去：' + weakPhrase(weakest) + '，是拉低分数的主因'
      : '就近可以去：' + noWeak + '，分数不高是各项都只到中等，不是哪一项特别差'
  } else {
    headline = hasWeak
      ? '不太值得专门跑：' + weakPhrase(weakest) + '，这几项相乘后只剩 ' + i.score + ' 分'
      : '不太值得专门跑：各项都偏低且没有一项突出，相乘后只剩 ' + i.score + ' 分'
  }

  /* ---- 出发建议 ---- */
  const advice = adviceOf(i, low, pop)

  return {
    headline,
    pros: pros.slice(0, 5),
    cons: cons.slice(0, 5),
    advice
  }
}

function genusPhrase(layers: CloudLayer[], kind: InterpretInput['kind']): string {
  if (!layers.length) return ''
  const hi = layers.filter((l) => l.height >= 6000 && l.code !== '--').pop()
  if (!hi) return ''
  const sunWord = kind === 'sunrise' ? '朝阳' : '夕阳'
  if (hi.code === 'Ci') return '高空有卷云（丝缕状），有机会被' + sunWord + '照成亮色丝缕'
  if (hi.code === 'Cc') return '高空有卷积云（鱼鳞/排骨状），有机会被' + sunWord + '照出暖色纹理'
  if (hi.code === 'Cs') return '高空有卷层云（薄幕状），可能整片被照亮，但是否太厚会影响效果'
  return ''
}

function adviceOf(i: InterpretInput, low: number, pop: number): string {
  /* ★ 日出的时间建议不能照抄日落；出发建议只给时间与客观风险，不写主观拍法指令
     （2026-12-31 起按主人意见删去「机位很挤」「一年排得上号」「一两分钟」等无数据断言）。 */
  const timing = i.kind === 'sunrise'
    ? '建议提前 30–40 分钟到位'
    : '建议提前 40 分钟到位，日落后若高云仍在可能还有一段余光'

  if (i.score >= B_TOP) {
    return timing + '。' +
      (pop >= 40 ? '降水概率 ' + pct(pop) + '，留意阵雨对行程的影响。' : '')
  }
  if (i.score >= B_GOOD) {
    return timing + '。' +
      (low > 40 ? '低云 ' + pct(low) + ' 偏多，地平线方向有遮挡风险。' : '')
  }
  if (i.score >= B_OK) {
    return '顺路可以看，' + timing + '。'
  }
  return '这一次不建议专程跑；人已经在附近的话，就近看看即可。'
}

/* ---------- 模式打架：ECMWF（云种用的那套）vs 多模式平均 ----------
   界面上「云量%」是三个模式的平均，而「云种」只有 ECMWF 一家。
   两家差得远时，用户会看到「高云 49%」配「高云：无」这种自相矛盾的组合，
   必须显式标出来，否则会以为算错了。阈值取 20 个百分点（原来 30 太宽，实际很少触发）。 */
export const CONFLICT_THRESHOLD = 20

export function conflictsOf(m: Measure, ecmwf: { high: number | null; mid: number | null; low: number | null }): Conflict[] {
  const out: Conflict[] = []
  const bands: Array<['高云' | '中云' | '低云', number | null, number | null]> = [
    ['高云', m.high, ecmwf.high],
    ['中云', m.mid, ecmwf.mid],
    ['低云', m.low, ecmwf.low]
  ]
  for (const [band, avgV, ecmV] of bands) {
    if (avgV == null || ecmV == null) continue
    const diff = Math.round(avgV - ecmV)
    if (Math.abs(diff) < CONFLICT_THRESHOLD) continue
    const text =
      diff > 0
        ? '平均 ' + Math.round(avgV) + '%、ECMWF 只有 ' + Math.round(ecmV) + '%：ICON/GFS 报得多，ECMWF 报得少'
        : '平均 ' + Math.round(avgV) + '%、ECMWF 却有 ' + Math.round(ecmV) + '%：ECMWF 报得多，ICON/GFS 报得少'
    out.push({ band, ecmwf: Math.round(ecmV), avg: Math.round(avgV), diff, text })
  }
  return out
}

/** 供别处检查：分数和文案口径别打架 */
export function scoreBandOf(score: number): 'top' | 'good' | 'ok' | 'low' {
  return score >= B_TOP ? 'top' : score >= B_GOOD ? 'good' : score >= B_OK ? 'ok' : 'low'
}
