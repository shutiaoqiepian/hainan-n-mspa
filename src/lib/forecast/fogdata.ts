/**
 * 雾卡在线双模式逐小时序列（只为当前选中机位拉一次，不随列表机位数放大）。
 * ============================================================
 * 为什么不直接用仓库里的静态缓存 data/forecast/*.json：
 *   1. 本地静态缓存的时效与预置字段有限（无 wind_direction_10m、无 975/950 细层）；
 *   2. 本地磁盘缓存可能已过期（如只覆盖到过去某一天，连目标日期都查不到）；
 *   3. 雾卡只挂在「当前选中机位详情」里（TipCards 全站仅 1 处传入 row），
 *      每次切机位只多拉 2 个小体量 Open-Meteo 请求（约几 KB～十几 KB），并做模块级缓存。
 * 若在线请求失败 / 超时 / 离线，调用方回退到 row.fogLocal（本地缓存序列），绝不显示假数据。
 *
 * 单位纪律：
 *   wind_speed_10m 上游 hourly_units 是 km/h，这里按 hourly_units 自动换算为 m/s（÷3.6）；
 *   气压层高度统一用 geopotential_height（海拔基准 ASL，米），与 DEM 地面海拔同一基准，
 *   严禁与「离地高度 AGL」混比（高原防 1000 hPa 地下外插层，fog.ts 内还会按 groundElev+5 再过滤一次）。
 */

import type { FogHourPoint } from './types'
import { loadSst } from './sst'

export interface FogOnlineSeries {
  points: FogHourPoint[]
  /** Open-Meteo 返回的格点海拔（DEM 静态表缺该点时的备选） */
  gridElev: number | null
  fetchedAt: number
  /** 主序列 ECMWF 未取到、仅靠 ICON 降级拼装（核心温湿取自 ICON；中云/高云/海温可能缺测） */
  degraded?: boolean
}

interface RawHourly {
  time?: string[]
  [k: string]: unknown
}

function arr(h: RawHourly | undefined, name: string): unknown[] | null {
  const a = h?.[name]
  return Array.isArray(a) ? a : null
}

function at(h: RawHourly | undefined, name: string, i: number): number | null {
  const a = arr(h, name)
  if (!a) return null
  const v = a[i]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 把上游风速按 hourly_units 统一换算成 m/s（km/h → ÷3.6；kt → ×0.514444） */
function windMps(h: RawHourly | undefined, units: Record<string, string> | undefined, name: string, i: number): number | null {
  const v = at(h, name, i)
  if (v == null) return null
  const u = units?.[name]
  if (u === 'km/h' || u === 'kmh' || u === 'kilometers_per_hour') return v / 3.6
  if (u === 'kn' || u === 'kt') return v * 0.514444
  return v
}

function parseLocalIsoMs(iso: string): number {
  const t = iso.length === 16 ? `${iso}:00` : iso
  return Date.parse(`${t}+08:00`)
}

function shiftDateStr(dateStr: string, days: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00+08:00`)
  const d = new Date(ms + days * 86400e3 + 8 * 3600e3)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface FetchBundle {
  timeMs: number[]
  hourly: RawHourly
  units: Record<string, string>
  gridElev: number | null
}

async function fetchModel(
  lat: number, lon: number, model: string, startDate: string, endDate: string, vars: string[], timeoutMs: number
): Promise<FetchBundle | null> {
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&start_date=${startDate}&end_date=${endDate}` +
    '&timezone=Asia%2FShanghai' +
    `&models=${encodeURIComponent(model)}` +
    `&hourly=${vars.join(',')}`

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    const j = (await res.json()) as {
      hourly?: RawHourly
      hourly_units?: Record<string, string>
      elevation?: number
    }
    if (!j.hourly || !Array.isArray(j.hourly.time) || !j.hourly.time.length) return null
    const timeMs = j.hourly.time.map(parseLocalIsoMs).filter((v) => Number.isFinite(v))
    if (!timeMs.length) return null
    return {
      timeMs,
      hourly: j.hourly,
      units: j.hourly_units || {},
      gridElev: typeof j.elevation === 'number' && Number.isFinite(j.elevation) ? j.elevation : null
    }
  } catch {
    return null
  }
}

/** 在序列里找精确时间戳对应的下标（模型整点网格一致，一般 1:1 对应） */
function indexOfTime(b: FetchBundle | null, ms: number): number {
  if (!b) return -1
  return b.timeMs.indexOf(ms)
}

const ECMWF_VARS = [
  'temperature_2m', 'dew_point_2m', 'relative_humidity_2m',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'wind_speed_10m', 'wind_direction_10m', 'precipitation',
  'relative_humidity_1000hPa', 'temperature_1000hPa', 'geopotential_height_1000hPa',
  'relative_humidity_925hPa', 'temperature_925hPa', 'geopotential_height_925hPa',
  'relative_humidity_850hPa', 'temperature_850hPa', 'geopotential_height_850hPa'
]

const ICON_VARS = [
  'temperature_2m', 'dew_point_2m', 'relative_humidity_2m', 'cloud_cover_low',
  /* 风向风速仅用于 ECMWF 失败时的降级兜底（正常路径不用 ICON 风） */
  'wind_speed_10m', 'wind_direction_10m',
  'relative_humidity_975hPa', 'geopotential_height_975hPa',
  'relative_humidity_950hPa', 'geopotential_height_950hPa'
]

async function fetchOnline(lat: number, lon: number, dateStr: string): Promise<FogOnlineSeries | null> {
  const prevDate = shiftDateStr(dateStr, -1)
  const [ecmwf, icon, sstRes] = await Promise.all([
    fetchModel(lat, lon, 'ecmwf_ifs025', prevDate, dateStr, ECMWF_VARS, 10000),
    fetchModel(lat, lon, 'icon_seamless', dateStr, dateStr, ICON_VARS, 10000),
    loadSst(lat, lon)
  ])

  // ECMWF 是主序列骨架；ECMWF 失败但 ICON 可用时也能降级出序列
  const spine: FetchBundle | null = ecmwf || icon
  if (!spine) return null

  const dayStartMs = Date.parse(`${dateStr}T00:00:00+08:00`)
  const points: FogHourPoint[] = []

  for (let h = 0; h < 13; h++) {
    const ms = dayStartMs + h * 3600e3
    const ie = indexOfTime(ecmwf, ms)
    const ii = indexOfTime(icon, ms)
    const iconT = at(icon?.hourly, 'temperature_2m', ii)
    const iconTd = at(icon?.hourly, 'dew_point_2m', ii)
    const iconD2m = iconT != null && iconTd != null ? Math.round((iconT - iconTd) * 10) / 10 : null
    // 本地小时 ISO 键（Marine 接口 timezone=Asia/Shanghai 返回同格式）
    const d = new Date(ms + 8 * 3600e3)
    const localIso =
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-` +
      `${String(d.getUTCDate()).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}:00`
    const sstIdx = sstRes.times.indexOf(localIso)
    const sstVal = sstIdx >= 0 && sstRes.hourly[sstIdx] != null ? sstRes.hourly[sstIdx] : null

    // 前 6 小时累计降水（用 ECMWF 序列时间轴回溯 6 小时，凌晨 00–05 点也能拿到跨日降水）
    let precipPrev6: number | null = null
    if (ecmwf && ie >= 0) {
      let sum = 0
      let any = false
      for (let k = Math.max(0, ie - 5); k <= ie; k++) {
        const pv = at(ecmwf.hourly, 'precipitation', k)
        if (pv != null) { sum += pv; any = true }
      }
      precipPrev6 = any ? Math.round(sum * 10) / 10 : null
    }

    // ECMWF 是主序列；ECMWF 缺某个字段（或整段失败）时，近地核心字段用 ICON 同小时补齐
    const iconRh = at(icon?.hourly, 'relative_humidity_2m', ii)
    const iconLowV = at(icon?.hourly, 'cloud_cover_low', ii)
    const p: FogHourPoint = {
      ms,
      t2m: at(ecmwf?.hourly, 'temperature_2m', ie) ?? iconT,
      td2m: at(ecmwf?.hourly, 'dew_point_2m', ie) ?? iconTd,
      rh2m: at(ecmwf?.hourly, 'relative_humidity_2m', ie) ?? iconRh,
      low: at(ecmwf?.hourly, 'cloud_cover_low', ie) ?? iconLowV,
      mid: at(ecmwf?.hourly, 'cloud_cover_mid', ie),
      high: at(ecmwf?.hourly, 'cloud_cover_high', ie),
      wind10: windMps(ecmwf?.hourly, ecmwf?.units, 'wind_speed_10m', ie) ?? windMps(icon?.hourly, icon?.units, 'wind_speed_10m', ii),
      windDir: at(ecmwf?.hourly, 'wind_direction_10m', ie) ?? at(icon?.hourly, 'wind_direction_10m', ii),
      precipMm: at(ecmwf?.hourly, 'precipitation', ie),
      precipPrev6,
      rh1000: at(ecmwf?.hourly, 'relative_humidity_1000hPa', ie),
      t1000: at(ecmwf?.hourly, 'temperature_1000hPa', ie),
      z1000: at(ecmwf?.hourly, 'geopotential_height_1000hPa', ie),
      rh925: at(ecmwf?.hourly, 'relative_humidity_925hPa', ie),
      t925: at(ecmwf?.hourly, 'temperature_925hPa', ie),
      z925: at(ecmwf?.hourly, 'geopotential_height_925hPa', ie),
      rh850: at(ecmwf?.hourly, 'relative_humidity_850hPa', ie),
      t850: at(ecmwf?.hourly, 'temperature_850hPa', ie),
      z850: at(ecmwf?.hourly, 'geopotential_height_850hPa', ie),
      rh975: at(icon?.hourly, 'relative_humidity_975hPa', ii),
      z975: at(icon?.hourly, 'geopotential_height_975hPa', ii),
      rh950: at(icon?.hourly, 'relative_humidity_950hPa', ii),
      z950: at(icon?.hourly, 'geopotential_height_950hPa', ii),
      iconD2m,
      iconRh,
      iconLow: iconLowV,
      sst: sstVal
    }

    points.push(p)
  }

  return {
    points,
    gridElev: ecmwf?.gridElev ?? icon?.gridElev ?? spine.gridElev,
    fetchedAt: Date.now(),
    degraded: !ecmwf
  }
}

const cache = new Map<string, { at: number; p: Promise<FogOnlineSeries | null> }>()

export function loadFogOnlineSeries(lat: number, lon: number, dateStr: string): Promise<FogOnlineSeries | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return Promise.resolve(null)
  }
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${dateStr}`
  const hit = cache.get(key)
  const now = Date.now()
  if (hit) {
    // 成功缓存 15 分钟；失败结果只缓存 60 秒（网络抖动恢复后快速自愈）
    if (now - hit.at < 15 * 60e3) return hit.p
    cache.delete(key)
  }
  const p = fetchOnline(lat, lon, dateStr).then(
    (r) => r,
    () => null
  )
  cache.set(key, { at: now, p })
  // 若是失败结果，1 分钟后允许重试（仅当缓存项仍是本次失败 Promise 时才删，防误删新结果）
  p.then((r) => {
    if (r === null) {
      const timer = setTimeout(() => {
        const h = cache.get(key)
        if (h && h.p === p) cache.delete(key)
      }, 60e3)
      ;(timer as unknown as { unref?: () => void }).unref?.()
    }
  })
  return p
}
