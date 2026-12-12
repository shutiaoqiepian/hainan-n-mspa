/**
 * 名片绘制：从旧版 assets/main.js 的 siteBase / roundRect / drawQR / drawCard 逐行移植。
 * 只做 UTF-8 类型化，绘制顺序、坐标、颜色、字号一律不动。
 *
 * 2026-11-29 改动：
 *   · 作品从「最多 3 张、统一拉伸到 290px 高」换成 drawCollage —— 按原比例摆放，
 *     1–3 张竖排大图、4 张以上四列分栏，横竖图都不再裁切；
 *   · 上限提到 16 张；顺序按横竖交替重排，避免整块看起来是平的；
 *   · 名字字号 82→78；拼贴区放大到 448–918（470 高），二维码 250→206；
 *   · 页头纵向间距压紧（品牌 132→120、副标 174→164、名字 330→286），
 *     右上角不留标记，页头只保留左侧两行文字。
 *
 * 2026-12-06 改动（名片审美评审之后，主人批了 A + B 两条）：
 *
 *   A · 只改数值，不动结构（默认仍是 standard，所以老名片的样子不变）：
 *     · 副标 #79818a → #8f979f（实测 3.64:1 → 4.80:1）
 *     · 页脚 #6d757c → #7e868d（实测 4.08:1 → 5.16:1）
 *       —— 网站在 2026-12-05 已经把 --muted-2 改成 #7e868d，名片漏改了；
 *          而且 #79818a 这个颜色网站上根本不存在，是名片独有的。
 *       ★ 这是一张烤死的图片，用户开不了「增强对比度」补救，发出去什么样就是什么样。
 *     · 四列拼贴从「垂直居中」改成「底对齐」（实测四列底边差 5px → 0px）。
 *       居中在 masonry 里没问题——上面毛边是自然的，下面毛边紧贴一条直线就像没对齐。
 *     · 拼贴圆角 8 / 12 两档统一成 10（原来 4 张以上用 8、1–3 张用 12，
 *       同一类名片圆角却不一样）。
 *     · y 934 那条从青蓝渐变到青绿、再渐变到 0.06 的线（实测右端亮度几乎为 0，
 *       看着像一条断掉的线）改成单色发丝线，和页脚那条同款。
 *     · 强调色只留 #4fb3e8 一支（原来 #4fb3e8 + #35d6c0 两支做同一件事，
 *       而作品全是橙红晚霞，暖色已经由照片提供）。
 *     · 「已收录 40 张 · 名片 9 张」→「作品 40 张」。后半句是这张图自己的
 *       元信息（版面排得下几张），看的人不关心；墙上摆了几张眼睛看得见。
 *
 *   B · 新增 layout: 'large'（大图版），主人要的是「双选项」——
 *       弹窗里给「标准 / 大图」两个按钮，各自选、各自存，互不影响。
 *     · 2×2 四张 452×301 大图（手机上 80pt → 163pt）。
 *     · 删掉左下 logo：页眉 y 99 / 140 已经有「18N-MSPA / 北纬18度椰青摄联」
 *       两行字，logo 里 y 1121 / 1147 又是完全相同的两行。
 *       品牌名一张图上出现两次，HIG branding.md 的说法是
 *       「Resist the temptation to display your logo throughout your app」。
 *     · 主页二维码成为唯一主入口（配加粗标题 + 一行说明），公众号降为次要。
 *       原来两个二维码一样大、一样样式、一样说明文字，看的人得自己判断先扫哪个。
 *     · 坐标戳「18°N · HAINAN」从页脚提到页眉右上。
 *
 *   ★ B 版选图规则（确定性，可复现）：
 *     从 loadCardImages 加载的那 16 张里，按 PHOTO_SIZES 挑出横图
 *     （宽高比 ≥ 1.3），按原始顺序取前 4 张。PHOTO_SIZES 是
 *     tools/make-photo-sizes.ps1 自动生成的表，不用新增任何数据字段。
 *     挑不够 4 张横图就整张退回 standard —— 不做「凑合放大」，
 *     也不裁竖图（竖图 0.667 硬塞进 3:2 要裁掉 55% 的高度）。
 *
 *   ★ 颜色仍然全部硬编码。canvas 读不到 CSS 变量（要运行时
 *     getComputedStyle 才能取），所以网站改 tokens.css 名片不会跟着变 ——
 *     上面 A 那两条对比度不达标就是这么来的。这次先按主人批的范围修数值，
 *     「名片改读 tokens」是另一件事，没做。
 */

import qrcode from '@/vendor/qrcode'
import type { Member } from '@/data/members'
import { worksOf } from '@/data/photos'
import { PHOTO_SIZES } from '@/data/photo-sizes'
import { SITE_ORIGIN } from '@/data/site'
import { assetUrl } from '@/lib/assets'

/**
 * 名片版式：
 *   · 'standard' 标准版 —— 9 张左右的小图墙 + logo + 两个等大二维码（老样子）
 *   · 'large'    大图版 —— 2×2 四张大图 + 唯一主入口二维码
 */
export type CardLayout = 'standard' | 'large'

/** 横图判定：宽高比 ≥ 1.3。竖图（0.667）硬塞进 3:2 要裁掉 55% 的高度，不做。 */
const LANDSCAPE_RATIO = 1.3
/** 大图版要凑满 4 张横图才成立，凑不够整张退回标准版 */
const LARGE_NEED = 4

const cardFont =
  '"PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Source Han Sans SC", sans-serif'

/** vendor/qrcode 关掉了类型检查，这里补一份调用签名 */
interface QRCodeInstance {
  addData(data: string, mode?: string): void
  make(): void
  getModuleCount(): number
  isDark(row: number, col: number): boolean
}
const createQR = qrcode as unknown as (typeNumber: number, level: string) => QRCodeInstance

/** Chrome 支持 ctx.letterSpacing，lib.dom 里可能还没声明 */
type TextCtx = CanvasRenderingContext2D & { letterSpacing: string }

/** 公众号二维码与 logo 水印只加载一次，对应旧版的 window.__wxQR / window.__logo */
let wxQR: HTMLImageElement | null = null
let logo: HTMLImageElement | null = null

/** 站点根地址（旧版 siteBase）：http(s) 下把结尾的 members(.html) 去掉 */
export function siteBase(): string {
  const u = location.href.split('?')[0].split('#')[0]
  if (/^https?:/.test(u)) return u.replace(/members(\.html)?$/, '')
  return SITE_ORIGIN
}

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export function drawQR(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number
): void {
  const qr = createQR(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  const quiet = 4
  const cell = size / (n + quiet * 2)

  ctx.fillStyle = '#ffffff'
  roundRect(ctx, x, y, size, size, 18)
  ctx.fill()

  ctx.fillStyle = '#0f1114'
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) {
        ctx.fillRect(
          x + (c + quiet) * cell,
          y + (r + quiet) * cell,
          Math.ceil(cell) + 0.4,
          Math.ceil(cell) + 0.4
        )
      }
    }
  }
}

/**
 * 拼贴圆角。★ 2026-12-06：原来 1–3 张用 12、4 张以上用 8 ——
 * 同一类名片，圆角却跟着照片数量变。统一成 10。
 */
const COLLAGE_RADIUS = 10

/** 横竖交替：同比例的图挨在一起，整块看着是平的，高低错落才像排版 */
function interleave(list: readonly HTMLImageElement[]): HTMLImageElement[] {
  const tall: HTMLImageElement[] = []
  const wide: HTMLImageElement[] = []
  list.forEach((im) => (im.height > im.width ? tall : wide).push(im))

  const out: HTMLImageElement[] = []
  let ti = 0
  let wi = 0
  while (ti < tall.length || wi < wide.length) {
    if (wi < wide.length) out.push(wide[wi++])
    if (ti < tall.length) out.push(tall[ti++])
  }
  return out
}

/**
 * 作品拼贴：一律按原图宽高比摆放，不裁切（旧版把 3 张统一拉到 290px 高，
 * 横图被裁掉两侧、竖图被压扁）。
 *
 *   1–3 张：竖排大图，每张占满整宽、高度按比例算；总高超出区域就整体等比缩到装下，
 *           不足则上下居中 —— 作品少的时候让它当主角，而不是缩在角落留一大片空。
 *   4 张以上：四列。先把素材轮转分配到各列（每轮补当前最矮的一列），再把每列
 *           整体等比缩到区域高度 —— 四列底部齐平，同一列共用一个缩放系数，
 *           不会出现「一张大图配一条小图」。四列列宽 222，横图 148 高、竖图 317 高，
 *           一列通常排得下 2–3 张，整张名片 8–12 张。
 *
 * 张数由排版决定：列装满就停，不写死上限；函数返回实际排进去的张数，
 * 标题那行「名片 N 张」据此写，避免嘴上说 40 张、画面上只有 8 张。
 */
function drawCollage(
  ctx: CanvasRenderingContext2D,
  shots: readonly HTMLImageElement[],
  x: number,
  y: number,
  w: number,
  h: number
): number {
  const gap = 8
  const ordered = interleave(shots.filter((im) => im.width > 0 && im.height > 0).slice(0, 16))
  if (!ordered.length) return 0

  if (ordered.length <= 3) {
    const heights = ordered.map((im) => w / (im.width / im.height))
    const total = heights.reduce((sum, v) => sum + v, 0) + gap * (ordered.length - 1)
    const scale = total > h ? h / total : 1
    let cursorY = y + (h - total * scale) / 2

    ordered.forEach((im, i) => {
      const boxW = w * scale
      const boxH = heights[i] * scale
      const boxX = x + (w - boxW) / 2
      ctx.save()
      roundRect(ctx, boxX, cursorY, boxW, boxH, COLLAGE_RADIUS)
      ctx.clip()
      ctx.drawImage(im, boxX, cursorY, boxW, boxH)
      ctx.restore()
      cursorY += boxH + gap * scale
    })
    return ordered.length
  }

  const cols = 4
  const colW = (w - gap * (cols - 1)) / cols

  /** 一列按列宽等比铺开时的自然总高 */
  const stackHeight = (list: HTMLImageElement[]): number =>
    list.reduce((sum, im) => sum + colW / (im.width / im.height), 0) +
    gap * Math.max(0, list.length - 1)

  /* 先把素材分到四列：每轮补当前最矮的一列，直到四列都接近填满。
     先分好再统一缩放，同一列里的图共用一个系数，大小才一致 ——
     按「剩余高度」逐张缩的做法会让一列里出现一张大图配一条小图。 */
  const groups: HTMLImageElement[][] = []
  for (let i = 0; i < cols; i++) groups.push([])

  /** 这一列还能不能再塞这张：一列只放一张竖图，且塞完不能高得离谱 */
  const canPlace = (list: HTMLImageElement[], im: HTMLImageElement): boolean => {
    if (im.height > im.width && list.some((x) => x.height > x.width)) return false
    return stackHeight([...list, im]) <= h * 1.12
  }

  /* 一轮一列放一张：先保证四列都有内容，再回头补第二、第三张。
     逐张「找最矮列」的写法会让先分到的列叠三张、后面的列只剩一张，
     单张那列缩到 317 高居中，上下各留一大块空。 */
  const pool = [...ordered]
  for (let round = 0; round < 4 && pool.length; round++) {
    let progress = false
    for (let c = 0; c < cols && pool.length; c++) {
      const at = pool.findIndex((im) => canPlace(groups[c], im))
      if (at < 0) continue
      groups[c].push(pool[at])
      pool.splice(at, 1)
      progress = true
    }
    if (!progress) break
  }

  /* 整列等比缩到区域高度：四列各自的比例，宽高比一律不变。
     ★ 2026-12-06：从「垂直居中」改成「底对齐」。
       原来这段的注释写着「四列底部齐平」，代码却是居中（y + (h - total*scale)/2）。
       实测四列底边 912 / 917 / 915 / 917（差 5px），而下面 16px 就是一条直线 ——
       上面毛边是自然的，下面毛边紧贴一条直线就像没对齐。改成底对齐后差 0px。 */
  let placed = 0
  groups.forEach((list, c) => {
    if (!list.length) return

    const natural = list.map((im) => colW / (im.width / im.height))
    const total = natural.reduce((sum, v) => sum + v, 0) + gap * (list.length - 1)
    const scale = Math.min(1, h / total)
    let cursorY = y + h - total * scale

    list.forEach((im, i) => {
      const boxH = natural[i] * scale
      const boxW = boxH * (im.width / im.height)
      const boxX = x + c * (colW + gap) + (colW - boxW) / 2
      ctx.save()
      roundRect(ctx, boxX, cursorY, boxW, boxH, COLLAGE_RADIUS)
      ctx.clip()
      ctx.drawImage(im, boxX, cursorY, boxW, boxH)
      ctx.restore()
      cursorY += boxH + gap * scale
      placed++
    })
  })

  return placed
}

/* ---------- 名片上用到的颜色 ----------
   ★ 全部硬编码：canvas 读不到 CSS 变量（要运行时 getComputedStyle 才取得到），
     所以网站改 tokens.css 名片不会跟着变。2026-12-05 网站把 --muted-2 改成
     #7e868d、名片没跟，就是这么漏的。这次先按主人批的范围把数值修对。 */
const INK = {
  brand: '#8f979f',
  /* ★ A1：原 #79818a，实测在 #172D34 上 3.64:1，不达 4.5:1 → #8f979f（4.80:1）。
     这个颜色网站上根本不存在，是名片独有的。 */
  sub: '#8f979f',
  name: '#ffffff',
  chipText: '#a8d8f4',
  chipFill: 'rgba(79,179,232,0.16)',
  chipLine: 'rgba(79,179,232,0.45)',
  count: '#c2c9cf',
  /* ★ A2：原 #6d757c，实测在 #0D1013 上 4.08:1，不达 4.5:1 → #7e868d（5.16:1）。
     网站 2026-12-05 已经改成这个值了，名片漏改。 */
  faint: '#7e868d',
  /* ★ A5：原来是青蓝→青绿→0.06 的渐变，实测右端亮度几乎为 0，像一条断掉的线。
     改成和页脚同款的单色发丝线。 */
  rule: 'rgba(255,255,255,0.10)'
} as const

/** 满幅裁切到目标宽高比（cover）：不拉伸，居中取景 */
function drawCover(
  ctx: CanvasRenderingContext2D,
  im: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const target = w / h
  const src = im.width / im.height
  let sw = im.width
  let sh = im.height
  let sx = 0
  let sy = 0
  if (src > target) {
    sw = im.height * target
    sx = (im.width - sw) / 2
  } else {
    sh = im.width / target
    sy = (im.height - sh) / 2
  }
  ctx.save()
  roundRect(ctx, x, y, w, h, radius)
  ctx.clip()
  ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h)
  ctx.restore()
}

/** 页眉：品牌两行 + 名字 + 头衔胶囊。两版共用 */
function drawHead(
  ctx: CanvasRenderingContext2D,
  m: Member,
  W: number,
  pad: number,
  opts: { stamp: boolean }
): void {
  ctx.textAlign = 'left'
  ctx.fillStyle = INK.brand
  ctx.font = '600 28px ' + cardFont
  ctx.letterSpacing = '10px'
  ctx.fillText('18N-MSPA', pad, 120)
  ctx.letterSpacing = '0px'

  /* B 版把坐标戳从页脚提到页眉右上 */
  if (opts.stamp) {
    ctx.fillStyle = INK.faint
    ctx.font = '22px ' + cardFont
    ctx.textAlign = 'right'
    ctx.fillText('18°N · HAINAN', W - pad, 120)
    ctx.textAlign = 'left'
  }

  ctx.fillStyle = INK.sub
  ctx.font = '28px ' + cardFont
  ctx.fillText('北纬18度椰青摄联 · 海南', pad, 164)

  /* 名字 */
  ctx.fillStyle = INK.name
  ctx.font = '700 78px ' + cardFont
  const nameY = 286
  ctx.fillText(m.name, pad, nameY)

  /* 头衔 */
  let chipX = pad
  const chipY = nameY + 36
  const titles = m.titles && m.titles.length ? m.titles : []
  if (titles.length) {
    ctx.font = '28px ' + cardFont
    for (const t of titles) {
      const tw = ctx.measureText(t).width + 44
      /* 一排最多排到右边距：头衔一多就宁可少显示一个 */
      if (chipX + tw > W - pad) break
      ctx.fillStyle = INK.chipFill
      roundRect(ctx, chipX, chipY, tw, 54, 27)
      ctx.fill()
      ctx.strokeStyle = INK.chipLine
      ctx.lineWidth = 1.5
      roundRect(ctx, chipX, chipY, tw, 54, 27)
      ctx.stroke()
      ctx.fillStyle = INK.chipText
      ctx.fillText(t, chipX + 22, chipY + 38)
      chipX += tw + 16
    }
  } else {
    ctx.fillStyle = INK.faint
    ctx.font = '26px ' + cardFont
    ctx.fillText('摄影爱好者', chipX, chipY + 38)
  }
}

/**
 * 大图版的四张图怎么选（确定性，可复现）：
 *   1. 只看 loadCardImages 加载的那 16 张（和标准版同一个池子，不额外发请求）
 *   2. 按 PHOTO_SIZES 查尺寸，丢掉竖图（宽高比 < 1.3）——
 *      竖图 0.667 硬塞进 3:2 要裁掉 55% 的高度，宁可不放。
 *   3. 剩下的按「离 3:2 有多近」排序，取前 4 张 —— 裁切最少。
 *      例：薯条切片 16 张里 12 张横图，比例 1.498 的有 6 张（裁 0.1%），
 *      1.778 的 2 张（裁 15.6%）。按这个规则取到的全是 1.498 那批。
 *   4. 凑不够 4 张横图 → 整张退回标准版，不做「凑合放大」。
 */
function pickLargeShots(
  m: Member,
  shots: readonly HTMLImageElement[]
): HTMLImageElement[] {
  const byName = new Map<string, HTMLImageElement>()
  for (const im of shots) {
    const name = im.dataset.f
    if (name) byName.set(name, im)
  }
  const pool = worksOf(m.name).slice(0, 16)
  const lands: { im: HTMLImageElement; ratio: number }[] = []
  for (const w of pool) {
    const im = byName.get(w.f)
    const size = PHOTO_SIZES[w.f]
    if (!im || !size) continue
    const ratio = size.w / size.h
    if (ratio < LANDSCAPE_RATIO) continue
    lands.push({ im, ratio })
  }
  /* 稳定排序：离 1.5 越近越靠前；一样近就按原始顺序 */
  lands.sort((a, b) => Math.abs(a.ratio - 1.5) - Math.abs(b.ratio - 1.5))
  return lands.slice(0, LARGE_NEED).map((x) => x.im)
}

export function drawCard(
  cv: HTMLCanvasElement,
  m: Member,
  shotImgs: readonly HTMLImageElement[],
  layout: CardLayout = 'standard'
): void {
  const ctx = cv.getContext('2d') as TextCtx | null
  if (!ctx) return
  const W = cv.width
  const H = cv.height
  const works = worksOf(m.name)
  const url = siteBase() + 'members.html#m-' + m.id

  ctx.clearRect(0, 0, W, H)

  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0c0e11')
  bg.addColorStop(0.55, '#13161a')
  bg.addColorStop(1, '#0a0c0f')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  const glow = ctx.createRadialGradient(W * 0.18, H * 0.12, 0, W * 0.18, H * 0.12, W * 0.85)
  glow.addColorStop(0, 'rgba(79,179,232,0.20)')
  glow.addColorStop(1, 'rgba(79,179,232,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  const glow2 = ctx.createRadialGradient(W * 0.92, H * 0.05, 0, W * 0.92, H * 0.05, W * 0.6)
  glow2.addColorStop(0, 'rgba(53,214,192,0.14)')
  glow2.addColorStop(1, 'rgba(53,214,192,0)')
  ctx.fillStyle = glow2
  ctx.fillRect(0, 0, W, H)

  const pad = 84
  const shots = shotImgs || []

  /* 大图版要求 4 张横图；凑不够就整张退回标准版 */
  const largeShots = layout === 'large' ? pickLargeShots(m, shots) : []
  const useLarge = layout === 'large' && largeShots.length === LARGE_NEED

  drawHead(ctx, m, W, pad, { stamp: useLarge })

  /* 作品数。★ A7：原来会写「已收录 40 张 · 名片 9 张」，
     后半句是这张图自己的元信息（版面排得下几张），看的人不关心；
     墙上摆了几张眼睛看得见。 */
  ctx.fillStyle = INK.count
  ctx.font = '28px ' + cardFont
  ctx.textAlign = 'left'
  ctx.fillText(works.length ? '作品 ' + works.length + ' 张' : '作品陆续收录中', pad, 414)

  if (useLarge) {
    drawLargeBody(ctx, W, H, pad, url, largeShots)
    return
  }

  /* ---------- 标准版 ---------- */

  /* 拼贴区：448 → 918 */
  const collageY = 448
  const collageH = 470
  if (shots.length) drawCollage(ctx, shots, pad, collageY, W - pad * 2, collageH)

  /* 分隔线 */
  ctx.fillStyle = INK.rule
  ctx.fillRect(pad, 934, W - pad * 2, 1)

  /* 两个二维码 */
  /* 两个二维码都靠右排，左侧留给 logo；三者等高，顶边与底边齐平 */
  const qrSize = 206
  const qrY = 958
  const qrGap = 18
  const rightX = W - pad - qrSize
  const leftX = rightX - qrSize - qrGap

  /* 左侧 logo：整枚保留（图形 + 18N-MSPA / 北纬18度椰青摄联 两行字），等比缩到与二维码同高 */
  if (logo) {
    ctx.drawImage(logo, 477, 327, 444, 596, pad, qrY, Math.round((qrSize * 444) / 596), qrSize)
  }

  drawQR(ctx, url, leftX, qrY, qrSize)

  if (wxQR) {
    ctx.save()
    roundRect(ctx, rightX, qrY, qrSize, qrSize, 18)
    ctx.clip()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(rightX, qrY, qrSize, qrSize)
    ctx.drawImage(wxQR, rightX, qrY, qrSize, qrSize)
    ctx.restore()
  } else {
    ctx.fillStyle = '#ffffff'
    roundRect(ctx, rightX, qrY, qrSize, qrSize, 18)
    ctx.fill()
    ctx.fillStyle = INK.brand
    ctx.font = '24px ' + cardFont
    ctx.textAlign = 'center'
    ctx.fillText('公众号二维码', rightX + qrSize / 2, qrY + qrSize / 2)
    ctx.textAlign = 'left'
  }

  ctx.fillStyle = INK.brand
  ctx.font = '24px ' + cardFont
  ctx.textAlign = 'center'
  ctx.fillText('扫码看我的主页', leftX + qrSize / 2, qrY + qrSize + 46)
  ctx.fillText('扫码关注公众号', rightX + qrSize / 2, qrY + qrSize + 46)
  ctx.textAlign = 'left'

  /* 底部 */
  ctx.fillStyle = INK.rule
  ctx.fillRect(pad, H - 128, W - pad * 2, 1)

  ctx.fillStyle = INK.faint
  ctx.font = '22px ' + cardFont
  ctx.fillText('hainan-n-mspa.pages.dev', pad, H - 78)

  ctx.textAlign = 'right'
  ctx.fillText('18°N · HAINAN', W - pad, H - 78)
  ctx.textAlign = 'left'
}

/**
 * 大图版（B）：2×2 四张 452×301 + 唯一主入口二维码。
 *
 *   y  448  ┌──────────┐ ┌──────────┐   每张 452×301（手机上 163pt 宽，
 *           │          │ │          │   标准版是 80pt）
 *           └──────────┘ └──────────┘   3:2，取到的图比例 1.498，裁 0.1%
 *   y  757  ┌──────────┐ ┌──────────┐
 *           │          │ │          │
 *           └──────────┘ └──────────┘
 *   y 1066
 *   y 1090  ────────────────────────
 *   y 1114  ┌────┐ 扫码看我的主页        ┌────┐
 *           │170 │ 作品 · 霞光预报 · 活动  │132 │ 公众号
 *           └────┘ hainan-n-mspa.pages.dev └────┘
 *   y 1350
 *
 * ★ 删掉了左下 logo：页眉 y 99 / 140 已经有「18N-MSPA / 北纬18度椰青摄联」，
 *   logo 里 y 1121 / 1147 又是完全相同的两行 —— 品牌名一张图上出现两次。
 *   而且 logo 是整枚等高缩放的，里面那行小字只有 17px（手机上 6pt），认不出。
 */
function drawLargeBody(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  pad: number,
  url: string,
  shots: readonly HTMLImageElement[]
): void {
  const GW = 452
  const GH = 301
  const GAP = 8
  shots.forEach((im, i) => {
    const x = pad + (i % 2) * (GW + GAP)
    const y = 448 + Math.floor(i / 2) * (GH + GAP)
    drawCover(ctx, im, x, y, GW, GH, 14)
  })

  ctx.fillStyle = INK.rule
  ctx.fillRect(pad, 1090, W - pad * 2, 1)

  /* 主入口：主页二维码 + 加粗标题 + 一行说明 */
  const QR1 = 170
  const QY = 1114
  drawQR(ctx, url, pad, QY, QR1)

  ctx.textAlign = 'left'
  ctx.fillStyle = INK.name
  ctx.font = '700 30px ' + cardFont
  ctx.fillText('扫码看我的主页', pad + QR1 + 28, QY + 40)

  ctx.fillStyle = INK.brand
  ctx.font = '24px ' + cardFont
  ctx.fillText('作品 · 霞光预报 · 活动', pad + QR1 + 28, QY + 80)

  ctx.fillStyle = INK.faint
  ctx.font = '22px ' + cardFont
  ctx.fillText('hainan-n-mspa.pages.dev', pad + QR1 + 28, QY + QR1)

  /* 次要：公众号，132px，靠右 */
  const QR2 = 132
  const QX2 = W - pad - QR2
  if (wxQR) {
    ctx.save()
    roundRect(ctx, QX2, QY, QR2, QR2, 14)
    ctx.clip()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(QX2, QY, QR2, QR2)
    ctx.drawImage(wxQR, QX2, QY, QR2, QR2)
    ctx.restore()
  } else {
    ctx.fillStyle = '#ffffff'
    roundRect(ctx, QX2, QY, QR2, QR2, 14)
    ctx.fill()
  }
  ctx.fillStyle = INK.brand
  ctx.font = '22px ' + cardFont
  ctx.textAlign = 'center'
  ctx.fillText('公众号', QX2 + QR2 / 2, QY + QR2 + 30)
  ctx.textAlign = 'left'
}

/**
 * 名片用图的预加载（旧版 openCard 里的 pending/ready 计数）：
 * 公众号二维码、logo 水印各只加载一次；作品缩略图最多 16 张（拼贴区能排多少由 drawCollage 决定）。
 * 图片全部回调后才回调 onReady，缺图时照旧跳过不用报错。
 */
export function loadCardImages(
  m: Member,
  onReady: (shots: HTMLImageElement[]) => void
): void {
  const works = worksOf(m.name).slice(0, 16)
  /* 按文件名对齐的槽位，finish 时再按 works 的原始顺序取出 */
  const slot = new Map<string, HTMLImageElement>()
  let pending = 0
  let ready = false

  const finish = (): void => {
    if (ready) return
    ready = true
    /* ★ 2026-12-06：原来在 onload 里直接 shots.push(im)，也就是「哪张先加载完谁排前面」——
       每次打开名片拼贴顺序都可能不一样。改成在这里按 works 原始顺序取出，顺序才确定。
       im.dataset.f 顺手记下文件名，大图版要用它查 PHOTO_SIZES 挑横图。 */
    const shots: HTMLImageElement[] = []
    for (const w of works) {
      const im = slot.get(w.f)
      if (!im) continue
      im.dataset.f = w.f
      shots.push(im)
    }
    onReady(shots)
  }

  const track = (): (() => void) => {
    pending++
    return () => {
      pending--
      if (pending === 0) finish()
    }
  }

  /* 公众号二维码 */
  if (!wxQR) {
    const d1 = track()
    const wx = new Image()
    wx.onload = () => {
      wxQR = wx
      d1()
    }
    wx.onerror = () => {
      d1()
    }
  wx.src = assetUrl('images/二维码.jpg')
  }

  /* logo 水印 */
  if (!logo) {
    const d3 = track()
    const lg = new Image()
    lg.onload = () => {
      logo = lg
      d3()
    }
    lg.onerror = () => {
      d3()
    }
  lg.src = assetUrl('images/mspa透明底.png')
  }

  /* 作品缩略图 */
  works.forEach((w) => {
    const d = track()
    const im = new Image()
    im.onload = () => {
      slot.set(w.f, im)
      d()
    }
    im.onerror = () => {
      d()
    }
  im.src = assetUrl('images/thumbs/' + w.f)
  })

  if (pending === 0) finish()
}
