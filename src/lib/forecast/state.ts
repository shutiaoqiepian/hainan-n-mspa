import { reactive } from 'vue'
import { copyText } from '@/composables/useCopyText'
import { toast } from '@/composables/useToast'
import { KINDS } from '@/data/forecast/levels'
import { ACTIVE_PROVINCES, areasFor, spotsFor } from '@/data/forecast/spots'
import { dateText, distanceText, localDateStr } from './time'
import { sunPosition } from './sun'
import type { ForecastState, KindKey, Row } from './types'

/* 整个页面共用一份状态：旧版也是模块级的 state 对象 */
export const state = reactive<ForecastState>({
  prov: 'hn',
  day: 0,          /* 0=今天 1=明天 */
  kind: 'sunset',  /* sunrise / sunset */
  model: 'multi',  /* multi 或单个模式 id */
  area: '全部',
  rows: [],
  detail: null,
  shareSpot: '',
  openSpot: '',
  error: null,
  loading: false,
  updatedAt: 0,
  fromStatic: false,
  targetDate: '',
  targetTime: '',
  nextUpdateAt: 0,
  gridNote: '',
  obsMode: false
})

export function dayWord(d: number): string {
  return d === 1 ? '明天' : '今天'
}

/* 预报对象：'2026年10月23日 周五 · 今天日落 18:14' */
export function targetText(): string {
  if (!state.targetDate || !state.targetTime) return dayWord(state.day) + KINDS[state.kind].word
  return dateText(state.targetDate) + ' · ' + dayWord(state.day) + KINDS[state.kind].word + ' ' + state.targetTime
}

/* 距离目标时刻还有多久：'还有 1 小时 42 分钟' */
export function leadText(ms?: number): string {
  const t = ms ?? (state.targetDate && state.targetTime
    ? Date.parse(state.targetDate + 'T' + state.targetTime + ':00+08:00')
    : NaN)
  if (isNaN(t)) return ''
  return distanceText(t)
}

/* 展开 / 收起某个机位的详情 */
export function toggleSpot(name: string): void {
  state.openSpot = state.openSpot === name ? '' : name
}

/**
 * 在给定经纬度下，找 nowMs 之后最近的一次日出或日落（纯函数，便于测试）。
 *
 * 用 sunPosition 每 5 分钟扫一次太阳高度，求 −0.833°（大气折射+日半径口径）的
 * 上下穿零点并线性插值到秒级近似；按北京时间（UTC+8）日期差换算 day（0=今天、1=明天）。
 * 扫 48 小时仍找不到（如极昼/极夜区，或事件落在后天）返回 null，交给调用方兜底。
 *
 * 旧写法按「本地钟点 7:20/18:20/23:30」硬切，有三个错：
 *  ① 18:12 在海南日落（约 18:20）前几分钟就跳到明天日出；
 *  ② 新疆/西藏按北京时间日出比海口晚 2 小时、日落晚 2 小时，全国用海口钟点全错位；
 *  ③ 23:30 后返回 { day:0, kind:'sunrise' }，而 day=0 取的是「今天」的日出 —— 早已过去十几个小时。
 */
export function nextUpcomingAt(nowMs: number, lat: number, lon: number): { day: number; kind: KindKey } | null {
  const THRESH = -0.833
  const STEP = 5 * 60 * 1000
  const HORIZON = 48 * 3600 * 1000
  let prevMs = nowMs - STEP
  let prevD = sunPosition(prevMs, lat, lon).el - THRESH
  let riseMs: number | null = null
  let setMs: number | null = null

  for (let t = nowMs - STEP + STEP; t <= nowMs + HORIZON; t += STEP) {
    const d = sunPosition(t, lat, lon).el - THRESH
    if (prevD <= 0 && d > 0) {
      const cross = prevMs + ((t - prevMs) * (-prevD)) / (d - prevD)
      if (cross > nowMs && riseMs == null) riseMs = cross
    } else if (prevD >= 0 && d < 0) {
      const cross = prevMs + ((t - prevMs) * (-prevD)) / (d - prevD)
      if (cross > nowMs && setMs == null) setMs = cross
    }
    if (riseMs != null && setMs != null) break
    prevMs = t
    prevD = d
  }

  let kind: KindKey
  let eventMs: number
  if (riseMs != null && (setMs == null || riseMs <= setMs)) {
    kind = 'sunrise'
    eventMs = riseMs
  } else if (setMs != null) {
    kind = 'sunset'
    eventMs = setMs
  } else {
    return null
  }

  const todayStart = Date.parse(localDateStr(0, nowMs) + 'T00:00:00+08:00')
  const eventStart = Date.parse(localDateStr(0, eventMs) + 'T00:00:00+08:00')
  const day = Math.round((eventStart - todayStart) / 86400000)
  if (day !== 0 && day !== 1) return null
  return { day, kind }
}

export function nextUpcoming(): { day: number; kind: KindKey } {
  /* 用当前省份机位的平均经纬度估当地昼夜交替，不再拿海口钟点套全国 */
  const list = spotsFor(state.prov)
  const nowMs = Date.now()
  if (list.length) {
    const lat = list.reduce((a, s) => a + s.lat, 0) / list.length
    const lon = list.reduce((a, s) => a + s.lon, 0) / list.length
    const up = nextUpcomingAt(nowMs, lat, lon)
    if (up) return up
  }
  /* 极昼/极夜等 48 小时内无交替事件的兜底：按北京时间大致判断 */
  const bj = new Date(nowMs + 8 * 3600 * 1000)
  const h = bj.getUTCHours() + bj.getUTCMinutes() / 60
  if (h < 7) return { day: 0, kind: 'sunrise' }
  if (h < 18) return { day: 0, kind: 'sunset' }
  return { day: 1, kind: 'sunrise' }
}

/* 从分享链接还原状态；旧链接的 ?m= 也认 */
export function initStateFromUrl(): void {
  let picked = false

  try {
    const q = new URLSearchParams(location.search)
    const k = q.get('k') || q.get('m')
    if (k === 'sunset' || k === 'sunrise') { state.kind = k; picked = true }
    const known = ACTIVE_PROVINCES.map((p) => p.key)
    const p = q.get('p')
    if (p && known.indexOf(p) >= 0) state.prov = p
    else {
      /* 没带参数就沿用上次看的省份（默认海南） */
      try {
        const saved = localStorage.getItem('mspa:forecast:prov')
        if (saved && known.indexOf(saved) >= 0) state.prov = saved
      } catch { /* 隐私模式忽略 */ }
    }
    const d = q.get('d')
    if (d === '0' || d === '1') { state.day = Number(d); picked = true }
    const a = q.get('a')
    if (a && areasFor(state.prov).indexOf(a) >= 0) state.area = a
    /* 观测点模式：只给自己人看，用来核对机场预报分与 METAR 实况 */
    if (q.get('obs') === '1') state.obsMode = true
    /* 分享链接直接展开那个机位的详情 */
    const s = q.get('s')
    if (s) { state.shareSpot = s; state.openSpot = s }
  } catch {
    /* 忽略 */
  }

  try {
    localStorage.setItem('mspa:forecast:prov', state.prov)
  } catch { /* 忽略 */ }

  if (!picked) {
    const up = nextUpcoming()
    state.day = up.day
    state.kind = up.kind
  }
}

/* ---------- 分享 ---------- */
export function shareSpot(name: string): void {
  const row = state.rows.find((r) => r.spot.n === name)
  if (row) shareRow(row)
}

export function shareRow(r: Row): void {
  const base = location.href.split('?')[0].split('#')[0]
  const url = base + '?p=' + state.prov + '&d=' + state.day + '&k=' + state.kind +
              '&a=' + encodeURIComponent(r.spot.area) +
              '&s=' + encodeURIComponent(r.spot.n)
  const word = dayWord(state.day) + KINDS[state.kind].word
  const text = '【' + word + '】' + r.spot.n +
               ' 霞光指数 ' + r.score + '（' + r.grade.text + '）' +
               ' · ' + r.m.time + ' ' + KINDS[state.kind].word +
               '\n' + url
  copyText(text).then(
    () => toast('已复制，去群里发吧', { variant: 'forecast' }),
    () => toast('复制失败，请手动选中链接', { variant: 'forecast' })
  )
}
