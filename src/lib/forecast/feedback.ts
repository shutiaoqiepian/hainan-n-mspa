import { reactive, ref } from 'vue'
import { copyText } from '@/composables/useCopyText'
import { toast } from '@/composables/useToast'
import { KINDS } from '@/data/forecast/levels'
import { dayWord, state } from './state'
import type { Row } from './types'

/* ---------- 实际结果反馈 ---------- */

export const FB_KEY = 'mspa_fb_v1'

/** 弹窗里那 7 个按钮（顺序即旧版 DOM 顺序）。
   注意最后一个：提交值是「没去」，按钮文案是「我没去」——旧版就是这样 */
export const FB_VALUES = [
  { v: '世纪大烧', label: '世纪大烧' },
  { v: '大烧', label: '大烧' },
  { v: '中烧', label: '中烧' },
  { v: '小烧', label: '小烧' },
  { v: '微烧', label: '微烧' },
  { v: '没烧', label: '没烧' },
  { v: '没去', label: '我没去' }
]

/** 雾况回填按钮（与霞光等级互不混用；card 文案与提交字段一致） */
export const FB_FOG_SCENES = [
  { v: '地面白雾', label: '地面白雾' },
  { v: '低空云海 / 穿楼雾', label: '低空云海 / 穿楼雾' },
  { v: '无雾（薄霾或低云）', label: '无雾（薄霾或低云）' }
]

export const fb = reactive({
  open: false,
  row: null as Row | null,
  /** score = 霞光反馈（默认，行为与旧版完全一致）；fog = 雾况与雾高回填 */
  mode: 'score' as 'score' | 'fog',
  value: '',
  fogScene: '',
  /** 拍摄位置离地高度描述（自由短文本，如「150 米」「33 楼天台」） */
  fogHeight: '',
  note: '',
  name: '',
  submitting: false,
  /** 线上表单未开通时生成的待发送文本（非空表示弹窗里展示手动复制框） */
  manualText: '',
  copied: false
})

/* localStorage 不是响应式的：记一次反馈就 +1，让「✓」图标跟着变 */
const fbVersion = ref(0)

export function fbStore(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(FB_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

export function fbKeyOf(r: Row): string {
  return r.spot.n + '|' + r.date + '|' + state.kind
}

export function isDone(r: Row): boolean {
  void fbVersion.value
  return !!fbStore()[fbKeyOf(r)]
}

function fbRemember(r: Row): void {
  const s = fbStore()
  // 雾况回填不占用霞光反馈的「✓」标记键，避免表格里霞光反馈状态被误点亮
  s[fb.mode === 'fog' ? fbKeyOf(r) + '|fog' : fbKeyOf(r)] = Date.now()
  try {
    localStorage.setItem(FB_KEY, JSON.stringify(s))
  } catch {
    /* 忽略 */
  }
  fbVersion.value++
}

export function openFeedback(r: Row): void {
  fb.row = r
  fb.mode = 'score'
  fb.value = ''
  fb.fogScene = ''
  fb.fogHeight = ''
  fb.note = ''
  fb.name = ''
  fb.submitting = false
  fb.manualText = ''
  fb.copied = false
  fb.open = true
}

export function openFogFeedback(r: Row): void {
  fb.row = r
  fb.mode = 'fog'
  fb.value = ''
  fb.fogScene = ''
  fb.fogHeight = ''
  fb.note = ''
  fb.name = ''
  fb.submitting = false
  fb.manualText = ''
  fb.copied = false
  fb.open = true
}

export function closeFeedback(): void {
  fb.open = false
}

/** 弹窗副标题：机位 · 日期 · 系统给出的分数 */
export function fbSubText(): string {
  const r = fb.row
  if (!r) return ''
  if (fb.mode === 'fog') {
    return r.spot.n + ' · ' + (r.date || '') + ' · 清晨低空雾现场情况（供校准雾高度与品相参考）'
  }
  return r.spot.n + ' · ' + r.date + ' · 系统给出 ' + r.score + ' 分（' + r.grade.text + '）'
}

export function selectValue(v: string): void {
  fb.value = v
}

export function selectFogScene(v: string): void {
  fb.fogScene = v
}

export function submitFeedback(): void {
  if (!fb.row) return
  const isFog = fb.mode === 'fog'
  if (isFog && !fb.fogScene) {
    toast('请先选一下现场看到的雾况', { variant: 'forecast' })
    return
  }
  if (!isFog && !fb.value) {
    toast('请先选一个实际结果', { variant: 'forecast' })
    return
  }

  const r = fb.row
  const note = (fb.note || '').trim()
  const nick = (fb.name || '').trim()
  const heightText = (fb.fogHeight || '').trim()
  const noteFull = isFog
    ? (heightText ? '拍摄位置离地：' + heightText : '') + (heightText && note ? '；' : '') + note
    : note

  const body = new URLSearchParams()
  // 沿用既有 sunset-feedback 表单字段结构（Cloudflare/Netlify 静态表单解析不会因新表单名丢配置）
  body.set('form-name', 'sunset-feedback')
  body.set('spot', r.spot.n)
  body.set('score', String(r.score))
  body.set('level', r.grade.text)
  body.set('mode', KINDS[state.kind].word)
  body.set('date', r.date || '')
  body.set('actual', isFog ? '雾况：' + fb.fogScene : fb.value)
  body.set('note', isFog ? '[雾况回填] ' + noteFull : note)
  body.set('nickname', nick)

  fb.submitting = true

  const oneLine = isFog
    ? '雾况回填｜' + r.spot.n + '｜' + (r.date || '') +
      '｜现场：' + fb.fogScene +
      (heightText ? '｜拍摄离地：' + heightText : '') +
      (note ? '｜备注：' + note : '') +
      (nick ? '｜来自：' + nick : '')
    : '霞光反馈｜' + dayWord(state.day) + KINDS[state.kind].word +
      '｜' + r.spot.n + '｜' + (r.date || '') +
      '｜系统 ' + r.score + ' 分（' + r.grade.text + '）' +
      '｜实际：' + fb.value +
      (note ? '｜备注：' + note : '') +
      (nick ? '｜来自：' + nick : '')

  fetch('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  }).then((res) => {
    if (!res.ok) throw new Error('HTTP ' + res.status)
    fbRemember(r)
    closeFeedback()
    toast('已提交，谢谢反馈', { variant: 'forecast' })
  }).catch(() =>
    /* 表单服务没开通时，后台并没有收到：
       只有复制真的成功才提示「已复制」；复制失败则留在弹窗里给出可选中的原文。
       两种情况都不打「已回填 ✓」标记，免得用户以为管理员已经收到。 */
    copyText(oneLine).then(
      () => {
        fb.copied = true
        fb.manualText = oneLine
        toast('线上表单未开通：内容已复制，请粘贴发给管理员', { variant: 'forecast' })
      },
      () => {
        fb.copied = false
        fb.manualText = oneLine
        toast('自动复制失败，请在弹窗里手动复制文字发给管理员', { variant: 'forecast' })
      }
    )
  ).finally(() => {
    fb.submitting = false
  })
}
