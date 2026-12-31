<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PhotoWall from '@/components/PhotoWall.vue'
import { CATEGORIES, PHOTOS } from '@/data/photos'
import { assetUrl } from '@/lib/assets'
import { photosRef, refreshContent } from '@/services/liveContent'
import { PHOTO_SIZES } from '@/data/photo-sizes'
import { MEMBERS } from '@/data/members'

/** 首页（对应旧版 index.html + initHomeWall） */

/* 首页三个数字都从数据现算：写死会随成员增减和年份推移变成假数字。 */
const YEARS = Math.max(1, new Date().getFullYear() - 2024)
const DIRECTIONS = CATEGORIES.length
const CORE_MEMBERS = MEMBERS.filter((m) => m.group !== 'community').length

/* ============================================================
   首屏图带（2026-12-06 改版）
   ------------------------------------------------------------
   原来的「一张大照片 + 文字居中」换成「纯色底 + 左对齐文字 + 右半区斜图带」。
   图带是纯装饰：容器 aria-hidden，不可点（CSS pointer-events:none），
   容器类名里也没有 wall —— 灯箱的 closest('.wall figure') 永远匹配不到。

   三个数字在这里定死，改观感只需要动它们：
     BAND_ROWS 3    —— 3 条带子。4 条要把行高砍到 150px，铺满同一段宽度
                       反而要多下一倍照片（31 张 / 443 KB，3 条是 15 张 / 215 KB）。
     BAND_TILT -6   —— 倾斜角度，图带和渐变层共用同一个值。
     BAND_PPS  26   —— 每秒 26 像素的慢滚，三条带子一正一反。
   ============================================================ */
const BAND_ROWS = 3
const BAND_TILT = -6
const BAND_PPS = 26
/* 固定种子：每次打开首页都是同一批照片。好处是第二次访问全部命中浏览器缓存，
   也不会出现「刷新一下构图就变了」的意外。 */
const BAND_SEED = 20261206

interface BandPhoto {
  f: string
  webp: string
  w: number
  h: number
}

/** 抽图池：全部作品。宽高来自 PHOTO_SIZES（tools/make-photo-sizes.ps1 生成），
    用来给 <img> 写死 width/height —— 图没到之前位置就占好了，不会跳。 */
const BAND_POOL: readonly BandPhoto[] = PHOTOS.map((p) => {
  const size = PHOTO_SIZES[p.f] ?? { w: 4, h: 3 }
  return {
    f: p.f,
    webp: encodeURI(p.f.replace(/\.(jpe?g|png)$/i, '.webp')),
    w: size.w,
    h: size.h
  }
})

/** xorshift32：几行代码的确定性随机，同一个种子永远给同一串数。
    不用 Math.random() —— 那样每次刷新照片都换一批，缓存全废。 */
function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }
}

function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/** 精选作品：有分类的前 9 张（M3-2 起是活数据，接口回来后自动换成最新内容） */
const picks = computed(() => photosRef.value.filter((p) => p.c !== '').slice(0, 9))

/* ---------- 首屏图带：构建 ---------- */

const stackEl = ref<HTMLElement | null>(null)
const heroEl = ref<HTMLElement | null>(null)

/** 一张图。宽高比决定裁切比例：横图裁 3:2、竖图裁 3:4（保留的画幅最差 0.694）。 */
function makeFigure(p: BandPhoto): HTMLElement {
  const fig = document.createElement('figure')
  fig.className = 'hb-fig'
  fig.style.setProperty('--figw', (p.w / p.h >= 1 ? 1.5 : 0.75).toFixed(4))

  const img = document.createElement('img')
  img.alt = '' // 整块图带 aria-hidden，纯装饰，alt 必须为空
  img.decoding = 'async'
  img.loading = 'eager'
  img.width = p.w
  img.height = p.h
  img.draggable = false
  img.dataset.f = p.f
  img.dataset.stage = '0'
    img.src = assetUrl('images/thumbs-400-webp/' + p.webp)
  fig.appendChild(img)
  return fig
}

/** 400webp 缺失 → 400px jpg → 原图 → 渐变色块（和 PhotoFigure.vue 同一思路）。
    挂在容器上捕获（error 不冒泡，但捕获阶段能收到）——
    因为 seq.cloneNode(true) 出来的克隆不带监听器，逐张挂会在克隆里失效。 */
function onBandImgError(event: Event): void {
  const img = event.target as HTMLImageElement | null
  if (!img || img.tagName !== 'IMG' || !img.dataset.f) return
  if (img.dataset.stage === '0') {
    img.dataset.stage = '1'
      img.src = assetUrl('images/thumbs/' + encodeURI(img.dataset.f))
    return
  }
  if (img.dataset.stage === '1') {
    img.dataset.stage = '2'
        img.src = assetUrl('images/' + encodeURI(img.dataset.f))
    return
  }
  const fig = img.parentElement
  if (fig) {
    fig.classList.add('is-missing')
    img.remove()
  }
}

function buildBands(): void {
  const stack = stackEl.value
  const host = stack?.parentElement
  if (!stack || !host) return

  /* 铺图宽度取容器实际宽度。动画是 translateX(-50%)，一趟跑完内容只剩
     [-seq, +seq]，所以 seq 必须 ≥ 容器宽度，否则右端会空掉（旧版的 bug）。 */
  const regionW = Math.max(220, host.clientWidth)

  /* 先量一张图的宽度和图间距：塞两个隐形 figure 进 DOM 再量，
     不能用 getBoundingClientRect —— 图带是斜的，包围盒会偏大。 */
  let figW = host.clientWidth / 3
  let gap = 18
  {
    const probe = document.createElement('div')
    probe.className = 'hb-seq'
    probe.style.visibility = 'hidden'
    probe.appendChild(makeFigure(BAND_POOL[0]))
    probe.appendChild(makeFigure(BAND_POOL[1] ?? BAND_POOL[0]))
    stack.appendChild(probe)
    const first = probe.children[0] as HTMLElement
    const second = probe.children[1] as HTMLElement
    figW = first.offsetWidth || figW
    gap = second.offsetLeft - (first.offsetLeft + figW)
    if (!Number.isFinite(gap) || gap < 0) gap = 18
    stack.removeChild(probe)
  }

  const rand = makeRng(BAND_SEED)
  const picks = shuffled(BAND_POOL, rand)
  let cursor = 0
  const next = (): BandPhoto => {
    const p = picks[cursor % picks.length]
    cursor += 1
    return p
  }

  stack.textContent = ''
  const tracks: HTMLElement[] = []

  for (let b = 0; b < BAND_ROWS; b += 1) {
    const band = document.createElement('div')
    band.className = 'hb-band' + (b % 2 === 1 ? ' is-rev' : '')
    const track = document.createElement('div')
    track.className = 'hb-track'
    const seq = document.createElement('div')
    seq.className = 'hb-seq'

    const per = Math.max(3, Math.min(14, Math.ceil(regionW / (figW + gap))))
    for (let k = 0; k < per; k += 1) seq.appendChild(makeFigure(next()))

    /* 必须先挂进 DOM 再量：没挂进去时 offsetWidth 永远是 0，
       补图循环会被误判成「还没铺满」，一路补到上限。 */
    track.appendChild(seq)
    band.appendChild(track)
    stack.appendChild(band)
    let guard = 0
    while (seq.offsetWidth < regionW * 1.02 && seq.childElementCount < 18 && guard < 18) {
      seq.appendChild(makeFigure(next()))
      guard += 1
    }

    /* 复制一份接在后面，translateX(-50%) 才能无缝循环。
       track 自身也有 gap，所以位移要多走半个 gap（见 hero.css 的 bandScroll）。 */
    const clone = seq.cloneNode(true) as HTMLElement
    clone.setAttribute('aria-hidden', 'true')
    track.appendChild(clone)
    tracks.push(track)
  }

  /* 统一像素速度：每条按自己的实际宽度算时长，相邻两条快慢一致（只是方向相反）。 */
  tracks.forEach((track, i) => {
    const head = track.firstElementChild as HTMLElement | null
    const w = head ? head.offsetWidth : regionW
    const dur = w / BAND_PPS
    track.style.animationDuration = dur.toFixed(2) + 's'
    track.style.animationDelay = (-dur * (0.23 + 0.19 * i)).toFixed(2) + 's'
  })
}

/** 窗口从窄拉到宽（或反过来）时图带宽度变了，得重铺一次。
    只在宽度真的变了才重建，手机上滚动的地址栏抖动不会触发。 */
let resizeTimer: number | undefined
let lastWidth = 0
function onResize(): void {
  const host = stackEl.value?.parentElement
  if (!host) return
  window.clearTimeout(resizeTimer)
  resizeTimer = window.setTimeout(() => {
    if (Math.abs(host.clientWidth - lastWidth) < 2) return
    lastWidth = host.clientWidth
    buildBands()
  }, 220)
}

/* ---------- 首屏鼠标视差（桌面端、极轻微） ----------
   只写 --hb-px / --hb-py 两个独立变量，图带的旋转（.hb-stack）和
   循环动画（.hb-track）都不动 —— 真正吃位移的是 .hb-band 自己的 transform。
   触屏 / reduced-motion / 性能模式一律不启用。 */
let parallaxRaf = 0
let parallaxX = 0
let parallaxY = 0
let parallaxReady = false

function paintParallax(): void {
  parallaxRaf = 0
  const stack = stackEl.value
  if (!stack) return
  stack.style.setProperty('--hb-px', parallaxX.toFixed(2) + 'px')
  stack.style.setProperty('--hb-py', parallaxY.toFixed(2) + 'px')
}

function scheduleParallax(): void {
  if (!parallaxRaf) parallaxRaf = window.requestAnimationFrame(paintParallax)
}

function onHeroPointerMove(event: PointerEvent): void {
  if (!parallaxReady || !heroEl.value) return
  if (document.documentElement.getAttribute('data-perf') === 'on') return
  const rect = heroEl.value.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1))
  const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1))
  /* 4~10px 的幅度：三条带子系数不同（CSS 里 --hb-k），近处多、远处少。 */
  parallaxX = -nx * 8
  parallaxY = -ny * 5
  heroEl.value.classList.add('is-pointer')
  scheduleParallax()
}

function onHeroPointerLeave(): void {
  if (!parallaxReady) return
  parallaxX = 0
  parallaxY = 0
  heroEl.value?.classList.remove('is-pointer')
  scheduleParallax()
}

function initParallax(): void {
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
  parallaxReady = fine.matches && !calm.matches
  if (!parallaxReady) {
    parallaxX = 0
    parallaxY = 0
    paintParallax()
  }
}

onMounted(() => {
  /* M3-2：先显示打包时的快照，再去问接口要最新作品 */
  void refreshContent()
  lastWidth = stackEl.value?.parentElement?.clientWidth ?? 0
  buildBands()
  initParallax()
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.clearTimeout(resizeTimer)
  if (parallaxRaf) window.cancelAnimationFrame(parallaxRaf)
})
</script>

<template>
  <div class="home-page">
  <!-- ===== 首屏 ===== -->
  <!-- hero--bands 是这一版首屏的修饰类。基础 .hero / .hero-body 还留给 404 页，
       两边的样式互不影响（见 hero.css 里 .hero.hero--bands 那一段）。 -->
  <section
    ref="heroEl"
    class="hero hero--bands"
    @pointermove="onHeroPointerMove"
    @pointerleave="onHeroPointerLeave"
  >
    <!-- 图带：三层里的最底层 z-index:0。aria-hidden —— 纯装饰，
         读屏软件不念，也不可点（pointer-events:none）。 -->
    <div class="hero-bands" aria-hidden="true">
      <div ref="stackEl" class="hb-stack" @error.capture="onBandImgError"></div>
    </div>

    <!-- 渐变盖板 z-index:1：把左半边的照片按主题底色挡死，再斜着淡出 -->
    <div class="hero-veil" aria-hidden="true"></div>
    <!-- 上/下/右三边的软融合：不让照片墙在首屏边缘切出硬矩形 -->
    <div class="hero-edge" aria-hidden="true"></div>

    <div class="wrap hero-body">
      <div class="hero-copy">
        <p class="eyebrow">18°N · HAINAN · SINCE 2024</p>
        <h1 class="silver">未来，<br />我们于此刻以影像开启</h1>
        <p class="lead">
          海南北纬18度椰青摄影联盟，海南本土覆盖中学生至大学生的青年摄影交流创作平台。<br />
          从海岸线的第一缕晨光，到骑楼老街的最后一盏灯笼 —— 我们拍脚下的这座岛。
        </p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="gallery.html">看作品</a>
          <a class="btn btn-ghost" href="forecast.html">霞光预报</a>
          <a class="btn btn-ghost" href="join.html">加入我们</a>
        </div>
      </div>
    </div>

    <!-- 展览开场式的滚动提示：纯装饰，读屏不念 -->
    <div class="hero-meta" aria-hidden="true">
      <span class="hero-meta-line"></span>
      <span class="hero-meta-label">SCROLL</span>
    </div>
  </section>

  <!-- ===== 我们是谁 ===== -->
  <section class="section">
    <div class="wrap">
      <div class="section-head reveal">
        <p class="eyebrow">About Us</p>
        <h2 class="silver">一群生活在海南的人<br />拍自己脚下的地方</h2>
        <p>
          北纬 18 度线从海南岛南端外侧的海面掠过，联盟的名字就取自这里。
          成员主要是中学生和大学生，从校园拍到海岛。
        </p>
      </div>

      <!-- 2026-12-06：删掉了每张卡上的 01 / 02 / 03 编号。
           理由：这三张卡不是「第一步 / 第二步 / 第三步」，编号没有传达任何
           标题里没有的信息，只是装饰。删掉后卡片更干净，和作品集页的克制气质一致。 -->
      <div class="grid-3">
        <article class="card glass reveal" data-delay="0">
          <h3>中学生到大学生都在这里拍</h3>
          <p>成员以海南为主，也有散落在北京、上海、广州、深圳、香港、西安、重庆、长沙的伙伴。</p>
        </article>

        <article class="card glass reveal" data-delay="90">
          <h3>从风光到人文都拍</h3>
          <p>海岸日出日落、城市夜色爬楼、公期军坡民俗、银河与流星、航拍视角 —— 什么都愿意拍。</p>
        </article>

        <article class="card glass reveal" data-delay="180">
          <h3>不是比赛是同行</h3>
          <p>一起蹲机位、一起等天气、一起翻车、一起出片。这里更像一个愿意陪你熬夜的群。</p>
        </article>
      </div>
    </div>
  </section>

  <!-- ===== 数字 ===== -->
  <section class="section" style="padding-top:0">
    <div class="wrap">
      <!-- 2026-12-06：删掉了第四格「∞ 次按下快门」。
           理由：前三格（2 年 / 6 个方向 / 8 位核心成员）都是可核对的事实，
           「∞」不是事实，只是抒情。留下三个数字，数字条从 4 格变 3 格。 -->
      <!-- 2026-12-06 首页审计 Craft：三个数字去掉了 class="grad"（青蓝渐变）。
           理由：这套青蓝渐变在本项目里专属于「主操作」（.btn-primary / .chip.is-on），
           数字是内容不是操作，套上渐变会被误读成可点的东西。改成继承 --text。 -->
      <div class="stats">
        <div><strong>{{ YEARS }}</strong><span>年</span></div>
        <div><strong>{{ DIRECTIONS }}</strong><span>大作品方向</span></div>
        <div><strong>{{ CORE_MEMBERS }}</strong><span>核心成员</span></div>
      </div>
    </div>
  </section>

  <!-- ===== 引言 ===== -->
  <section class="section" style="padding-top:0">
    <div class="wrap">
      <div class="quote glass reveal">
        <blockquote class="silver">
          「也许有某一个时刻，为了转瞬即逝的七彩祥云，<br />
          而不停蹄地奔向机位。」
        </blockquote>
        <cite>— 18N-MSPA</cite>
      </div>
    </div>
  </section>

  <!-- ===== 精选作品 ===== -->
  <section class="section home-section--works" style="padding-top:0">
    <div class="wrap">
      <div class="section-head home-works-head reveal">
        <div>
          <p class="eyebrow">Selected Works</p>
          <h2 class="silver">部分成员作品</h2>
        </div>
        <p class="home-works-note">更多作品在作品集里。</p>
      </div>

      <div id="home-wall" class="wall">
        <PhotoWall :photos="picks" variant="home" />
      </div>

      <div class="reveal" style="margin-top:38px;text-align:center">
        <a class="btn btn-ghost" href="gallery.html">查看全部作品 →</a>
      </div>
    </div>
  </section>

  <!-- ===== 两个入口：霞光预报 / 成员与社群 =====
       原来这里只有一块「霞光预报」和一块「加入我们」，都是全宽玻璃卡片；
       成员/社群只在导航里，首页完全没有入口。改成两张等高的入口卡并排，
       左边预报、右边成员，下面再接「加入我们」的 CTA 条。 -->
  <section class="section home-section--links" style="padding-top:0">
    <div class="wrap">
      <div class="home-entries">
        <article class="home-entry home-entry--forecast glass reveal">
          <p class="eyebrow">Sunset Forecast</p>
          <h2 class="silver">这两天，哪里值得跑一趟</h2>
          <p class="home-entry-p">
            根据云层高度、气溶胶与降水，估算各机位的朝霞与晚霞条件 ——
            目前覆盖全国 34 个省级单元、169 个机位；海南东岸拍日出、西岸拍日落，一处看完。
          </p>
          <a class="btn btn-primary home-entry-btn" href="forecast.html">查看霞光预报</a>
        </article>

        <article class="home-entry home-entry--members glass reveal" data-delay="90">
          <p class="eyebrow">Members &amp; Community</p>
          <h2 class="silver">谁在拍这座岛</h2>
          <p class="home-entry-p">
            小组成员日常一起蹲机位、一起维护这个站；交流群里还有散在北京、上海、广州、深圳、香港、西安、重庆、长沙的伙伴。
            每张成员卡都能生成带二维码的名片。
          </p>
          <a class="btn btn-ghost home-entry-btn" href="members.html">看看成员名单</a>
        </article>
      </div>

      <div class="home-join glass reveal">
        <div>
          <p class="eyebrow">Join Us</p>
          <h2 class="silver">欢迎你认识我们，加入我们</h2>
          <p class="muted home-join-p">想一起拍照、交流作品，点这里看怎么加入。</p>
        </div>
        <a class="btn btn-primary" href="join.html">了解加入方式</a>
      </div>
    </div>
  </section>
  </div>
</template>
