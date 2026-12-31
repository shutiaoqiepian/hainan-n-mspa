/* ============================================================
   摄影圈天象词库 + 匹配规则
   ------------------------------------------------------------
   追霞圈（小红书 / 抖音 / 微信群）说天气，用的不是气象术语，
   而是「大烧 / 小烧 / 耶稣光 / 鱼鳞云 / 排骨云」这类黑话。
   这一份把两边对上：每个词条都带一个 match()，条件满足时
   就会出现在机位详情里，告诉用户「现在这个天能拍什么」。

   词条来源（均可在 References 里点到）：
     · 追霞者常用的「小烧 / 中烧 / 大烧」分级 —— 荆楚网《小烧？中烧？
       大烧？追霞者网上分享火烧云情报》
     · 云属与云种命名 —— WMO《国际云图》(International Cloud Atlas)
     · 晕、幻日、环天顶弧等冰晶光学现象 —— 维基百科「晕」条目
     · 火烧云/AOD 判据 —— SunsetBot 教程
     · 平台口语（天空调色盘、云被烧穿等）来自小红书/抖音追霞话题
   注意：词条里的「条件」是按我们的数据能判断的近似，不是严格气象判据。
   ============================================================ */

import type { CloudLayer, KindKey, PhenoRarity, Phototip, TimeScope } from '@/lib/forecast/types'

export type PhenoGroup = '霞' | '光束' | '冰晶光学' | '云' | '大气' | '平台口语'

export interface PhenoContext {
  kind: KindKey
  score: number
  high: number
  mid: number
  low: number
  aod: number
  pop: number
  rh: number | null
  vis: number | null
  cape: number | null
  sunEl: number | null
  crep: number
  pillar: number
  clarity: number
  rainbow: number
  cloudBaseLow: number | null
  spread: number
  faceOff: boolean
  /**
   * 机位朝向与**反日点**（太阳方位 +180°）的匹配度，0.55–1，1 = 正对反日点。
   * 反云隙光、反日弧这类现象的几何前提是「真的背对太阳」，
   * 而 faceOff 只表示「偏离太阳 37° 以上」—— 37° 离 180° 差得很远，
   * 用它判反云隙光会把侧逆光的机位也算成能拍到反日点的光条。
   */
  antiFace: number
  layers: CloudLayer[]
  t2m: number | null
  /** ECMWF 2 m 露点（°C，来自 m.td2m；与 t2m 配套算近地露点差，供雾类词条替代粗网格 GFS 能见度）。可选以保证旧测试构造器兼容 */
  td2m?: number | null
}

export interface Phenomenon {
  key: string
  name: string
  /** 别名 / 黑话 */
  alias: string
  group: PhenoGroup
  /** 时段域。不写就按下面的 SCOPES 表查，再查不到按 any —— 老词条一行都不用改 */
  scope?: TimeScope
  /** 出现时间（人话）。不写就按 HOURS 表查，再查不到按 scope 给粗标签 */
  hours?: string
  /** 出现的条件，人话（词典里展示） */
  when: string
  /** 拍摄提示（可选）：只保留极短提示；无通用可靠建议时省略，前端空值不渲染 */
  shoot?: string
  /** 主要流传平台 */
  platform: string
  /** 本地（海南）出现概率 */
  local?: PhenoRarity
  /** 0 = 不匹配，1 = 有机会，2 = 很有戏 */
  match: (c: PhenoContext) => number
}

function has(layers: CloudLayer[], code: string, minCover = 25): boolean {
  return layers.some((l) => l.code === code && l.cover >= minCover)
}
/**
 * ECMWF 近地露点差（°C，保留 0.1 精度避免 IEEE754 浮点尾差）。
 * 缺测返回 null，调用方按「判不了就不报」处理（宁漏不误）。
 */
function ecmwfDewSpread(c: PhenoContext): number | null {
  if (c.t2m == null || c.td2m == null) return null
  if (!Number.isFinite(c.t2m) || !Number.isFinite(c.td2m)) return null
  return Math.round((c.t2m - c.td2m) * 10) / 10
}

/* ---------- 云遮挡闸门（2027-01-01 加入） ----------
   高云（卷云 / 卷层云）薄、能透光，也是冰晶晕与晚霞的发生层；
   真正把太阳和天空挡死的是低云与中云。这里用「低云量 + 中云量」近似光路被挡程度
   （两者都是格点面平均，判不出云缝位置，所以只做保守闸门，宁漏不误）：
     · 直射光学（日/月晕族、幻日、环天顶弧、46° 晕、幻日环、环地平弧）：≤ OPEN_DIRECT
     · 霞光 / 天光类（回光返照、朝霞、粉紫霞、玫瑰金、黄金时刻、蓝调）：≤ OPEN_GLOW
     · 发生层本身在低/中云的（虹彩云、月华）不能把生成层自己算进合计，单独写各层上限
   这些是经验闸门，不是气象学阈值；改了阈值必须同步改对应词条的 when 文案。 */
const OPEN_DIRECT = 60
const OPEN_GLOW = 85
function lowMidCover(c: PhenoContext): number {
  return (c.low ?? 0) + (c.mid ?? 0)
}
function skyOpen(c: PhenoContext, limit: number): boolean {
  return lowMidCover(c) <= limit
}

function highGenus(c: PhenoContext): string {
  const hi = c.layers.filter((l) => l.height >= 6000 && l.code !== '--')
  if (hi.length) return hi[hi.length - 1].genus
  /* 退路：剖面里没有高云层时，用高云量（cloud_cover_high）代理。
     实测海南 3 天 42 小时：300 hPa 云量恒为 0、200 hPa 仅 4 小时 ≥30%，
     而 cloud_cover_high 同一时段明显更高。只认 layers 的结果就是
     白天五条冰晶判据整年几乎不命中，「其它时段」永远是空的。
     退路只判「有高云」，不细分属名 —— 所以下面各条的属名判断都接受「卷云」。 */
  if ((c.high ?? 0) >= 30) return '卷云'
  return ''
}

export const PHENOMENA: Phenomenon[] = [
  /* ---------------- 霞 ---------------- */
  {

    key: 'burn',
    name: '火烧云（大烧）',
    alias: '天空着火 / 火烧天 / 世纪大烧',
    group: '霞',
    when: '综合分 78 分以上（88 分以上给强提示）；高分通常对应中高云透光、低云遮挡少',
    platform: '小红书 / 抖音 / 微信群',
    local: '常见',
    match: (c) => (c.score >= 88 ? 2 : c.score >= 78 ? 1 : 0)
  },
  {

    key: 'smallburn',
    name: '小烧 / 中烧',
    alias: '微烧 / 有霞 / 一点红',
    group: '霞',
    when: '综合分 48–77 分，颜色范围与强度一般弱于大烧档',
    platform: '小红书',
    local: '常见',
    match: (c) => (c.score >= 48 && c.score < 78 ? 1 : 0)
  },
  {

    key: 'burnthrough',
    name: '云被烧穿',
    alias: '天空烧开一个洞 / 火烧穿',
    group: '霞',
    when: '高云 20–70%、低云 ≤30%、综合分 ≥60，且太阳高度 ≥−6°；能否局部点亮看实际云形',
    platform: '抖音 / 小红书',
    local: '常见',
    match: (c) =>
      c.high >= 20 && c.high <= 70 && c.low <= 30 && c.score >= 60 && (c.sunEl ?? -9) >= -6 ? 2 : 0
  },
  {

    key: 'goldedge',
    name: '金边云',
    alias: '银边 / 勾边云',
    group: '霞',
    when: '太阳高度 1°–25°、低云 ≤50%、中云 ≤80%，且中云 ≥25% 或剖面有积云、层积云',
    platform: '小红书',
    local: '常见',
    match: (c) => {
      const el = c.sunEl ?? -9
      const blocky = c.mid >= 25 || has(c.layers, 'Cu', 20) || has(c.layers, 'Sc', 30)
      return blocky && c.low <= 50 && c.mid <= 80 && el >= 1 && el <= 25 ? 2 : 0
    }
  },
  {

    key: 'pinkdusk',
    name: '粉紫霞',
    alias: '粉色晚霞 / 紫气东来 / 粉紫渐变',
    group: '霞',
    when: '有能被照亮的高云薄层（25–80%）、AOD <0.22、综合分 ≥55、低云+中云 ≤85%',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => {
      const thinHigh = c.layers.some((l) => l.height >= 6000 && l.lit && l.cover >= 25 && l.cover <= 80)
      return thinHigh && c.aod < 0.22 && c.score >= 55 && skyOpen(c, OPEN_GLOW) ? 2 : 0
    }
  },
  {

    key: 'orange',
    name: '橘子汽水天',
    alias: '橘子海 / 橘子味晚霞 / 奶橙色',
    group: '霞',
    when: 'AOD 0.20–0.42、综合分 ≥48，光色偏暖橙',
    platform: '小红书',
    local: '常见',
    match: (c) => (c.aod >= 0.2 && c.aod <= 0.42 && c.score >= 48 ? 2 : 0)
  },
  {

    key: 'dustburn',
    name: '污烧（灰橙）',
    alias: '脏烧 / 糊烧 / 灰烧 / 末日感',
    group: '霞',
    when: 'AOD >0.42、综合分 ≥45，气溶胶偏多使颜色发灰',
    platform: '抖音',
    local: '少见',
    match: (c) => (c.aod > 0.42 && c.score >= 45 ? 1 : 0)
  },
  {

    key: 'afterglow',
    name: '回光返照',
    alias: '日落后二次爆发 / 余晖',
    group: '霞',
    when: '仅日落：太阳高度 −8°～0°、高云 ≥30%、低云 ≤45%、低云+中云 ≤85%，高云可能被余光再次照亮',
    shoot: '太阳落下后多留意一阵',
    platform: '追霞群 / 小红书',
    local: '常见',
    match: (c) => {
      const el = c.sunEl ?? 9
      return c.kind === 'sunset' && el <= 0 && el >= -8 && c.high >= 30 && c.low <= 45 && skyOpen(c, OPEN_GLOW) ? 2 : 0
    }
  },
  {

    key: 'palette',
    name: '天空调色盘',
    alias: '上帝打翻的调色盘 / 天空调色板',
    group: '平台口语',
    when: '综合分 ≥62、低云 ≤28%、通透度分 ≥60；可能呈冷暖多层渐变',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => (c.score >= 62 && c.low <= 28 && c.clarity >= 60 ? 2 : 0)
  },
  {

    key: 'symmetric',
    name: '对称霞',
    alias: '两边烧 / 全场烧 / 满烧 / 360 度烧',
    group: '霞',
    when: '高云 ≥70%、低云 ≤20%、通透度分 ≥55，大范围受光条件较齐',
    platform: '追霞群 / 小红书',
    local: '少见',
    /* 判据：高云饱满且低云几乎不挡（挡一边就不对称了），
       再加通透度兜底 —— 灰霾天也会有"整片亮"，但那是脏不是烧。 */
    match: (c) => (c.high >= 70 && c.low <= 20 && c.clarity >= 55 ? 2 : 0)
  },
  {

    key: 'noshow',
    name: '烧空（放空）',
    alias: '翻车 / 白来 / 空跑 / 天没烧',
    group: '平台口语',
    when: '综合分 ≤28、三层云量之和 ≥35%、太阳高度 ≤0°',
    platform: '追霞群',
    local: '常见',
    /* 判据：分数低 + 有过云（不是全晴）+ 太阳已沉（不是大白天）。
       全晴天不该叫"放空"—— 那是压根没报过。 */
    /* 2027-01-01 主人拍板修正：旧判据 el ≤ −1 永不成立 —— 调用方传入的是精确日出/日落
       时刻的太阳高度，224 个机位实测为 −0.97°～−0.49°（中位 −0.74°），没有一例 ≤ −1。
       放宽到 el ≤ 0：太阳中心已落到地平线以下，正是「太阳已沉」的本意。when 已同步。 */
    match: (c) => {
      const el = c.sunEl ?? 9
      const cloudy = c.high + c.mid + c.low >= 35
      return c.score <= 28 && cloudy && el <= 0 ? 1 : 0
    }
  },
  {

    key: 'sunriseglow',
    name: '朝霞（日出霞）',
    alias: '早霞 / 朝烧 / 早上那场',
    group: '霞',
    when: '仅日出：太阳高度 −8°～2°、高云 ≥30%、低云 ≤45%、低云+中云 ≤85%',
    platform: '追霞群 / 小红书',
    local: '常见',
    /* 刻意和落日词条分开：朝霞没有"回光返照"的余韵，
       而是太阳浮出地平线前那 20 分钟最艳。 */
    match: (c) => {
      const el = c.sunEl ?? 9
      return c.kind === 'sunrise' && el <= 2 && el >= -8 && c.high >= 30 && c.low <= 45 && skyOpen(c, OPEN_GLOW) ? 2 : 0
    }
  },

  /* ---------------- 光束 ---------------- */
  {

    key: 'crepuscular',
    name: '云隙光 / 丁达尔光',
    alias: '耶稣光 / 曙条 / 曙暮光条 / 天光',
    group: '光束',
    when: '云隙光机会分 ≥45（强提示 ≥70）；综合太阳低角度、云缝密度（云量 50% 附近缝隙分高）、中低云遮挡、AOD 与朝向计算',
    shoot: '朝太阳方向逆光观察',
    platform: '小红书 / B站 / 抖音',
    local: '常见',
    match: (c) => (c.crep >= 70 ? 2 : c.crep >= 45 ? 1 : 0)
  },
  {

    key: 'anticrepuscular',
    name: '反云隙光',
    alias: '对跖光 / 背后的光条',
    group: '光束',
    when: '机位朝向接近反日点（约 68° 内）、云隙光机会分 ≥28',
    shoot: '背对太阳方向看',
    platform: 'B站 / 气象爱好者',
    local: '少见',
    /* 反日点几何：机位朝向必须接近「太阳方位 +180°」。
       旧判据用 faceOff（= 偏离太阳超过约 37°），那只说明「不是顺光」，
       离背对还差 140°，于是几乎所有倒向机位都会误报。
       antiFace ≥ 0.72 ≈ 与反日点夹角 68° 以内，和「光条在反日点附近汇聚」
       的实际可见范围对得上。 */
    match: (c) => (c.antiFace >= 0.72 && c.crep >= 28 ? 1 : 0)
  },
  {

    key: 'stage',
    name: '舞台光',
    alias: '聚光灯 / 一束光打在海上',
    group: '光束',
    when: '云隙光机会分 ≥55、低云 ≤35%、太阳高度 >−1°；光斑落点取决于前方遮挡，数据判不了',
    platform: '抖音 / 小红书',
    local: '少见',
    /* 光斑要落在地面/水面上，太阳必须还在地平线以上。
       crep 在日落后仍会留分数（它本来就是给暮光设计的），不加这条会在
       天已经黑透时提示「舞台光」。-1° 是太阳上缘刚没入地平线的位置。 */
    match: (c) => (c.crep >= 55 && c.low <= 35 && (c.sunEl ?? -9) > -1 ? 2 : 0)
  },
  {

    key: 'pillar',
    name: '太阳光柱（日柱）',
    alias: '光柱 / 日柱 / 光之柱',
    group: '冰晶光学',
    when: '光柱机会分 ≥35（强提示 ≥55）；综合太阳低角度、高空冰晶温度、高/中/低云量、AOD 与降水能见度计算',
    platform: 'B站 / 气象摄影',
    local: '少见',
    /* 阈值与 pillarLabel 对齐：pillarOf 的实际上限是 60（100×0.6），
       旧判据写 ≥70 是永远达不到的「很有戏」，日柱因此从未作为预测出现过。 */
    match: (c) => (c.pillar >= 55 ? 2 : c.pillar >= 35 ? 1 : 0)
  },
  {

    key: 'knife',
    name: '刀光',
    alias: '割裂的光 / 神光',
    group: '平台口语',
    when: '云隙光机会分 ≥68、通透度分 ≥55；光条是否锐利需现场看',
    platform: '抖音',
    local: '少见',
    match: (c) => (c.crep >= 68 && c.clarity >= 55 ? 1 : 0)
  },

  /* ---------------- 冰晶光学 ---------------- */
  {

    key: 'halo',
    name: '日晕（22° 晕）',
    alias: '晕 / 太阳套圈',
    group: '冰晶光学',
    when: '剖面有卷层云或卷云、高云量 30–85%、低云+中云 ≤60%，出现在白天组（代表时刻太阳高度 10°–55°）',
    shoot: '超广角更容易看全圆环',
    platform: '小红书 / 气象爱好者',
    local: '少见',
    match: (c) => {
      const g = highGenus(c)
      return (g === '卷层云' || g === '卷云') && c.high >= 30 && c.high <= 85 && skyOpen(c, OPEN_DIRECT) ? 1 : 0
    }
  },
  {

    key: 'sundog',
    name: '幻日',
    alias: '两个太阳 / 假太阳',
    group: '冰晶光学',
    when: '卷层云或卷云、高云 ≥40%、低云+中云 ≤60%、太阳高度 5°–30%；太阳左右可能出现亮斑',
    platform: '气象爱好者 / B站',
    local: '罕见',
    match: (c) => {
      const el = c.sunEl ?? 0
      return (highGenus(c) === '卷层云' || highGenus(c) === '卷云') && c.high >= 40 && skyOpen(c, OPEN_DIRECT) && el >= 5 && el <= 30 ? 1 : 0
    }
  },
  {

    key: 'cirrusblue',
    name: '卷云织天',
    alias: '丝缕云 / 羽毛云 / 扫帚云',
    group: '云',
    when: '剖面有 ≥20% 卷云，且通透度分 ≥65',
    platform: '小红书',
    local: '常见',
    match: (c) => (has(c.layers, 'Ci', 20) && c.clarity >= 65 ? 1 : 0)
  },
  {

    key: 'diamonddust',
    name: '钻石尘',
    alias: '冰晶雾 / 冰雾',
    group: '冰晶光学',
    when: '2 米气温低于 −10℃（近地面冰晶雾潜势，未判能见度与冰晶浓度）',
    platform: 'B站 / 摄影教程',
    local: '几乎不可能',
    match: (c) => (c.t2m != null && c.t2m < -10 ? 1 : 0)
  },
  {

    key: 'iridescence',
    name: '七彩祥云（虹彩云）',
    alias: '虹彩云 / 彩虹云 / 彩云 / 七彩羽毛',
    group: '冰晶光学',
    when: '机位朝向正对太阳一侧（face ≥0.85）、太阳高度 −4°～45°、薄高积云/卷积云 15–60%、低云 ≤35%、中云 ≤70%、降水概率 ≤45%、AOD ≤0.4',
    shoot: '别直视太阳，看屏幕取景',
    platform: '小红书 / 抖音 / 微博',
    local: '罕见',
    /* 判据阈值依据科学文献（不是拍脑袋）：
       · 机制＝衍射（非彩虹的折射+反射）；微粒 1–50μm 且尺寸均匀，
         世界气象组织口径 1–10μm 最易衍射（星洲网引 NASA/WMO）
       · 云型＝薄高积云 Ac / 卷积云 Cc 为主（温州鹿城、江苏头条、澎湃一致）；
         卷云 Ci 也可但罕见（Sassen 2003, Appl. Opt. 42:486 卷云虹彩案例）
       · 太阳高度角＝主流 10–40°（温州、江苏）；广州头条「<45°」为上限；
         澎湃「黄昏时分虹彩荚状云仍辉映余霞」→ 下限放宽到 -4°（日落刚过）
       · 面朝太阳＝前向散射，视线与太阳 <30°（广州头条）；
         faceOff=false 即 face≥0.85 ≈ 夹角 32°，正好对应
       · 天气＝晴、无雨、空气通透（江苏头条「晴空万里、空气质量极佳」）；
         但广州头条指出虹彩云常是雷雨前兆（出现当下还没下雨），故 pop 只卡到 45
       · 加分＝高空薄云更绚烂（澎湃「万米之上色彩更绚丽」→ height≥4500，
         这也隐含冷云/冰晶，比直接卡云温更可靠，因 t 可能缺测） */
    match: (c) => {
      /* 必须面朝太阳 —— 衍射是前向散射，背对太阳看不到虹彩 */
      if (c.faceOff) return 0
      const el = c.sunEl
      if (el == null || el < -4 || el > 45) return 0
      /* 薄而均匀的高积云/卷积云 */
      const thin = c.layers.filter(
        (l) => (l.code === 'Ac' || l.code === 'Cc') && l.cover >= 15 && l.cover <= 60
      )
      if (!thin.length) return 0
      /* 晴、无雨、通透；低云与中云不能把太阳挡掉（生成层是 Ac/Cc，所以不把中云合计进光路闸门） */
      if (c.pop > 45) return 0
      if (c.aod > 0.4) return 0
      if (c.low > 35 || c.mid > 70) return 0
      /* 高空薄云（≈冷云/冰晶）→ 更绚烂，升「很有戏」 */
      return thin.some((l) => l.height >= 4500) ? 2 : 1
    }
  },

  /* ---------------- 云 ---------------- */
  {

    key: 'fishscale',
    name: '鱼鳞云',
    alias: '鱼鳞片云 / 瓦块云 / 羊群云',
    group: '云',
    when: '剖面有高积云或卷积云 ≥40%，且中云量 40–80%',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => {
      const ac = c.layers.some((l) => (l.code === 'Ac' || l.code === 'Cc') && l.cover >= 40)
      return ac && c.mid >= 40 && c.mid <= 80 ? 2 : 0
    }
  },
  {

    key: 'ribs',
    name: '排骨云',
    alias: '波状层积云 / 排骨天 / 地震云（误称）',
    group: '云',
    /* 文案原来写「多在强冷空气过境前出现，预示天气要大变」——这是华北/江淮的
       经验说法，低纬并不成立（海南的波状层积云多出现在信风逆温层顶）。
       而且判据里既没有风场也没有季节，撑不起「冷空气」这个结论。
       改成只讲成因，不承诺预报意义。 */
    when: '剖面有 ≥45% 层积云，且降水概率 ≥40%；波浪状外观需现场看',
    platform: '小红书 / 抖音',
    local: '少见',
    /* 只判云型与降水概率。缺 850/700 hPa 风场，判不了「是否冷空气过境」，
       所以词条里也不再声称能预示天气大变。 */
    match: (c) => (c.layers.some((l) => l.code === 'Sc' && l.cover >= 45) && c.pop >= 40 ? 1 : 0)
  },
  {

    key: 'fluctus',
    name: '迭浪云（KH 波）',
    alias: '开尔文-亥姆霍兹云 / 波浪云 / 碎浪云 / Fluctus',
    group: '云',
    when: '两层流速不同的气流交界处失稳，云顶卷成碎浪（当前数据源判不出，仅收录）',
    platform: 'B站 / 气象爱好者',
    local: '罕见',
    match: () => 0
  },
  {

    key: 'cottongloud',
    name: '棉花糖云',
    alias: '棉花云 / 卡通云',
    group: '云',
    when: '剖面有 ≥25% 积云，且 CAPE <1500 J/kg',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => (has(c.layers, 'Cu', 25) && (c.cape ?? 0) < 1500 ? 1 : 0)
  },
  {

    key: 'lenticular',
    name: '荚状云（UFO 云）',
    alias: '飞碟云 / 豆荚云',
    group: '云',
    when: '稳定气流越山抬升形成的豆荚状透镜云，多在山地附近（当前数据源判不出，仅收录）',
    platform: '小红书 / B站',
    local: '少见',
    match: () => 0
  },
  {

    key: 'pileus',
    name: '幞状云',
    alias: '云帽子 / 戴帽云',
    group: '云',
    when: '剖面有 ≥40% 积雨云，且 CAPE ≥1200 J/kg；云帽形态未直接判',
    platform: '气象爱好者',
    local: '少见',
    match: (c) => (has(c.layers, 'Cb', 40) && (c.cape ?? 0) >= 1200 ? 1 : 0)
  },
  {

    key: 'mammatus',
    name: '乳状云',
    alias: '乳房云 / 泡泡云',
    group: '云',
    when: 'CAPE ≥1500 J/kg、中云 ≥55%、降水概率 ≥50%；只反映强对流背景，未直接判乳状结构',
    platform: '抖音 / B站',
    local: '少见',
    match: (c) => ((c.cape ?? 0) >= 1500 && c.mid >= 55 && c.pop >= 50 ? 1 : 0)
  },
  {

    key: 'asperatus',
    name: '糙面云',
    alias: '波浪云 / 海啸云 / 末日云',
    group: '云',
    when: '低云 ≥60%、中云 ≥40%、降水概率 ≥40%；波浪状云底需现场确认',
    platform: '抖音 / 小红书',
    local: '少见',
    match: (c) => (c.low >= 60 && c.mid >= 40 && c.pop >= 40 ? 1 : 0)
  },
  {

    key: 'lowdeck',
    name: '低云压顶',
    alias: '天花板云 / 锅盖云 / 闷罐天',
    group: '云',
    when: '估算低云底低于 600 米，且低云量 ≥55%',
    platform: '摄影教程 / 小红书',
    local: '常见',
    /* 这条用的是 ctx 里一直空着的 cloudBaseLow。
       低云底是判断"能不能拍全景"最直接的量：600 米以下的平幕天空没有远近层次。 */
    match: (c) => {
      const cb = c.cloudBaseLow
      return cb != null && cb < 600 && c.low >= 55 ? 1 : 0
    }
  },
  {

    key: 'splitflow',
    name: '模式打架',
    alias: '各家不一致 / 预报分歧 / 五五开',
    group: '大气',
    when: '三家计分模式（ECMWF/ICON/GFS）评分的标准差 ≥12 分且综合分 ≥40；分歧 ≥18 分时分数已打折，分歧大代表预报把握低',
    platform: '追霞群',
    local: '常见',
    /* spread = 各模式分数的标准差，一直算好却没用上。
       把它翻成用户能用的判断：分数是同一个，但可信度完全不同。 */
    match: (c) => (c.spread >= 12 && c.score >= 40 ? 1 : 0)
  },

  /* ---------------- 大气 ---------------- */
  {

    key: 'venusbelt',
    name: '地影与维纳斯带',
    alias: '维纳斯带 / 金星带 / 地球的影子',
    group: '大气',
    when: '低云 ≤25%、中云 ≤50%、太阳高度 −8°～−0.5°；地影在背对太阳的地平线方向（未判机位朝向）',
    shoot: '背对太阳方向看',
    platform: 'B站 / 摄影教程',
    local: '常见',
    match: (c) => {
      /* 地影是地球本身挡住阳光投在大气里的暗带，**太阳必须已经落到地平线下**
         才会形成。旧判据上限写 +2°（太阳还在地平线上），那时候地影尚未成形、
         粉带也被直射光冲淡，物理上讲不通。改到 -0.5° 以下，-8° 以下天光就压过它了。
         云遮挡：低云挡住地平线、中云盖住反日点方向都看不到，故加低云/中云上限。 */
      const el = c.sunEl ?? 9
      return c.low <= 25 && c.mid <= 50 && el >= -8 && el <= -0.5 ? 1 : 0
    }
  },
  {

    key: 'rainbow',
    name: '彩虹',
    alias: '虹 / 主虹',
    group: '大气',
    when: '彩虹机会分 ≥35（窗口 ≥60）；机会分按白天最接近太阳高度 25° 的时次、3°–42° 窗口、附近降水与中低云遮挡（低云+中云 50% 起折减、≥95% 视为全挡）评估',
    shoot: '背对太阳方向找',
    platform: '小红书 / 抖音',
    local: '少见',
    match: (c) => (c.rainbow >= 60 ? 2 : c.rainbow >= 35 ? 1 : 0)
  },
  {

    key: 'cloudsea',
    name: '云海 / 平流雾',
    alias: '云瀑 / 雾海',
    group: '大气',
    when: '仅日出场景：ECMWF 露点差 ≤1.2°C、低云 ≥45%、中云 ≤25%（只判近地湿层与低云条件，分不出云海与平地雾）',
    platform: '小红书 / 抖音',
    local: '少见',
    /* 2027-01-01 收紧并复核：原判据 m.low≥45 & 三模式平均 m.rh2m≥88 在 29 机场 4,598 个无 FG
       对照小时上触发 393 次（8.55%），却因 match 返回 2 排在 Top 5 前排挤占火烧云词条。
       改用 ECMWF 露点差（按 0.1°C 精度取值）≤1.2°C + 低云 ≥45% + 中云 ≤25% 后，
       直接调用本文件生产 match() 在同批 4,654 桶（56 个 METAR FG + 4,598 无 FG）实测：
       FG 小时满足 38/56（67.9%，高于旧判据 32/56=57.1%），无 FG 对照触发 118/4,598（2.57%），
       复算命令：node tools/backtest-fog.mjs。name/local 稀有度与排序规则未动。 */
    match: (c) => {
      if (c.kind !== 'sunrise') return 0
      const d = ecmwfDewSpread(c)
      return d != null && d <= 1.2 && c.low >= 45 && c.mid <= 25 ? 2 : 0
    }
  },
  {

    key: 'goldenhour',
    name: '黄金时刻',
    alias: '金光时刻 / 摄影黄金时段',
    group: '大气',
    when: '太阳高度 −1°～8°、低云+中云 ≤85%，光线偏暖、光比较柔和',
    platform: '全平台通用',
    local: '每天',
    match: (c) => {
      const el = c.sunEl ?? -9
      return el >= -1 && el <= 8 && skyOpen(c, OPEN_GLOW) ? 1 : 0
    }
  },
  {

    key: 'bluehour',
    name: '蓝调时刻',
    alias: '蓝调 / 蓝色时刻 / 冷调天',
    group: '大气',
    when: '太阳高度 −8°～−4°（民用暮光阶段）、低云+中云 ≤85%，天空呈深蓝色',
    platform: '全平台通用',
    local: '每天',
    match: (c) => {
      const el = c.sunEl ?? 9
      /* 下限收到 -8°（民用暮光结束）而不是 -12°：-12° 已是航海暮光末尾，
         天基本黑了，只剩最后一点深蓝，和「日落后 15–35 分钟」的文案也不符。
         -4°～-8° 正好对应日落后约 15–35 分钟。
         云遮挡：低云+中云盖满时天空是灰的，看不到深蓝，加天空通透闸门。 */
      return el <= -4 && el >= -8 && skyOpen(c, OPEN_GLOW) ? 1 : 0
    }
  },
  {

    key: 'greenslash',
    name: '绿闪',
    alias: '绿光 / 翡翠闪光',
    group: '大气',
    when: '低云 ≤8%、中云 ≤30%、高云 ≤50%、能见度 ≥25 km、太阳高度 ±1° 内；对大气折射要求苛刻，极难预测',
    platform: 'B站 / 天文爱好者',
    local: '几乎不可能',
    match: (c) => (c.low <= 8 && c.mid <= 30 && c.high <= 50 && (c.vis ?? 0) >= 25 && Math.abs(c.sunEl ?? 9) <= 1 ? 1 : 0)
  },
  {

    key: 'skyspejo',
    name: '天空之镜',
    alias: '倒影 / 镜面沙滩',
    group: '平台口语',
    when: '综合分 ≥55、低云 ≤25%（未判水面、潮位与风速；镜面效果需现场有平静水面）',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => (c.score >= 55 && c.low <= 25 ? 1 : 0)
  },
  {

    key: 'reflect',
    name: '火烧云倒影',
    alias: '海面烧起来了 / 倒影火烧',
    group: '霞',
    when: '综合分 ≥60、低云 ≤30%；倒影还需要前方有水面，本站未判水面',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => (c.score >= 60 && c.low <= 30 ? 2 : 0)
  },
  {

    key: 'rosegold',
    name: '玫瑰金时刻',
    alias: '香槟金 / 玫瑰色天光',
    group: '霞',
    when: '太阳高度 −2°～8°、AOD 0.10–0.28、高云 ≥25%、低云+中云 ≤85%',
    platform: '小红书',
    local: '常见',
    match: (c) => {
      const el = c.sunEl ?? -9
      return el >= -2 && el <= 8 && c.aod >= 0.1 && c.aod <= 0.28 && c.high >= 25 && skyOpen(c, OPEN_GLOW) ? 2 : 0
    }
  },
  {

    key: 'glitter',
    name: '金色光路',
    alias: '太阳的倒影 / 金光大道 / 波光',
    group: '霞',
    when: '太阳高度 −1°～6°、低云 ≤25%、中云 ≤50%；金色反光带还需要前方有水面',
    platform: '小红书 / 抖音',
    local: '常见',
    match: (c) => {
      const el = c.sunEl ?? 9
      return el >= -1 && el <= 6 && c.low <= 25 && c.mid <= 50 ? 1 : 0
    }
  },
  {

    key: 'sunbeam',
    name: '太阳光束',
    alias: '光芒 / 光剑 / 直射光',
    group: '光束',
    when: '云隙光机会分 ≥40',
    platform: '抖音 / 小红书',
    local: '常见',
    match: (c) => (c.crep >= 40 ? 1 : 0)
  },
  {

    key: 'glory',
    name: '宝光（佛光）',
    alias: '佛光 / 光环 / 峨眉宝光',
    /* 宝光是**水滴**的背向散射 + 衍射（和彩虹同族），不是冰晶折射。
       旧版归到「冰晶光学」是分类错误，会让用户以为它跟晕是同一种成因。 */
    group: '大气',
    when: '背对太阳且前方近处有云雾时出现（当前数据源判不出云雾位置，仅收录）',
    platform: 'B站 / 摄影教程',
    local: '几乎不可能',
    match: () => 0
  },
  {

    key: 'moonhalo',
    /* 原先这条叫「月晕 / 幻月」、别名里还挂着「月华」，把三种成因不同的现象
       塞进了一条：22° 月晕和幻月是**冰晶折射**，月华是**水滴衍射**（半径只有几度）。
       拆开之后这条只管冰晶族的两个，月华另立一条。 */
    name: '月晕 / 幻月',
    alias: '月亮套圈 / 幻月 / 22° 月晕',
    group: '冰晶光学',
    when: '夜间组时段有卷层云或卷云、高云 ≥30%、低云+中云 ≤60%、降水概率 ≤20%（未判月亮位置与月相）',
    platform: 'B站 / 天文爱好者',
    local: '少见',
    /* 22° 月晕与日晕同源（卷层云冰晶折射），判据也照日晕那一套。
       ⚠️ 没有月相数据，「月亮在不在天上」判不了 —— 只判云与降水。 */
    match: (c) => {
      const g = highGenus(c)
      return (g === '卷层云' || g === '卷云') && c.high >= 30 && c.pop <= 20 && skyOpen(c, OPEN_DIRECT) ? 1 : 0
    }
  },
  {

    key: 'mooncorona',
    name: '月华',
    alias: '华 / 月冠 / 月亮彩环',
    /* 与宝光、虹彩云同族：都是**水滴（或小冰晶）衍射**，不是冰晶折射。
       所以归「大气」，不归「冰晶光学」。 */
    group: '大气',
    when: '薄高积云/卷积云 20–70% 或中云 30–70%、中云总量 ≤70%、低云 ≤35%、高云 ≤50%，且降水概率 ≤25%（未判月亮位置与月相）',
    platform: 'B站 / 天文爱好者',
    local: '少见',
    /* 华看的是「薄中云」而不是「卷层云」：半径只有几度，云滴要小而均匀。
       layers 里没有 Ac/Cc 时退回中云量判断（与 highGenus 的退路同一思路）。
       ⚠️ 同样缺月相数据，判不了月亮在不在；中/高/低云盖满都会把月亮或薄云层挡住，故三层都设上限。 */
    match: (c) => {
      if (c.low > 35 || c.mid > 70 || c.high > 50) return 0
      const thin = c.layers.some((l) => (l.code === 'Ac' || l.code === 'Cc') && l.cover >= 20 && l.cover <= 70)
      if (thin) return c.pop <= 25 ? 1 : 0
      return c.mid >= 30 && c.mid <= 70 && c.pop <= 25 ? 1 : 0
    }
  },
  {

    key: 'circumzenithal',
    name: '环天顶弧',
    alias: '倒挂彩虹 / 天空的微笑',
    group: '冰晶光学',
    when: '太阳高度 15°–32°、低云+中云 ≤60%、高云 ≥30%，且高空有卷层云或卷云',
    platform: '气象爱好者 / B站',
    local: '少见',
    match: (c) => {
      const el = c.sunEl ?? 0
      return el >= 15 && el <= 32 && c.high >= 30 && skyOpen(c, OPEN_DIRECT) && (highGenus(c) === '卷层云' || highGenus(c) === '卷云') ? 1 : 0
    }
  },
  {

    key: 'halo46',
    name: '46° 晕（大晕）',
    alias: '大晕 / 外圈晕 / 双晕',
    group: '冰晶光学',
    when: '高空有卷层云或卷云、高云量 50–80%、低云+中云 ≤60%；冰晶薄而规整时更易出现',
    platform: '气象爱好者',
    local: '罕见',
    /* 46° 晕比 22° 晕苛刻得多：冰晶必须是规整的六棱柱且取向纯净，
       所以条件叠得更紧（云更薄、云量更窄）。
       ⚠️ 旧版还有一条 `el >= 20`，没有物理依据：46° 晕的角半径是固定的，
       太阳高度只决定「能看到哪一段弧」，不决定它能不能出现。
       去掉之后，低太阳角时也能正确提示（那时看到的是上方弧段）。 */
    match: (c) => {
      const g = highGenus(c)
      return (g === '卷层云' || g === '卷云') && c.high >= 50 && c.high <= 80 && skyOpen(c, OPEN_DIRECT) ? 1 : 0
    }
  },
  {

    key: 'parhelic',
    name: '幻日环',
    alias: '白光横带 / 水平光带',
    group: '冰晶光学',
    when: '太阳高度 −2°～20°、高云 ≥35%、低云+中云 ≤60%，且高空有卷层云或卷云',
    platform: '气象爱好者 / 摄影教程',
    local: '少见',
    match: (c) => {
      const el = c.sunEl ?? 99
      return (highGenus(c) === '卷层云' || highGenus(c) === '卷云') && c.high >= 35 && skyOpen(c, OPEN_DIRECT) && el >= -2 && el <= 20 ? 1 : 0
    }
  },
  {

    key: 'circumhorizon',
    name: '环地平弧',
    alias: '火焰彩虹 / 火彩虹 / 彩虹云',
    group: '冰晶光学',
    when: '太阳高度 ≥58°、低云+中云 ≤60%、高云 ≥30%（卷云）',
    platform: '小红书 / 气象爱好者',
    local: '几乎不可能',
    /* 海南纬度 18–20°，太阳高度最高约 86.6°，理论上够；
       但需要 58° 以上 + 特定的片状冰晶，实操中极罕见，所以给"有机会"不打满分。 */
    /* 2027-01-01 主人拍板修正：本卡 SCOPES 归 day，曾在 ctxFor(10, 55, 30) 的单一
       dayCtx（太阳高度 10°–55°）里评估，与 el ≥ 58 无交集、永不触发。
       现在 api.ts 的「其它时段」对白天传**两个**代表上下文：近 30° 的晕族时段 +
       当天太阳最高（el ≥ 10° 中取最高，限同一日期）的时段，本卡在后者命中。
       海口实测全年太阳最高时 el ≥ 58° 的日期为 2 月中下旬–10 月下旬（2027 年 2-18 至 10-23）。 */
    match: (c) => {
      const el = c.sunEl ?? 0
      return el >= 58 && skyOpen(c, OPEN_DIRECT) && highGenus(c) === '卷云' && c.high >= 30 ? 1 : 0
    }
  },
  {

    key: 'cirrostratus',
    name: '卷层云帷幕',
    alias: '薄幕云 / 纱状云',
    group: '云',
    when: '剖面有 ≥40% 卷层云',
    platform: 'B站 / 气象爱好者',
    local: '少见',
    match: (c) => (has(c.layers, 'Cs', 40) ? 1 : 0)
  },
  {

    key: 'altostratus',
    name: '高层云',
    alias: '透光高层云 / 灰幕',
    group: '云',
    when: '剖面有 ≥40% 高层云，常呈均匀灰白层',
    platform: '摄影教程',
    local: '常见',
    match: (c) => (has(c.layers, 'As', 40) ? 1 : 0)
  },
  {

    key: 'nimbostratus',
    name: '雨层云',
    alias: '雨幕云 / 阴雨天的厚云',
    group: '云',
    when: '剖面判出 ≥50% 雨层云，或低云 ≥70%、湿度 ≥90% 且降水概率 ≥60%',
    platform: '摄影教程',
    local: '常见',
    /* 雨层云是中低云：云底 0.5–2 km、云顶可到 6 km，只判 700 hPa 一层（≈3 km）
       会漏掉「云底已经压到地面附近」的典型雨层云，也会把单纯的高层云误判成它。
       改成「中云层判到 Ns」或「低云几乎铺满 + 近饱和 + 正在降水」两条取一。 */
    match: (c) => (has(c.layers, 'Ns', 50) || (c.low >= 70 && (c.rh ?? 0) >= 90 && c.pop >= 60) ? 1 : 0)
  },
  {

    /* key 原本写作 `velum`，但 velum 是「幞状云」（积云顶上那层薄纱），
       和这条讲的东西不是一回事；雨幡的规范名是 virga。
       改 key 前查过全仓：只有本文件引用，无外部链接依赖。 */
    key: 'virga',
    name: '雨幡',
    alias: '幡状云 / 云下雨帘 / 雨丝',
    group: '云',
    when: '中云 ≥40%、降水概率 30–60%（雨幡形态的粗略代理，未直接判蒸发）',
    platform: '气象爱好者',
    local: '少见',
    match: (c) => (c.mid >= 40 && c.pop >= 30 && c.pop <= 60 ? 1 : 0)
  },
  {

    key: 'rollcloud',
    name: '滚轴云',
    alias: '管状云 / 卷轴云',
    group: '云',
    when: '低云 ≥50%、降水概率 ≥60%、CAPE ≥1000 J/kg（对流代理，未判风切变与阵风锋）',
    platform: '抖音 / B站',
    local: '少见',
    /* 滚轴云是锋面/雷暴出流的产物，单看「低云多 + 降水概率高」等于每个
       阴雨天都报一次。缺 10 m 阵风与风切变数据，用 CAPE 当对流环境的代理：
       没有不稳定能量就不可能滚起来。宁可漏报（红线：宁漏不误）。
       真要做准，需要阵风锋的 METAR 风向突变或雷达细线回波，目前数据里没有。 */
    match: (c) => (c.low >= 50 && c.pop >= 60 && (c.cape ?? 0) >= 1000 ? 1 : 0)
  },
  {

    key: 'noctilucent',
    name: '夜光云',
    alias: '极区中间层云 / 发光的云',
    group: '云',
    when: '高纬夏季日落后 1–2 小时的中间层冰晶云（数据源不含中间层观测，仅收录不自动预报）',
    platform: '天文爱好者',
    local: '几乎不可能',
    match: () => 0
  },
  {

    key: 'aurora',
    name: '极光',
    alias: '北极光 / 欧若拉',
    group: '大气',
    when: '强地磁暴期间的高纬夜间现象（数据源无地磁指数，仅收录不自动预报）',
    platform: 'B站 / 天文爱好者',
    local: '几乎不可能',
    match: () => 0
  },
  {

    key: 'milkyway',
    name: '银河',
    alias: '银心 / 星空',
    group: '大气',
    when: '低云 ≤25%、中高云合计 ≤40%、降水概率 ≤20%、能见度 ≥15 km；未判月光与光害',
    platform: '小红书 / B站',
    local: '少见',
    /* 银河要的是「云少 + 不降水 + 通透」。⚠️ 同样没有月相与光害数据，
       「无月夜」判不了，只判云与降水；文案里的「无月夜」是观测要求，不是预测结论。 */
    match: (c) => {
      const cloud = (c.high ?? 0) + (c.mid ?? 0)
      return (c.low ?? 99) <= 25 && cloud <= 40 && c.pop <= 20 && (c.vis ?? 0) >= 15 ? 1 : 0
    }
  },
  {

    key: 'startrail',
    name: '星轨',
    alias: '星轨长曝 / 星空之眼',
    group: '大气',
    when: '低云 ≤20%、中高云合计 ≤30%、降水概率 ≤15%（比银河更怕薄云；未判月光与光害）',
    platform: 'B站 / 摄影教程',
    local: '少见',
    /* 星轨比银河更怕薄云（长曝会把薄云拉成灰幕），阈值更严一档 */
    match: (c) => ((c.low ?? 99) <= 20 && ((c.high ?? 0) + (c.mid ?? 0)) <= 30 && c.pop <= 15 ? 1 : 0)
  },
  {

    key: 'doublerainbow',
    name: '双彩虹',
    alias: '霓 / 副虹',
    group: '大气',
    when: '彩虹机会分 ≥70（与彩虹同一白天评估时次；副虹比主虹淡；中低云遮挡已在机会分里折算）',
    platform: '小红书',
    local: '少见',
    match: (c) => (c.rainbow >= 70 ? 1 : 0)
  },
  {

    key: 'moonbow',
    name: '月虹',
    alias: '夜间彩虹 / 月光虹',
    group: '大气',
    when: '满月夜有阵雨（当前数据源无月相数据，仅收录不自动预报）',
    platform: 'B站 / 天文爱好者',
    local: '几乎不可能',
    match: () => 0
  },
  {

    key: 'fogbow',
    name: '雾虹',
    alias: '白色彩虹 / 雾中环',
    group: '大气',
    when: 'ECMWF 露点差 ≤0.4°C、低云 ≥45%、中云 ≤20%（只判浓雾微滴环境；阳光露出与背光角度未判）',
    platform: '摄影教程',
    local: '少见',
    /* 2027-01-01 修复死词条：旧判据吃 m.vis ≤2 km，而 m.vis 实际只有 GFS 提供，
       GFS 25 km 粗网格在浓雾时仍报 7–24 km（2026-12-31 海口 200 m 浓雾 GFS 报 24.1 km），
       与三模式平均 RH≥95 叠加后回测命中 0/56 次（死分支）。
       新判据（ECMWF 露点差 ≤0.4°C + 低云 ≥45% + 中云 ≤20%，v=1）经 node tools/backtest-fog.mjs 实测：
       FG 召回 28/56（50.0%），无 FG 触发 41/4,598（FPR 0.89%），不再用 GFS vis，不刷假标签。 */
    match: (c) => {
      const d = ecmwfDewSpread(c)
      return d != null && d <= 0.4 && c.low >= 45 && c.mid <= 20 ? 1 : 0
    }
  },
  {

    key: 'marble',
    name: '山帽云',
    alias: '帽状云 / 山顶云盖',
    group: '云',
    when: '稳定气流被山体抬升、在山顶附近形成的帽状云（数据源判不出地形云位置，仅收录）',
    platform: '小红书 / B站',
    local: '少见',
    match: () => 0
  },
  {

    key: 'mushroom',
    name: '蘑菇云',
    alias: '积雨云顶 / 蘑菇头',
    group: '云',
    when: 'CAPE ≥2000 J/kg 且降水概率 ≥60%（强对流环境，未直接判伞状云顶）',
    platform: '抖音',
    local: '少见',
    match: (c) => ((c.cape ?? 0) >= 2000 && c.pop >= 60 ? 1 : 0)
  },
  {

    key: 'firenice',
    name: '火烧冰',
    alias: '冰晶被点亮 / 高空冰云晚霞',
    group: '云',
    when: '综合分 ≥62，且 6 km 以上高度存在温度 ≤−20℃ 的云层（冰晶云被照亮）',
    platform: '追霞群',
    /* 「本地常见」这个评级不成立：低纬 6000 m 以上常年 -20℃ 上下，
       真正的冰晶云（要够冷 + 够厚）一年里没几天。降为「少见」。 */
    local: '少见',
    match: (c) => {
      /* ⚠️ 旧判据写 t ≤ -25℃。6000 m 标准大气约 -24℃，低纬实际常在 -20℃ 左右，
         这一条等于把整个低纬挡在门外；冰晶在 -15℃ 以下就已占优，
         取 -20℃ 作为「以冰晶为主」的保守门槛。
         另外剖面里 300/200 hPa 云量常年为 0，高云层被判成无云，
         所以补一条用 c.high（高云量）的退路。 */
      const ice = c.layers.some((l) => l.height >= 6000 && l.t != null && l.t <= -20 && l.cover >= 30)
      if (ice) return c.score >= 62 ? 2 : 0
      const cold = c.layers.some((l) => l.height >= 6000 && l.t != null && l.t <= -20)
      return (c.high ?? 0) >= 35 && cold && c.score >= 62 ? 2 : 0
    }
  },
  {

    key: 'crystal',
    name: '水晶天',
    alias: '玻璃天 / 通透天 / 蓝得发黑',
    group: '大气',
    when: '通透度分 ≥70（≥85 时为本站「水晶天」档，通常对应 AOD 低于 0.1）',
    platform: '追霞圈 / SunsetBot 用户',
    local: '少见',
    match: (c) => (c.clarity >= 85 ? 2 : c.clarity >= 70 ? 1 : 0)
  },
  {

    key: 'cloudshadow',
    name: '云影',
    alias: '云的影子 / 光柱影子',
    group: '大气',
    when: '云隙光机会分 ≥35、低云 ≤35%、太阳高度 >−1°（投影能否看清还取决于地面环境）',
    platform: '摄影教程',
    local: '常见',
    /* 云影的方向由太阳定，太阳落到地平线以下就没有「影」了 */
    match: (c) => (c.crep >= 35 && c.low <= 35 && (c.sunEl ?? -9) > -1 ? 1 : 0)
  },
  {

    key: 'skylight',
    name: '天光',
    alias: '天开眼 / 一束天光',
    group: '光束',
    when: '云隙光机会分 ≥45、低云 ≥35%、太阳高度 >−1°（云层是否裂开属动态形态，未直接判）',
    platform: '抖音 / 小红书',
    local: '少见',
    /* 云缝里下来的直射光，同样要求太阳在地平线以上。
       2027-01-01：云隙光公式补了「下层云遮挡」（高/中层的缝要被下层透光率折算）后，
       低云 ≥35% 时机会分最高只有 51（网格实测），旧的 ≥60 会变成永不可达；
       下调到 45（与 crepuscular 的「有机会」档一致），并同步改 when。 */
    match: (c) => (c.crep >= 45 && c.low >= 35 && (c.sunEl ?? -9) > -1 ? 1 : 0)
  },
  {

    key: 'lightdust',
    name: '晨雾 / 薄霭',
    alias: '地雾 / 平流轻雾 / 光雾',
    group: '大气',
    when: 'ECMWF 露点差 ≤1.0°C、低云 15–45%、中云 ≤25%、降水概率 ≤25%（只判薄雾环境，与云海词条错开低云区间）',
    platform: '摄影教程 / 小红书',
    local: '常见',
    /* 2027-01-01 修复死词条并防刷屏：
       ① 弃用 GFS m.vis ≤5（GFS 能见度在浓雾时常报 20 km 以上，导致旧判据 0/56 次命中）；
       ② 否决「RH≥92 & 云底≤250 m」这类宽草稿（实测 FPR 7.2%、多刷 331 个假标签）；
       ③ 采用 ECMWF 露点差 ≤1.0°C + 低云 15–45%（与 cloudsea 的 ≥45% 完全不重叠）+ 中云 ≤25% + pop ≤25%。
          node tools/backtest-fog.mjs 实测（样本未存 pop，传 pop=0 得上限）：FG 召回 8/56（14.3%），
          无 FG 触发上限 50/4,598（FPR 上限 1.09%，线上 pop≤25% 只会再压低）。
          match 仍返回 1 且 local 保持「常见」，排序低于霞词条与少见词条，只填空位不挤主菜。 */
    match: (c) => {
      const d = ecmwfDewSpread(c)
      return d != null && d <= 1.0 && c.mid <= 25 && c.low >= 15 && c.low < 45 && c.pop <= 25 ? 1 : 0
    }
  },
  {

    key: 'silhouette',
    name: '逆光剪影',
    alias: '黑片 / 剪影 / 对着太阳拍',
    group: '平台口语',
    when: '太阳高度 −2°～12°、中高云合计 ≥20%、通透度分 ≥50',
    platform: '小红书 / 抖音',
    local: '每天',
    /* 判据：太阳低（光比大）+ 有云当背景（纯亮蓝天的剪影没有层次）+ 通透度不差。
       刻意只给 1 级：剪影几乎每天都能拍，是"顺手可拍"而不是"专门去等"，
       给 2 级会把真正需要等的火烧云挤下去。 */
    match: (c) => {
      const el = c.sunEl ?? 99
      return el >= -2 && el <= 12 && c.high + c.mid >= 20 && c.clarity >= 50 ? 1 : 0
    }
  }
]

export const PHENO_GROUPS: PhenoGroup[] = ['霞', '光束', '冰晶光学', '云', '大气', '平台口语']

/* ---------------- 时段域归属（2026-11-28） ----------------
   匹配器原来只在「日出/日落那一刻」评估全部词条，于是：
     · 白天冰晶（环地平弧要太阳 58°）与夜间天象（银河）结构上永远判不出来；
     · 判据不含太阳高度的云形态（鱼鳞云、低云压顶）照样命中，
       又因为只取前 5 条，把只有此刻才成立的低角度词条挤掉。
   这里给每条词条标一个时段域，匹配器据此分组 —— 词条一条没删、判据一行没改。

   标注依据分三类：
     ① 判据里已经含 sunEl 的（彩虹 / 日柱 / 幻日 / 环天顶弧 / 七彩祥云 …）→ 不标，按 any，
        它自己就管得住太阳高度，标了反而会在边界上误分组；
     ② 判据只有云量 / 评分 / crep，但文案明确是低太阳角的（火烧云 / 云隙光 / 蓝调）→ lowSun；
     ③ 只在对侧或其它时段成立的（朝霞写死 sunrise、银河只在夜里）→ dawn / night。
   未列出的 key 一律按 any 处理。 */
const SCOPES: Record<string, TimeScope> = {
  /* 仅日出侧 3 条：match 里本身写死 kind === 'sunrise'，日落预报里本就命中不了 */
  sunriseglow: 'dawn', cloudsea: 'dawn', lightdust: 'dawn',

  /* 需要太阳高度更高 5 条：日落时刻 el≈0，结构上判不出来 */
  circumzenithal: 'day', halo46: 'day', circumhorizon: 'day', sundog: 'day', halo: 'day',

  /* 夜间 7 条：日落时刻评估等于空转 */
  milkyway: 'night', startrail: 'night', moonbow: 'night',
  moonhalo: 'night', mooncorona: 'night', noctilucent: 'night', aurora: 'night',

  /* 暮曙光窗口 28 条：判据不含 sunEl，但语义只在低太阳角成立。
     雾虹（fogbow）主要出现在清晨浓雾、太阳低角度背光时，日落低角度同样成立，故归 lowSun
     （原先未登记时 scope 落回 any，词条卡「出现时间」会错写成「全天」）。 */
  fogbow: 'lowSun',
  burn: 'lowSun', smallburn: 'lowSun', burnthrough: 'lowSun', pinkdusk: 'lowSun',
  orange: 'lowSun', dustburn: 'lowSun', afterglow: 'lowSun', symmetric: 'lowSun',
  palette: 'lowSun', noshow: 'lowSun', crepuscular: 'lowSun', anticrepuscular: 'lowSun',
  stage: 'lowSun', knife: 'lowSun', venusbelt: 'lowSun', goldenhour: 'lowSun',
  bluehour: 'lowSun', greenslash: 'lowSun', skyspejo: 'lowSun', reflect: 'lowSun',
  rosegold: 'lowSun', glitter: 'lowSun', sunbeam: 'lowSun', firenice: 'lowSun',
  cloudshadow: 'lowSun', skylight: 'lowSun', silhouette: 'lowSun'
}

/** 词条所属时段域，没标注的按 any（= 改造前的老行为） */
export function scopeOf(p: Phenomenon): TimeScope {
  return p.scope ?? SCOPES[p.key] ?? 'any'
}

/* 出现时间（人话）。和 SCOPES 分工：
     SCOPES 决定这条词归到哪一组（此刻 / 白天 / 今晚），
     HOURS  告诉用户一天里具体几点去看。
   白天词条的钟点按海口（北纬约 20°）太阳高度—时角关系给的经验值；
   冬季太阳高度偏低的情况，由词条自身的 el 判据拦住，这里不写死季节。
   没列出的按 scope 给粗标签（日落前后 / 白天 / 夜间），所以一条都不会缺。 */
const HOURS: Record<string, string> = {
  /* 仅日出侧 3 条 */
  sunriseglow: '日出前 30–50 分钟',
  cloudsea: '日出前 20 分钟–日出后 1 小时',
  lightdust: '日出前后 1 小时',

  /* 白天高太阳 5 条：这是原来在日落页永远看不到的那批。
     ⚠️ 写法刻意是「太阳高度 X° 时（海口约 …）」而不是直接写钟点：
     判据用的是太阳高度，钟点随纬度与季节变。漠河夏季 5°–30° 出现在早晚、
     冬季几乎不出现；三亚全年都在正午前后。写死「9–11 时」等于把海南口径
     当成全国口径发出去。 */
  circumhorizon: '太阳高于 58° 时（海口约 2 月中下旬–10 月下旬正午前后）',
  halo46: '白天太阳高度 10°–55° 时',
  circumzenithal: '太阳高度 15°–32° 时（海口约 9–11、14–16 时）',
  sundog: '太阳高度 5°–30° 时（海口约 9–11、14–16 时）',
  halo: '太阳高度 10° 以上时（海口约 9–16 时）',

  /* 夜间 7 条 */
  milkyway: '20 时后–次日 2 时（无月夜）',
  startrail: '21 时后整夜',
  moonbow: '满月夜的阵雨后',
  moonhalo: '夜间有薄卷层云时',
  mooncorona: '夜间有薄高积云时',
  noctilucent: '日落后 1–2 小时（本地基本不可见）',
  aurora: '强地磁暴的夜间（本地不可见）',

  /* 暮光里窗口很窄、值得单独标钟点的几条 */
  burn: '日落前 20 分钟–日落后 5 分钟',
  afterglow: '太阳高度 −8°～0° 时',
  firenice: '日落前 10 分钟–日落后 10 分钟',
  greenslash: '太阳盘贴近地平线的一瞬',
  bluehour: '太阳高度 −8°～−4° 时',
  rainbow: '白天时段（按白天太阳高度时次评估）',
  doublerainbow: '白天时段（同彩虹评估时次）',
  goldenhour: '太阳高度约 −1°～8° 时',
  venusbelt: '太阳高度 −8°～−0.5° 时',
  noshow: '太阳落到地平线以下后（太阳高度 ≤0°）'
}

/** 按当前时段分流：少数在日出/日落窗口都适用的词条，钟点写法在 dawn 下单独给日出侧 */
const HOURS_DAWN: Record<string, string> = {
  burn: '日出前 30 分钟–日出后 10 分钟（经验窗口，随纬度与季节浮动）',
  firenice: '日出前 10 分钟–日出后 10 分钟（经验窗口）',
  rainbow: '白天时段（按白天太阳高度时次评估）',
  doublerainbow: '白天时段（同彩虹评估时次）'
}

/** 该词条的出现时间；now 传当前场景时段（dawn / lowSun），不传时保持旧行为 */
export function hoursOf(p: Phenomenon, now?: TimeScope): string {
  const ctx = now === 'dawn' ? HOURS_DAWN[p.key] : undefined
  if (ctx) return ctx
  const h = p.hours ?? HOURS[p.key]
  if (h) return h
  const s = scopeOf(p)
  if (s === 'lowSun') return now === 'dawn' ? '日出前后' : '日落前后'
  if (s === 'dawn') return '日出前后'
  if (s === 'day') return '白天'
  if (s === 'night') return '夜间'
  return now === 'dawn' ? '日出前后' : '全天'
}

/** 该词条在此刻成立吗。lowSun 与 dawn 同属「太阳很低」，互相兼容 —— 
    日出场景下火烧云、云隙光照样能拍，不能因为标了 lowSun 就不显示。 */
function scopeOk(s: TimeScope, now: TimeScope): boolean {
  if (s === 'any') return true
  if (s === 'lowSun') return now === 'lowSun' || now === 'dawn'
  return s === now
}

/** 稀缺度：越难得的词条越该排在前面。
    「每天」都能拍的东西（剪影、玫瑰金）不该挤掉「少见 / 罕见」的（对称霞、46° 晕）——
    否则用户看到的永远是那几条平平无奇的，词库扩充了也白扩。 */
const RARITY: Record<string, number> = {
  '几乎不可能': 5, '罕见': 4, '少见': 3, '常见': 2, '每天': 1
}

/** 缺省评级：词条没写 local 时按「常见」算（不改动任何一条已有的评级） */
export function rarityOf(p: Phenomenon): PhenoRarity {
  return p.local ?? '常见'
}

/** 排序：**当前时段优先** > 很有戏 > 霞优先 > 越少见 > 词库顺序。
    第一级是 2026-11-28 新增的时段域，解决「白天/夜间词条挤掉此刻词条」。 */
function rank(c: PhenoContext, now: TimeScope) {
  return PHENOMENA
    .map((p, i) => ({ p, v: p.match(c), i, r: RARITY[p.local ?? '常见'] ?? 2, s: scopeOf(p) }))
    .filter((x) => x.v > 0)
    /* 每一级都必须给出完整的序 ——
       写成 `a.p.group === '霞' ? -1 : 1` 这种两值比较器没有传递性：
       两个非霞词条互相比较时，a 比 b 和 b 比 a 都返回 1，
       结果取决于引擎实现、可能把该显示的词条随机挤掉。
       所以这里每一级都用「相减」表达，最后一定有 a.i - b.i 兜底。 */
    .sort((a, b) =>
      (scopeOk(a.s, now) ? 0 : 1) - (scopeOk(b.s, now) ? 0 : 1) || /* 0. 当前时段优先 */
      b.v - a.v ||                       /* 1. 很有戏 > 有机会 */
      (a.p.group === '霞' ? 0 : 1) - (b.p.group === '霞' ? 0 : 1) || /* 2. 霞优先 */
      b.r - a.r ||                       /* 3. 越少见越靠前 */
      a.i - b.i                          /* 4. 稳定兜底 */
    )
}

function toTip(p: Phenomenon, s: TimeScope, now: TimeScope): Phototip {
  return {
    key: p.key,
    name: p.name,
    alias: p.alias,
    rarity: rarityOf(p),
    why: p.when,
    shoot: p.shoot ?? '',
    scope: s,
    window: hoursOf(p, now)
  }
}

/** 这个时刻最值得拍的天象（只含当前时段成立的，取前 5 条）
    now 由调用方按场景给：日出 → 'dawn'，日落 → 'lowSun'。 */
export function matchPhenomena(c: PhenoContext, now: TimeScope = 'lowSun'): Phototip[] {
  return rank(c, now)
    .filter((x) => scopeOk(x.s, now))
    .slice(0, 5)
    .map((x) => toTip(x.p, x.s, now))
}

/** 指定时段（day / night）当天有机会的天象，给「其它时段」那一行用。
    ⚠️ 调用方必须传入**该时段代表时刻**的上下文：白天冰晶词条要求太阳高度
       15–32°，拿日落时刻（el≈0）去判会全数落空；夜间词条同理。
    day 可传多个上下文（2027-01-01 起 api.ts 传近 30° 的晕族时段 + 当天太阳最高的时段，
    后者是环地平弧 el ≥ 58° 唯一可能满足的时次）；同一词条取各上下文中较强的命中再排序。

    2026-11-28 之前这里只过一次粗门（高云≥25 / 低云≥35）、不跑判据，
    于是天气再变也永远输出同样两条（白天「环天顶弧 + 日晕」、夜间「银河 + 月晕」），
    幻日、46° 晕、环地平弧、夜光云、极光一辈子排不上。
    现在直接过判据，命中才提示 —— 宁可这条提示空着，也不空许诺。 */
export function matchOtherTimes(c: PhenoContext | PhenoContext[], slot: TimeScope = 'day'): Phototip[] {
  if (slot !== 'day' && slot !== 'night') return []
  const ctxs = Array.isArray(c) ? c : [c]
  if (!ctxs.length) return []
  const all = PHENOMENA
    .filter((p) => scopeOf(p) === slot)
    .map((p) => ({ p, v: Math.max(...ctxs.map((cc) => p.match(cc))), r: RARITY[p.local ?? '常见'] ?? 2 }))
    .filter((x) => x.v > 0)
    /* 命中强度优先，同强度按「越常见越靠前」—— 这是「今天去看什么」的提示，
       不是稀缺度排行榜，把「几乎不可能」的极光排在幻日前面对用户没用。 */
    .sort((a, b) => b.v - a.v || a.r - b.r || (a.p.key < b.p.key ? -1 : 1))
  /* 2027-01-01：白天组命中 ≥3 条时取「最常见的一条（首位）+ 最值得等的一条（末位＝最稀有）」。
     原因：环地平弧稀缺度 5（几乎不可能），在太阳 ≥58° 的夏季正午，日晕、环天顶弧、幻日、
     46° 晕也常同时满足，纯按常见优先取前 2 时它永远排不进来，修了高度窗口也看不见。
     夜间组维持原「常见优先取前 2」。 */
  const picked = slot === 'day' && all.length > 2 ? [all[0], all[all.length - 1]] : all.slice(0, 2)
  return picked.map((x) => toTip(x.p, slot, slot))
}
