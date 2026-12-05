<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Member } from '@/data/members'
import { drawCard, loadCardImages, siteBase, type CardLayout } from '@/lib/card/canvas'
import { copyTextSilent } from '@/composables/useCopyText'
import { toast } from '@/composables/useToast'

/**
 * 名片预览弹窗（旧版 openCard + #card-modal）：
 * 打开后等图片就绪再绘制 canvas，然后才能保存 / 复制主页链接。
 */

const props = defineProps<{ member: Member | null }>()
const emit = defineEmits<{ close: [] }>()

const canvas = ref<HTMLCanvasElement | null>(null)
/** 画完转成 <img>：微信里 canvas 不能长按保存，img 可以 */
const preview = ref('')
const inWeChat = /MicroMessenger/i.test(navigator.userAgent)
/** 旧版存在 modal.dataset.url 里，复制按钮读它 */
const shareUrl = ref('')

/** 选中的版式。默认标准版 —— 不改版式的人看到的还是老样子。 */
const layout = ref<CardLayout>('standard')
/** 这位成员的横图够不够 4 张；不够时大图按钮置灰 */
const canLarge = ref(false)

const STORE_KEY = 'mspa-card-layout'

try {
  const saved = localStorage.getItem(STORE_KEY)
  if (saved === 'standard' || saved === 'large') layout.value = saved
} catch {
  /* 隐私模式下 localStorage 可能抛错，那就用默认值，不影响看名片 */
}

/* 快速换人时，上一位的图片可能后加载完。每次换人递增 token，
   旧回调回来发现 token 不是最新的就直接丢弃，避免把新名片覆盖成旧名片。 */
let renderToken = 0

/** 当前成员的图缓存下来，切换版式时不用重新加载 */
let cachedShots: HTMLImageElement[] = []
let cachedMember: Member | null = null

function paint(): void {
  const cv = canvas.value
  const m = cachedMember
  if (!cv || !m) return
  drawCard(cv, m, cachedShots, layout.value)
  try {
    preview.value = cv.toDataURL('image/png')
  } catch {
    preview.value = ''
  }
}

function pick(next: CardLayout): void {
  if (next === layout.value) return
  if (next === 'large' && !canLarge.value) return
  layout.value = next
  try {
    localStorage.setItem(STORE_KEY, next)
  } catch {
    /* 存不了就算了，本次会话内仍然有效 */
  }
  paint()
}

/** 数一数加载出来的图里有几张横图（宽高比 ≥ 1.3）。
    和 canvas.ts 里 pickLargeShots 的判定一致，这里只是为了提前置灰按钮。 */
function countLandscape(shots: readonly HTMLImageElement[]): number {
  let n = 0
  for (const im of shots) {
    if (im.width > 0 && im.width / im.height >= 1.3) n++
  }
  return n
}

watch(
  () => props.member,
  (m) => {
    const token = ++renderToken
    /* 先清掉上一位的预览：图片没加载完之前不要继续挂着旧名片 */
    preview.value = ''
    if (!m) {
      shareUrl.value = ''
      cachedMember = null
      cachedShots = []
      const cv = canvas.value
      if (cv) cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height)
      return
    }

    shareUrl.value = siteBase() + 'members.html#m-' + m.id
    loadCardImages(m, (shots) => {
      if (token !== renderToken || props.member?.id !== m.id) return
      if (!canvas.value) return
      cachedMember = m
      cachedShots = shots
      canLarge.value = countLandscape(shots) >= 4
      paint()
    })
  }
)

function onDownload(): void {
  const cv = canvas.value
  const m = props.member
  if (!cv || !m) return
  cv.toBlob((blob) => {
    if (!blob) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    /* 文件名带上版式，两张都存下来时不会互相覆盖 */
    a.download = m.name + '-18N-MSPA名片' + (layout.value === 'large' ? '-大图' : '') + '.png'
    document.body.appendChild(a)
    a.click()
    window.setTimeout(() => {
      URL.revokeObjectURL(a.href)
      a.remove()
    }, 1500)
  }, 'image/png')
}

function onShare(): void {
  copyTextSilent(shareUrl.value)
  toast('主页链接已复制')
}
</script>

<template>
  <div
    id="card-modal"
    class="card-modal"
    :class="{ 'is-open': !!member }"
    role="dialog"
    aria-modal="true"
    aria-label="成员名片"
    @click.self="emit('close')"
  >
    <div class="card-modal-inner">
      <button id="card-close" class="card-modal-close" aria-label="关闭" @click="emit('close')">
        ✕
      </button>
      <canvas id="card-canvas" ref="canvas" width="1080" height="1350" class="card-canvas-hidden"></canvas>
      <div class="card-layout" role="group" aria-label="名片版式">
        <button
          type="button"
          :class="{ 'is-on': layout === 'standard' }"
          :aria-pressed="layout === 'standard' ? 'true' : 'false'"
          @click="pick('standard')"
        >
          标准
        </button>
        <button
          type="button"
          :class="{ 'is-on': layout === 'large' }"
          :aria-pressed="layout === 'large' ? 'true' : 'false'"
          :disabled="!canLarge"
          :title="canLarge ? '四张大图，适合发朋友圈' : '横图不足 4 张，只能用标准版'"
          @click="pick('large')"
        >
          大图
        </button>
      </div>
      <img v-if="preview" :src="preview" class="card-preview" alt="成员名片" />
      <div class="card-modal-actions">
        <button id="card-download" class="btn btn-primary" type="button" @click="onDownload">
          保存图片
        </button>
        <button id="card-share" class="btn btn-ghost" type="button" @click="onShare">
          复制主页链接
        </button>
      </div>
      <p class="card-modal-tip">
        <template v-if="inWeChat">微信里请<b>长按图片 → 保存图片</b></template>
        <template v-else>手机上长按图片也能保存</template>
      </p>
    </div>
  </div>
</template>
