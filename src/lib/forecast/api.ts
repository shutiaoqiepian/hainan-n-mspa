import { KINDS, SCORE_MAX, aodBand, gradeRangeOf, levelOf } from '@/data/forecast/levels'
import { matchOtherTimes, matchPhenomena, type PhenoContext } from '@/data/forecast/phenomena'
import { ALL_MODELS, MODELS, MULTI_MODELS } from '@/data/forecast/models'
import { DETAIL_SPOT, dataFileFor, spotsFor } from '@/data/forecast/spots'
import { fetchStaticJson } from '@/lib/net/static-json'
import PROFILE_SPEC from '@/data/forecast/profile-vars.json'
import { cloudProfile, syntheticProfile } from './clouds'
import { conflictsOf, interpret } from './interpret'
import { MID_RH_LEVELS, midCanvasPlan } from './midcloud'
import type { MidEvaluation } from './midcloud'
import {
  airmass, clarityOf, clarityLabel, clamp, crepuscularOf, lclMeters, pillarOf, profileOf,
  rainbowHint, rainbowOf, scoreOf, scoreOfAt, vividLabel, vividnessOf
} from './scoring'
import { state } from './state'
import { faceMatch, sunPosition } from './sun'
import { localDateStr, nextUpdateMs, parseIso } from './time'
import type {
  CacheData, CloudLayer, DataQuality, DetailHour, FogHourPoint, HorizonCols, Interpretation, KindKey, Measure, MidLight, Phototip, RawData, RawPoint, RawSeries, Row, Spot, SpotDetail, StaticFile, SunPos, TimeScope
} from './types'

/* ---------- 工具 ---------- */

export function hourIndex(times: string[], isoTime: string): number {
  if (!times || !times.length || !isoTime) return -1
  const want = isoTime.slice(0, 13) + ':00'
  const i = times.indexOf(want)
  if (i >= 0) return i

  /* 退路：找最接近的一小时 */
  const target = new Date(isoTime).getTime()
  let best = -1
  let bestDiff = Infinity
  for (let k = 0; k < times.length; k++) {
    const d = Math.abs(new Date(times[k]).getTime() - target)
    if (d < bestDiff) { bestDiff = d; best = k }
  }
  return best
}

/* w.hourly.time 一定是字符串数组；缺失时当空数组（旧版会直接抛错） */
function hourTimes(w: RawPoint): string[] {
  const t = w.hourly?.time
  return Array.isArray(t) ? (t as string[]) : []
}

function addMin(t: string, delta: number): string {
  const p = String(t).split(':')
  const d = new Date(2000, 0, 1, Number(p[0]), Number(p[1]))
  d.setMinutes(d.getMinutes() + delta)
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2)
}

/** ms → 北京时间 HH:MM。
 *  ⚠ 不要用 `new Date(ms).getHours()`：那取的是**运行环境**时区，
 *  用户在海口以外的电脑上会看到错的「几点几分」。这里显式加 8 小时再走 UTC 方法。 */
function bjClock(ms: number): string {
  const d = new Date(ms + 8 * 3600 * 1000)
  return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2)
}

/* ---------- 坐标去重 ----------
   大坑：Open-Meteo 会先把坐标吸附到自己网格的中心点，**然后再去重**。
   海口市区那几个机位（观海台/假日海滩/西秀海滩/云洞/世纪大桥/白沙门）
   原始经纬度各不相同，但吸附后全落在 (20.00, 110.25) 同一格，
   于是接口只回一条、后面几位的数组里是空对象 —— 表现为「机位并行错位、
   有的机位永远没数据、有的机位显示的其实是别的机位的气象」。
   解决：请求只发**吸附后的唯一坐标**，响应再按坐标映射回机位。 */
let snapGrid = 0.03

export function snapKey(lat: number, lon: number): string {
  const g = snapGrid
  return (Math.round(lat / g) * g).toFixed(3) + ',' + (Math.round(lon / g) * g).toFixed(3)
}

/** 从实际返回值里学出吸附网格（0.05 / 0.0625 / 0.1 / 0.125 度），下次请求就按它去重 */
function learnGrid(points: RawPoint[]): void {
  const p0 = points[0]
  if (!p0 || typeof p0.latitude !== 'number') return
  for (const g of [0.05, 0.0625, 0.1, 0.125]) {
    const r = (p0.latitude as number) / g
    if (Math.abs(Math.abs(r) - Math.round(r)) < 1e-6) {
      snapGrid = g
      return
    }
  }
}

/** 建立「机位序号 → 响应数组下标」的映射。
    Open-Meteo 按各自模式的格点吸附后**去重**，回来的点数通常少于机位数，
    所以不能用「一一对应」，只能每个机位认领**离它最近**的那一条（允许多个机位共用）。 */
function bindGrid(points: RawPoint[], spots: Spot[]): number[] {
  learnGrid(points)

  const hasCoords = points.length > 0 && points.every((p) => typeof p.latitude === 'number')
  if (!hasCoords) return spots.map((_, i) => Math.min(i, points.length - 1))

  return spots.map((s) => {
    let best = 0
    let bestD = Infinity
    points.forEach((p, i) => {
      const d = Math.abs((p.latitude as number) - s.lat) + Math.abs((p.longitude as number) - s.lon)
      if (d < bestD) { bestD = d; best = i }
    })
    return best
  })
}

/* 请求里要带的唯一坐标（按第一次出现的顺序） */
function uniqueCoords(spots: Spot[]): Array<{ lat: number; lon: number }> {
  const seen = new Set<string>()
  const out: Array<{ lat: number; lon: number }> = []
  for (const s of spots) {
    const k = snapKey(s.lat, s.lon)
    if (seen.has(k)) continue
    seen.add(k)
    out.push({ lat: s.lat, lon: s.lon })
  }
  return out
}

/* ---------- 取数 ---------- */
export function buildUrl(host: string, params: string, models: string[] | null): string {
  const coords = uniqueCoords(spotsFor(state.prov))
  const lats = coords.map((c) => c.lat).join(',')
  const lons = coords.map((c) => c.lon).join(',')
  const m = models && models.length ? '&models=' + models.join(',') : ''
  /* forecast_days 必须与 tools/build-cache.mjs 的 TZ 保持一致（3 天）。
     2 天时，跨过午夜而缓存未更新的那段窗口里「明天」会没有数据。 */
  return host + '?latitude=' + lats + '&longitude=' + lons + '&' + params + m +
         '&timezone=Asia%2FShanghai&forecast_days=3'
}

export function modelsForRequest(): string[] {
  if (!state.model || state.model === 'multi') return ALL_MODELS
  return [state.model]
}

/** 多模式实际拿来做平均与分歧统计的三个（参考模式只展示、不计分） */
export function scoringModels(): string[] {
  if (!state.model || state.model === 'multi') return MULTI_MODELS
  return [state.model]
}

/* 单个模式取一个变量；只有一个模式时 Open-Meteo 返回不带后缀的键 */
export function fieldOf(
  hourly: Record<string, RawSeries> | undefined,
  base: string,
  mid: string,
  k: number
): number | null {
  if (!hourly) return null
  const a = hourly[base + '_' + mid] || hourly[base]
  if (!a) return null
  const v = a[k]
  return Number.isFinite(v) ? (v as number) : null
}

/* 带超时 + 重试：手机网络下偶发挂住，不能让页面一直转圈 */
export function fetchJson(url: string, tries = 2): Promise<unknown> {
  const ctl = new AbortController()
  const timer = setTimeout(() => {
    try { ctl.abort() } catch { /* 忽略 */ }
  }, 15000)

  function done(): void {
    clearTimeout(timer)
  }

  return fetch(url, { signal: ctl.signal })
    .then((r) => {
      done()
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.json()
    })
    .catch((err: unknown) => {
      done()
      if (tries > 1) return fetchJson(url, tries - 1)
      throw err
    })
}

/* 取某一小时的观测集合（多模式时取平均） */
export function measureAt(
  w: RawPoint,
  airObj: RawPoint | null | undefined,
  k: number,
  models?: string[]
): Measure {
  const mids = models || modelsForRequest()

  function avg(base: string): number | null {
    const vals: number[] = []
    for (let i = 0; i < mids.length; i++) {
      const v = fieldOf(w.hourly, base, mids[i], k)
      if (v != null) vals.push(v)
    }
    if (!vals.length) return null   /* 没数据 ≠ 0% 云 */
    return vals.reduce((a, b) => a + b, 0) / vals.length
  }

  /* 能见度：Open-Meteo 返回**米**（实测 16400），而全站判据都按**千米**写
     （晨雾 vis≤5、雾虹 vis≤2、绿闪 vis≥25、通透 ≥15、云隙光 ≥10）。
     2026-11-28 之前这里直接用米，导致「能见度 16400 km」这种荒谬值一路传到
     评分与界面：雾类判据永不成立、通透/光柱的能见度因子恒为 1。
     统一在数据入口换算成 km，判据与展示都不再各自猜单位。 */
  function avgVis(): number | null {
    const v = avg('visibility')
    return v == null ? null : v / 1000
  }

  /* AOD 缺测时填 0.2（气溶胶不清澈也不脏），但要记下来 ——
     否则「没数据」和「空气一般」在界面上长得一模一样。
     aodReal 保留原始值（缺测 = null），供影子分数与展示区分"默认值"和"实测"。 */
  const AOD_DEFAULT = 0.2
  let aod = AOD_DEFAULT
  let aodReal: number | null = null
  let aodMissing = true
  if (airObj && airObj.hourly && airObj.hourly.aerosol_optical_depth) {
    const v2 = airObj.hourly.aerosol_optical_depth[k]
    if (Number.isFinite(v2)) { aod = v2 as number; aodReal = v2 as number; aodMissing = false }
  }

  return {
    high: avg('cloud_cover_high'),
    mid: avg('cloud_cover_mid'),
    low: avg('cloud_cover_low'),
    rh: avg('relative_humidity_2m'),
    pop: avg('precipitation_probability'),
    t2m: avg('temperature_2m'),
    td2m: avg('dew_point_2m'),
    vis: avgVis(),
    aod: aod,
    aodReal: aodReal,
    aodMissing: aodMissing,
    /* 降水量（mm/小时）只在天气主数据里，剖面那份没有 */
    precipMm: avg('precipitation'),
      /* 10 m 风速：weather 主请求当前未请求该字段（通常返回 null），
       真正生效的值在下面从 ECMWF 剖面 pr 提取并按 m/s 换算（见 profWindMps）。 */
    wind10: avg('wind_speed_10m')
  }
}

/** 值是否可参与计算：排除 null / NaN / Infinity / 超出物理范围的值。
    （只判 `typeof === 'number'` 是不够的 —— NaN 也是 number，会一路传到分数上，
    页面上就会显示「NaN」。） */
export function validNumber(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  if (v < min || v > max) return null
  return v
}

/** 地平线遮挡系数（缺口 1）。
    看的是「太阳升起/落下那个方向」60 km 外的柱状云，而不是头顶的云。
    太阳高度贴近 0° 时，光线是横着穿过低层的：西边一排低云就能把整条光路挡掉，
    而头顶可能是晴的。返回 1 = 那个方向干净；越小越挡。
    旧缓存没有这个字段时返回 1，等于不启用。 */
export function horizonBlockOf(
  cols: HorizonCols | null | undefined,
  kind: KindKey,
  idx: number
): number {
  if (!cols) return 1
  const col = kind === 'sunrise' ? cols.east : cols.west
  if (!col || !col.hourly) return 1

  const pick = (name: string): number | null => {
    const a = col.hourly?.[name]
    if (!a) return null
    const v = a[idx]
    return Number.isFinite(v) ? (v as number) : null
  }

  const low = pick('cloud_cover_low')
  const mid = pick('cloud_cover_mid')

  let block = 1
  if (low != null) block -= 0.45 * clamp((low - 25) / 60, 0, 1)   /* 低云 25% 起扣，85% 扣满 0.45 */
  if (mid != null) block -= 0.15 * clamp((mid - 65) / 35, 0, 1)   /* 中云 65% 起扣，最多 0.15 */
  return clamp(block, 0.4, 1)
}

/** 关键字段完整度：把「天气不好」和「没有数据」分开。
    这几个字段任一缺测，scoreOf 都会用固定不利值兜底，
    所以缺得越多，分数越不可信，而不是「天气越差」。 */
export function qualityOf(m: Measure): DataQuality {
  const missing: string[] = []
  if (validNumber(m.high, 0, 100) == null) missing.push('高云量')
  if (validNumber(m.mid, 0, 100) == null) missing.push('中云量')
  if (validNumber(m.low, 0, 100) == null) missing.push('低云量')
  if (validNumber(m.rh, 0, 100) == null) missing.push('相对湿度')
  if (validNumber(m.pop, 0, 100) == null) missing.push('降水概率')
  if (m.aodMissing || validNumber(m.aod, 0, 5) == null) missing.push('气溶胶(AOD)')

  const total = 6
  const completeness = Math.round(100 * (total - missing.length) / total)
  const status: DataQuality['status'] =
    missing.length === 0 ? 'ok' : missing.length <= 2 ? 'partial' : 'poor'
  return { completeness, missing, status }
}


/* 把「唯一坐标响应」摊回该省机位；映射失败就退回按顺序 */
function remapBySpots(points: RawData | null, prov: string = state.prov): RawData | null {
  if (!points || !points.length) return null
  const spots = spotsFor(prov)
  const map = bindGrid(points, spots)
  return spots.map((_, i) => points[map[i]] || points[0])
}

/** 动态测出模式格点大小：看返回的坐标能对齐到哪一种网格（0.25 / 0.125 / 0.1 / 0.0625 / 0.05 度） */
const GRID_STEPS = [0.25, 0.125, 0.1, 0.0625, 0.05, 0.04]

function noteGrid(points: RawPoint[]): void {
  const lats = points.map((p) => p.latitude).filter((v): v is number => typeof v === 'number')
  const lons = points.map((p) => p.longitude).filter((v): v is number => typeof v === 'number')
  if (!lats.length) return

  const aligns = (v: number, g: number): boolean => {
    const r = v / g
    return Math.abs(r - Math.round(r)) < 0.02
  }

  let step = 0
  for (const g of GRID_STEPS) {
    if (lats.every((v) => aligns(v, g)) && lons.every((v) => aligns(v, g))) {
      step = g
      break
    }
  }

  if (!step) {
    /* 对不齐（只有一两个机位、或坐标被取整过）就不显示，别给错数字 */
    state.gridNote = ''
    return
  }
  state.gridNote = step.toFixed(step < 0.1 ? 3 : 2).replace(/0+$/, '').replace(/\.$/, '') +
    ' 度（≈' + Math.round(step * 111) + ' km）'
}

/* ---------- 一次取数的缓存 ---------- */
let CACHE: CacheData | null = null

/** 给离线工具（效果图 / 快照脚本）读原始 hourly 用；线上页面不调用 */
export function rawCache(): CacheData | null { return CACHE }
const CACHE_MS = 10 * 60 * 1000

/* 请求令牌：每次 load() 自增。快速连点省份/日期时，先发出去的那次
   可能在后面返回，把新省份的数据覆盖掉 —— 用令牌把过期响应丢掉。 */
let loadToken = 0

/** 切换模式时丢弃缓存（旧版直接 CACHE = null） */
export function clearCache(): void {
  CACHE = null
}

/* 一次取数，缓存起来：切换今天/明天/日出/日落不再重新请求 */
export function load(force = false): void {
  /* 缓存按省份分开：切到广东时必须重新取，不能拿海南的数据去算 */
  if (CACHE && (CACHE as CacheData & { prov?: string }).prov !== state.prov) CACHE = null

  if (!force && CACHE && Date.now() - CACHE.at < CACHE_MS) {
    compute(CACHE.weather, CACHE.air, CACHE.profs, CACHE.horizon)
    return
  }

  const token = ++loadToken

  if (!force && state.model === 'multi') {
    loadStatic(token)
    return
  }
  loadLive(token)
}

/* 静态缓存走统一取数（本站 → jsDelivr 镜像），原因见 lib/net/static-json.ts */
/* 优先读预生成的静态缓存（每 3 小时一次），读不到再现场请求 */
function loadStatic(token: number): void {
  state.loading = true
  state.error = null

  const prov = state.prov
  const file = dataFileFor(prov)
  /* 用浏览器 HTTP 缓存（_headers 里 /data/* 是 max-age=300）：
     5 分钟内重复打开不再发请求，超过 5 分钟浏览器自己带 If-None-Match 换 304。 */
  fetchStaticJson<StaticFile>(file)
    .then((j: StaticFile) => {
      if (token !== loadToken) return          /* 已经有更新的一次请求了 */
      if (!j || !j.weather || !j.weather.length) throw new Error('缓存为空')
      const at = j.generatedAt ? Date.parse(j.generatedAt) : NaN
      if (!isNaN(at) && Date.now() - at > 14 * 3600 * 1000) throw new Error('缓存过期')
      /* ★ 机位清单必须和下面几个数组逐行对齐。
         2026-11-01 之前缓存里没有 place，一旦机位表加了新机位而缓存还没重建，
         weather[] 就会整体错位一格 —— 而且**不会报错**，只是悄悄落到 weather[0]。
         现在长度对不上就当作缓存过期，回退到实时请求。 */
      const placeN = Array.isArray(j.place) ? j.place.length : -1
      if (placeN >= 0 && placeN !== j.weather.length) {
        throw new Error('缓存与机位表不同步（' + j.weather.length + ' 条数据 / ' + placeN + ' 个机位）')
      }

      noteGrid(j.weather)
      CACHE = {
        weather: remapBySpots(j.weather, prov) ?? [],
        air: remapBySpots(j.air ?? null, prov),
        profs: remapBySpots(j.prof ?? null, prov),
        /* 地平线柱在缓存文件里已按机位顺序排好，不需要再按坐标映射 */
        horizon: j.horizon ?? null,
        at: isNaN(at) ? Date.now() : at,
        fromStatic: true,
        prov: prov
      } as CacheData
      state.fromStatic = true
      compute(CACHE.weather, CACHE.air, CACHE.profs, CACHE.horizon)
    })
    .catch(() => {
      if (token !== loadToken) return
      state.fromStatic = false
      loadLive(token)
    })
}

function loadLive(token: number): void {
  state.fromStatic = false
  state.loading = true
  state.error = null

  const prov = state.prov
  const mids = modelsForRequest()

  const fUrl = buildUrl(
    'https://api.open-meteo.com/v1/forecast',
    'hourly=cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m,' +
    /* visibility：ECMWF 与 ICON 都不提供（实测 24/24 为 null），只有 GFS 有值。
       放在多模式天气请求里，avg() 会自然取到唯一有值的那个模型。 */
    'precipitation_probability,visibility&daily=sunrise,sunset',
    mids
  )

  const aUrl = buildUrl(
    'https://air-quality-api.open-meteo.com/v1/air-quality',
    'hourly=aerosol_optical_depth,pm2_5',
    null
  )

  /* 高空剖面只用 ECMWF：变量多，全模式取会太大。
     气压层变量是「云种识别」的原料（SunsetBot 大气截面图的同款思路）：
     925/850/700/600/500/300/200 hPa 的云量、湿度、温度、露点、位势高度。 */
  const pUrl = buildUrl(
    'https://api.open-meteo.com/v1/forecast',
    'hourly=' + PROFILE_VARS,
    ['ecmwf_ifs025']
  )

  Promise.all([
    fetchJson(fUrl),
    fetchJson(aUrl).catch(() => null),
    fetchJson(pUrl).catch(() => null)
  ]).then((res) => {
    if (token !== loadToken) return          /* 已经有更新的一次请求了 */
    let weather = res[0] as RawData | RawPoint
    const airRaw = res[1] as RawData | RawPoint | null
    const profRaw = res[2] as RawData | RawPoint | null

    /* 单点时返回对象，多点时返回数组 */
    if (!Array.isArray(weather)) weather = [weather]

    const air = airRaw ? (Array.isArray(airRaw) ? airRaw : [airRaw]) : null
    const profs = profRaw ? (Array.isArray(profRaw) ? profRaw : [profRaw]) : null

    noteGrid(weather)
    CACHE = {
      weather: remapBySpots(weather, prov) ?? [],
      air: remapBySpots(air, prov),
      profs: remapBySpots(profs, prov),
      /* 实时路径不抓地平线柱：显式置空，避免沿用上一次缓存的残余 */
      horizon: null,
      at: Date.now(),
      fromStatic: false,
      prov: prov
    } as CacheData
    compute(CACHE.weather, CACHE.air, CACHE.profs, CACHE.horizon)
  }).catch((e: unknown) => {
    if (token !== loadToken) return
    state.loading = false
    state.error = '取不到数据：' + (e instanceof Error && e.message ? e.message : '网络错误')
  })
}

/* 气压层变量清单：唯一来源是 src/data/forecast/profile-vars.json。
   以前 api.ts / clouds.ts / build-cache.mjs 各抄一份，加变量漏改一处就静默退化
   （见交接文档 10.2 章），2026-12-13 起三处共用同一份。 */
export const PROFILE_LEVELS: number[] = PROFILE_SPEC.levels

export const PROFILE_VARS = [
  ...PROFILE_SPEC.levels.flatMap((lv) => [
    'cloud_cover_' + lv + 'hPa',
    'relative_humidity_' + lv + 'hPa',
    'temperature_' + lv + 'hPa',
    'geopotential_height_' + lv + 'hPa'
  ]),
  ...PROFILE_SPEC.dewLevels.map((lv) => 'dew_point_' + lv + 'hPa'),
  /* 400 hPa RH：scoring.ts 的 profileOf() 一直读它，但以前没请求 → 永远 null，
     「高层有云」判据等于半失效。补上后该分支才真正生效。 */
  ...PROFILE_SPEC.extra
].join(',')

/* 剖面里的单点值：多模式时键名带后缀，优先取不带后缀的。
   允许传 null：没有剖面数据时直接返回 null，调用方不用到处写守卫。 */
function profField(pr: RawPoint | null | undefined, name: string, idx: number): number | null {
  const ph = pr?.hourly
  if (!ph) return null
  const a = ph[name] || ph[name + '_ecmwf_ifs025']
  if (!a) return null
  const v = a[idx]
  return Number.isFinite(v) ? (v as number) : null
}

/**
 * 从剖面取 10 m 风速并统一换算为 m/s。
 * 2026-12-31 查实重大单位 Bug：Open-Meteo `prof` 的 `wind_speed_10m` 单位是 km/h
 * （hourly_units.wind_speed_10m = "km/h"，默认单位就是 km/h），旧代码直接当 m/s 塞进 m.wind10，
 * 导致风速被放大 3.6 倍（2 m/s 微风被当成 7.2 m/s 大风），雾判据因此频繁误杀。
 * 已核实 m.wind10 全站只被雾卡与 fog.ts 消费，不进 scoreOf 主分，此处换算对霞光主分零影响。
 */
function profWindMps(pr: RawPoint | null | undefined, idx: number): number | null {
  const v = profField(pr, 'wind_speed_10m', idx)
  if (v == null || idx < 0) return null
  const u = pr?.hourly_units?.wind_speed_10m
  if (u === 'm/s' || u === 'ms') return v
  if (u === 'kn' || u === 'kt') return v * 0.514444
  return v / 3.6
}

/** 从本地缓存（pr 剖面 + w 多模式天气）惰性组装目标日 00–12 时的雾卡兜底序列（风速 m/s、湿度/云量取 ECMWF） */
function buildFogLocal(w: RawPoint, pr: RawPoint | null, targetDate: string): FogHourPoint[] {
  const tAxis: string[] = (pr?.hourly?.time as unknown as string[]) || (w?.hourly?.time as unknown as string[]) || []
  const wTimes: string[] = (w?.hourly?.time as unknown as string[]) || []
  if (!Array.isArray(tAxis) || !tAxis.length) return []
  /* w 与 pr 一般同为 forecast_days=3 同机位查询、时间轴逐点对齐；仍按时间字符串核对，
     对不上就查 w 自己的下标，避免两套时间轴错位时云量/湿度串行。 */
  const wIdxOf = (k: number, ts: string): number => {
    if (!wTimes.length) return -1
    if (wTimes[k] === ts) return k
    return wTimes.indexOf(ts)
  }
  const out: FogHourPoint[] = []
  for (let k = 0; k < tAxis.length; k++) {
    const ts = tAxis[k]
    if (typeof ts !== 'string' || ts.slice(0, 10) !== targetDate) continue
    const hh = Number(ts.slice(11, 13))
    if (!Number.isFinite(hh) || hh < 0 || hh > 12) continue
    const ms = Date.parse(ts.length === 16 ? ts + ':00+08:00' : ts + '+08:00')
    if (!Number.isFinite(ms)) continue
    const wk = wIdxOf(k, ts)
    let prev6: number | null = null
    if (pr) {
      let s = 0
      let any = false
      for (let j = Math.max(0, k - 5); j <= k; j++) {
        const pv = profField(pr, 'precipitation', j)
        if (pv != null) { s += pv; any = true }
      }
      prev6 = any ? Math.round(s * 10) / 10 : null
    }
    out.push({
      ms,
      t2m: profField(pr, 'temperature_2m', k),
      td2m: profField(pr, 'dew_point_2m', k),
      rh2m: fieldOf(w?.hourly, 'relative_humidity_2m', 'ecmwf_ifs025', wk),
      low: fieldOf(w?.hourly, 'cloud_cover_low', 'ecmwf_ifs025', wk),
      mid: fieldOf(w?.hourly, 'cloud_cover_mid', 'ecmwf_ifs025', wk),
      high: fieldOf(w?.hourly, 'cloud_cover_high', 'ecmwf_ifs025', wk),
      wind10: profWindMps(pr, k),
      /* PROFILE_VARS 当前未请求 wind_direction_10m，此处通常为 null；如实置空，
         fog.ts 会标注「风向缺测未核向岸夹角」，不伪造向岸风。若未来剖面/天气带风向会自动取到 */
      windDir: profField(pr, 'wind_direction_10m', k) ?? fieldOf(w?.hourly, 'wind_direction_10m', 'ecmwf_ifs025', wk),
      precipMm: profField(pr, 'precipitation', k),
      precipPrev6: prev6,
      rh1000: profField(pr, 'relative_humidity_1000hPa', k),
      t1000: profField(pr, 'temperature_1000hPa', k),
      z1000: profField(pr, 'geopotential_height_1000hPa', k),
      rh925: profField(pr, 'relative_humidity_925hPa', k),
      t925: profField(pr, 'temperature_925hPa', k),
      z925: profField(pr, 'geopotential_height_925hPa', k),
      rh850: profField(pr, 'relative_humidity_850hPa', k),
      t850: profField(pr, 'temperature_850hPa', k),
      z850: profField(pr, 'geopotential_height_850hPa', k),
      sst: null
    })
  }
  return out
}

/**
 * 该时次的 9 层气压云量（%）。
 * 用于影子分数判断「薄卷云 / 厚层云」，不影响线上评分。
 * 没有剖面数据时返回 null（不是空数组，避免被当成"9 层都没云"）。
 */
export function buildLevelCover(
  pr: RawPoint | null | undefined,
  idx: number
): Array<{ hPa: number; coverPct: number | null; heightM: number | null }> | null {
  if (!pr || !pr.hourly) return null
  const out: Array<{ hPa: number; coverPct: number | null; heightM: number | null }> = []
  for (const lv of PROFILE_LEVELS) {
    const c = profField(pr, 'cloud_cover_' + lv + 'hPa', idx)
    const h = profField(pr, 'geopotential_height_' + lv + 'hPa', idx)
    if (c == null && h == null) continue
    out.push({
      hPa: lv,
      /* 云量缺测就保留 null：影子分数会跳过这一层，而不是当 0% */
      coverPct: c == null ? null : c,
      heightM: h == null ? null : h
    })
  }
  return out.length ? out : null
}

/* 逐小时：目标时刻前后各 2 小时（趋势图 / 详情表用） */
function buildHours(
  w: RawPoint,
  air: RawPoint | null | undefined,
  idx: number,
  mids: string[],
  c0: Spot
): DetailHour[] {
  const times = hourTimes(w)
  const hours: DetailHour[] = []
  const start = Math.max(0, idx - 2)
  const end = Math.min(times.length - 1, idx + 2)

  for (let k = start; k <= end; k++) {
    const mm = measureAt(w, air, k, mids)
    const msK = Date.parse(times[k].slice(0, 16) + ':00+08:00')
    const sz = isNaN(msK) ? null : sunPosition(msK, c0.lat, c0.lon)
    const clarK = clarityOf(mm)
    const vivK = sz ? vividnessOf(mm, sz) : 0
    hours.push({
      t: times[k].slice(11, 16),
      high: mm.high,
      mid: mm.mid,
      low: mm.low,
      aod: mm.aod,
      pop: mm.pop,
      score: scoreOf(mm),
      sunEl: sz ? Math.round(sz.el * 10) / 10 : null,
      clarity: clarK,
      clarityLabel: clarityLabel(clarK),
      vivid: vivK,
      vividLabel: sz ? vividLabel(vivK) : '',
      aodName: aodBand(mm.aod).name
    })
  }
  return hours
}

/* 一个机位的完整详情：云种剖面 + 自动解读 + 可能天象 + 逐小时 */
function buildSpotDetail(o: {
  spot: Spot
  w: RawPoint
  air: RawPoint | null | undefined
  idx: number
  iso: string
  mids: string[]
  m: Measure
  sun: SunPos | null
  score: number
  spread: number
  faceOff: boolean
  /** 机位朝向与反日点的匹配度（0.55–1），反云隙光这类背向现象要用 */
  antiFace: number
  cape: number | null
  crep: number
  pillar: number
  clarity: number
  rainbow: number
  cbLow: number | null
  layers: CloudLayer[]
  sheets: ReturnType<typeof cloudProfile>['sheets']
  genusText: string
  profLabel: string
  profMod: number
  ecmwf?: { high: number | null; mid: number | null; low: number | null }
  grid?: string
}): SpotDetail {
  const p = parseIso(o.iso)
  const t = p.time

  /* 性能：interpret / tips / hourly 这三样只有「展开详情」和「生成名片」才用得到，
     列表里 169 个机位一个都用不上。以前每个机位都算一遍，
     等于每次刷新都白算 169 次 58 条天象匹配 + 169 张逐小时表。
     现在改成惰性求值 + 各自缓存，取值时机变了，算出来的结果完全一样。 */
  let itCache: Interpretation | null = null
  let tipsCache: Phototip[] | null = null
  let otherCache: Phototip[] | null = null
  let hoursCache: DetailHour[] | null = null

  /* 天象匹配的时段域：日出场景按 'dawn'（含「仅日出」的朝霞、云海），
     日落场景按 'lowSun'。两者都属于低太阳角，lowSun 词条在两边都显示。 */
  const nowScope: TimeScope = state.kind === 'sunrise' ? 'dawn' : 'lowSun'
  /* 上下文只建一份，tips 与 otherTips 共用 —— 两处各写一遍迟早会漂移 */
  const phenoCtx = (): PhenoContext => ({
    kind: state.kind,
    score: o.score,
    high: o.m.high ?? 0,
    mid: o.m.mid ?? 0,
    low: o.m.low ?? 0,
    aod: o.m.aod,
    pop: o.m.pop ?? 0,
    rh: o.m.rh,
    vis: o.m.vis,
    cape: o.cape,
    sunEl: o.sun ? o.sun.el : null,
    crep: o.crep,
    pillar: o.pillar,
    clarity: o.clarity,
    rainbow: o.rainbow,
    cloudBaseLow: o.cbLow,
    spread: o.spread,
    faceOff: o.faceOff,
    antiFace: o.antiFace,
    layers: o.layers,
    t2m: o.m.t2m,
    td2m: o.m.td2m
  })

  const detail: SpotDetail = {
    spot: o.spot,
    date: p.date,
    weekday: p.weekday,
    time: t,
    sunEl: o.sun ? Math.round(o.sun.el * 10) / 10 : null,
    sunAz: o.sun ? Math.round(o.sun.az) : null,
    golden: addMin(t, -30) + ' – ' + t,
    blue: addMin(t, 14) + ' – ' + addMin(t, 34),
    layers: o.layers,
    sheets: o.sheets,
    genusText: o.genusText,
    conflicts: o.ecmwf ? conflictsOf(o.m, o.ecmwf) : [],
    grid: o.grid ?? '',
    get interpret(): Interpretation {
      if (!itCache) {
        itCache = interpret({
          kind: state.kind,
          score: o.score,
          levelName: gradeRangeOf(o.score).text,
          m: o.m,
          sun: o.sun,
          spread: o.spread,
          faceOff: o.faceOff,
          face: o.spot.face,
          cloudBaseLow: o.cbLow,
          layers: o.layers,
          cape: o.cape,
          day: state.day,
          profileLabel: o.profLabel,
          profileMod: o.profMod
        })
      }
      return itCache
    },
    get tips(): Phototip[] {
      if (!tipsCache) tipsCache = matchPhenomena(phenoCtx(), nowScope)
      return tipsCache
    },
    get otherTips(): Phototip[] {
      if (!otherCache) {
        /* 「其它时段」不能借日落时刻的上下文：白天冰晶词条要求太阳高度 15–32°，
           而本页 iso 是日落时刻（el≈0），照原样判一条都命中不了。
           这里取代表小时重建上下文：白天两个（最接近 30° 的晕族时次 + 当天太阳最高的时次），
           夜间取最接近 -15° 的。极端高纬冬季可能整日没有 el≥10° 的小时，那就返回空，不硬凑。 */
        const tm = hourTimes(o.w)
        const eventDate = o.iso.slice(0, 10)
        const ctxFor = (lo: number, hi: number, target: number, sameDay = false): PhenoContext | null => {
          let best = -1
          let bestD = Infinity
          let bestSun: SunPos | null = null
          for (let k = 0; k < tm.length; k++) {
            if (sameDay && tm[k].slice(0, 10) !== eventDate) continue
            const ms = Date.parse(tm[k] + ':00+08:00')
            if (isNaN(ms)) continue
            const sp = sunPosition(ms, o.spot.lat, o.spot.lon)
            if (!sp || sp.el < lo || sp.el > hi) continue
            const d = Math.abs(sp.el - target)
            if (d < bestD) { bestD = d; best = k; bestSun = sp }
          }
          if (best < 0 || !bestSun) return null
          const mk = best === o.idx ? o.m : measureAt(o.w, o.air, best, o.mids)
          /* 2027-01-01：这里以前把 phenoCtx() 的 layers / crep / pillar / clarity / rainbow
             原样带过来，那些是**日落时刻**的值。其它时次的白天晕族、夜间月华会拿日落的云属
             （layers）去判当天 10–15 时的云，属误判。该时次没有剖面数据，layers 置空，
             让 highGenus 退回「高云量 ≥30% 记作卷云」的代理；派生分也按该时次重算。 */
          return {
            ...phenoCtx(),
            high: mk.high ?? 0,
            mid: mk.mid ?? 0,
            low: mk.low ?? 0,
            aod: mk.aod,
            pop: mk.pop ?? 0,
            rh: mk.rh,
            vis: mk.vis,
            sunEl: bestSun.el,
            cloudBaseLow: lclMeters(mk.t2m, mk.td2m),
            layers: [],
            clarity: clarityOf(mk),
            crep: crepuscularOf(mk, bestSun),
            pillar: pillarOf(mk, bestSun, []),
            rainbow: 0
          }
        }
        /* 2027-01-01：白天词条按太阳高度分两个代表时刻：
           · 晕族（环天顶弧 15–32°、幻日 5–30°、46° 晕 10–55°）取最接近 30° 的整点；
           · 环地平弧要 el ≥ 58°，只有当天太阳最高的整点才可能满足，单独再取一个
             （限事件当天日期：hourly 跨 3 天，不限会把明天的正午算成「今天其它时段」）。
           两个上下文一起交给 matchOtherTimes，同一词条取较强的一次命中。 */
        const dayCtx = ctxFor(10, 55, 30)
        const dayPeakCtx = ctxFor(10, 90, 90, true)
        const nightCtx = ctxFor(-45, -6, -15)
        const dayCtxs = [dayCtx, dayPeakCtx].filter((x): x is PhenoContext => x != null)
        otherCache = [
          ...matchOtherTimes(dayCtxs, 'day'),
          ...(nightCtx ? matchOtherTimes(nightCtx, 'night') : [])
        ]
      }
      return otherCache
    },
    get hourly(): DetailHour[] {
      if (!hoursCache) hoursCache = buildHours(o.w, o.air, o.idx, o.mids, o.spot)
      return hoursCache
    }
  }

  return detail
}

function compute(weather: RawData, air: RawData | null, profs: RawData | null, horizon?: Array<HorizonCols | null> | null): void {
  state.detail = null
  const cfg = KINDS[state.kind]
  const rows: Row[] = []
  /* mids：计分用的模型（3 个）；allMids：请求下来的全部模型（8 个），
     多的那 5 个只用来展示「各家怎么看」，不参与平均与分歧 */
  const mids = scoringModels()
  const allMids = modelsForRequest()

  const spots = spotsFor(state.prov)
  /* 缓存是按「建缓存那一刻的 spots.json 顺序」存 weather[] 的，索引必须一一对齐。
     spots.json 加了机位但缓存没重跑时，多出来的点会静默退回 weather[0]
     （= 海口西海岸的天气），这种错最难发现，所以显式报一句。 */
  if (Array.isArray(weather) && weather.length && weather.length !== spots.length) {
    console.warn('[forecast] 缓存与机位数量不一致：缓存 ' + weather.length + ' 个点，机位表 ' +
      spots.length + ' 个。多出来的机位会拿到 weather[0] 的数据，请重跑 tools/build-cache.mjs。')
  }

  spots.forEach((spot, i) => {
    const w = weather[i] || weather[0]
    if (!w) return

    /* 多模式时 daily 也会带模式后缀，取第一个有的 */
    let dayList: RawSeries | null = null
    if (w.daily) {
      dayList = w.daily[cfg.key + '_' + mids[0]] || w.daily[cfg.key] || null
      if (!dayList) {
        for (let mi = 0; mi < mids.length; mi++) {
          if (w.daily[cfg.key + '_' + mids[mi]]) { dayList = w.daily[cfg.key + '_' + mids[mi]]; break }
        }
      }
    }
    if (!dayList) return

    /* ★ 目标日期必须按「日历上是不是今天」选，不能直接按下标。
       缓存每天 4 次生成，daily 数组的下标 0 是**生成那天**，不是今天：
         UTC 10-30 19:42 生成的缓存 → daily = [10-31, 11-01]
         到了本地 11-01 00:20，下标 0 仍然是 10-31 —— 「今天」显示成昨天。
       所以先把「已经过去的日期」剔掉，让下标 0 重新对到今天的窗口：
         day=0 → 列表里第一个 ≥ 今天的那天
         day=1 → 往后数第二天
       这样即使缓存跨了天（只剩今天+明天两格）、或者刚好没覆盖到后天，
       也不会把「明天」错显示成「今天」。 */
    const wantDay = localDateStr(0)
    const future = (dayList as unknown as string[]).filter((d) => String(d).slice(0, 10) >= wantDay)
    const pool = future.length ? future : (dayList as unknown as string[])
    const iso = String(pool[Math.min(state.day, pool.length - 1)])
    const times = hourTimes(w)
    const idx = hourIndex(times, iso)
    if (idx < 0) return

    const airObj = air && air[i] ? air[i] : null
    const pr = profs && profs[i] ? profs[i] : null

    const m = measureAt(w, airObj, idx, mids)
    m.time = iso.slice(11, 16)

    /* 温度、露点、能见度只从 ECMWF 剖面取（避免多模式请求过大） */
    if (pr && pr.hourly) {
      m.t2m = profField(pr, 'temperature_2m', idx)
      m.td2m = profField(pr, 'dew_point_2m', idx)
      /* 能见度：优先用剖面值（若将来 ECMWF 支持），否则保留上面多模式取到的 GFS 值。
         ⚠️ 2026-11-28 之前这里是无条件覆盖，而 ECMWF 的 visibility 恒为 null
         （实测 24/24），于是把天气请求里唯一有效的值抹成 null，能见度长期是死分支。
         2027-01-01 起晨雾/雾虹词条已改用 ECMWF 露点差，不再依赖 vis；
         interpret 的能见度提示与通透/云隙光/日柱等光学指数仍读它作旁证（不进 scoreOf 主分）。
         单位：接口是米，全站按 km，故除以 1000。 */
      const visProf = profField(pr, 'visibility', idx)
      if (visProf != null) m.vis = visProf / 1000
      /* 10 m 风速也只在剖面里有（多模式那份 weather 里没有这个字段）。
         雾判据要用它，所以必须在这里覆盖，否则永远是 null。
         2026-11-05 实测：`prof[].hourly.wind_speed_10m` 有值（42/72 小时非空）。 */
      m.wind10 = profWindMps(pr, idx)
    }

    /* ---- 剖面里的几个标量 + 云底（提前到这里：中云「云底照亮」窗口要用到）---- */
    let cape: number | null = null
    let z850: number | null = null
    let t850: number | null = null
    let td850: number | null = null
    if (pr && pr.hourly) {
      cape = profField(pr, 'cape', idx)
      z850 = profField(pr, 'geopotential_height_850hPa', idx)
      t850 = profField(pr, 'temperature_850hPa', idx)
      td850 = profField(pr, 'dew_point_850hPa', idx)
    }

    /* 云底：地面 LCL 当中低云底；850hPa 层推中层云底 */
    const cbLow = lclMeters(m.t2m, m.td2m)
    let cbMid: number | null = null
    if (z850 != null && t850 != null && td850 != null) {
      const lcl850 = lclMeters(t850, td850)
      cbMid = lcl850 != null ? Math.round(z850 - lcl850) : null
    }

    /* 太阳位置与机位朝向。
       以前评分用整点、详情用精确日落时刻，两处方位最多差 30 分钟，
       行内「太阳方位」和详情面板会打架。现在统一用精确时刻。 */
    let sun: SunPos | null = null
    let face = 1
    const ms = Date.parse(iso + (iso.length === 16 ? ':00' : '') + '+08:00')
    if (!isNaN(ms)) sun = sunPosition(ms, spot.lat, spot.lon)
    if (sun) face = faceMatch(spot, sun.az)

    const sunExact: SunPos | null = sun

    /* ---------- 中云「云底照亮」几何（2026-11-05 新增）----------
       云底被低角度阳光从下方照亮的窗口长度 = θ / 太阳下沉速率，
       θ = arccos(R/(R+h)) 是该云底高度的地球阴影角（见 baselit.ts 的推导与表）。
       窗口长度只用来给「中云补画布」打折：现象越短暂，小时级模式数据越担保不了它。
       另外它直接告诉用户「几点到几点」，这是摄影上最实用的一个数。 */
    const midBaseM = ((): number | null => {
      /* 优先级：850 hPa 的 LCL 推算 → 但只有落进中云高度带才认；
         否则用 700 hPa 位势高度（中云的标准层，约 3.1 km）。 */
      if (cbMid != null && cbMid >= 2000 && cbMid <= 6000) return cbMid
      const z700 = profField(pr, 'geopotential_height_700hPa', idx)
      if (z700 != null) return clamp(Math.round(z700), 1500, 6000)
      if (cbMid != null) return clamp(cbMid, 1500, 6000)
      return null
    })()

    const midPlan = midCanvasPlan({
      eventMs: ms,
      lat: spot.lat,
      lon: spot.lon,
      kind: state.kind,
      midBaseM: midBaseM
    })
    const midLit = midPlan.window

    /** 某小时 700/600/500 hPa 里最大的相对湿度（缺测为 null） */
    const midRhAt = (k: number): number | null => {
      let best: number | null = null
      for (const lv of MID_RH_LEVELS) {
        const v = profField(pr, 'relative_humidity_' + lv + 'hPa', k)
        if (v != null && Number.isFinite(v) && (best == null || v > best)) best = v
      }
      return best
    }

    /* 每个模式各算一遍：平均值当结果，标准差当“可信度” */
    let perModelScores: number[] = []
    mids.forEach((mid) => {
      const mm = measureAt(w, airObj, idx, [mid])
      if (mm.high == null) return          /* 这个模式没给数据，不参与统计 */
      perModelScores.push(scoreOf(mm))
    })
    if (!perModelScores.length) perModelScores = [scoreOf(m)]

    const mean = perModelScores.reduce((a, b) => a + b, 0) / perModelScores.length
    const variance = perModelScores.reduce((a, b) => a + (b - mean) * (b - mean), 0) / perModelScores.length
    const spread = Math.round(Math.sqrt(variance))

    /* ---------- 逐小时评分（带物理修正）----------
       每个小时用**它自己的太阳高度**去算斜程气溶胶 —— 日落前后太阳高度从 +12° 掉到 −5°，
       光程差两倍以上，用同一个 AOD 值算这三小时是不对的。
       另外两小时内停过雨、现在不再下、而 pop 仍然报得很高时，给一点点回补
       （原实现只看 pop，雨停了还会继续按坏天气罚）。 */
    const hourSunEl = (k: number): number | null => {
      const t = times[k]
      if (!t) return null
      const kms = Date.parse(t.length === 16 ? t + ':00+08:00' : t + '+08:00')
      return isNaN(kms) ? null : sunPosition(kms, spot.lat, spot.lon).el
    }

    const precipAt = (k: number): number | null =>
      pr && pr.hourly && k >= 0 ? profField(pr, 'precipitation', k) : null

    /* 缺口 1：太阳方向的上游柱；旧缓存没有该字段时为 1（不启用） */
    const horizonBlock = horizon && horizon[i] ? horizonBlockOf(horizon[i], state.kind, idx) : 1

    const hourScoreCache = new Map<number, number>()
    /* 基准取窗口内三个小时的平均光程：整个窗口平均下来不改变分数水平，
       只调整小时之间的相对大小（太阳高时气溶胶影响小，太阳低时影响大）。 */
    const winMasses = [idx - 1, idx, idx + 1]
      .map((k) => {
        const e = hourSunEl(k)
        return e == null ? null : airmass(e)
      })
      .filter((v): v is number => v != null)
    const refMass = winMasses.length
      ? winMasses.reduce((a, b) => a + b, 0) / winMasses.length
      : null

    /* 目标时刻的两个修正系数（只记录，不改变计算）——影子分数要用同一口径 */
    let obsRelief = 0

    /* ---------- 中云补画布（C 方案 + B 的保守）----------
       同一个机位的三个小时，中云量、湿度、降水、云种各不相同，所以要逐小时算。
       抬升量 0 表示「不补」——此时不传 midLift，评分与历史口径逐位一致。 */
    const midEvalCache = new Map<number, MidEvaluation>()

    const midEvalAt = (k: number, mm: Measure): MidEvaluation => {
      let ev = midEvalCache.get(k)
      if (!ev) {
        ev = midPlan.evaluate({
          mid: mm.mid,
          rhMid: midRhAt(k),
          precipMm: precipAt(k),
          pop: mm.pop
        })
        midEvalCache.set(k, ev)
      }
      return ev
    }

    const hourScore = (k: number): number => {
      const hit = hourScoreCache.get(k)
      if (hit != null) return hit

      const mm = measureAt(w, airObj, k, mids)
      let relief = 0
      const now = precipAt(k)
      const prev = precipAt(k - 1)
      if (now != null && prev != null && now <= 0.1 && prev >= 0.3 && (mm.pop ?? 0) >= 50) {
        relief = 1      /* 刚停雨 + 概率还高 → 把被 pop 压掉的分数找回一点 */
      }
      if (k === idx) obsRelief = relief
      const v = scoreOfAt(mm, {
        sunEl: hourSunEl(k),
        aodRefMass: refMass,
        horizonBlock,
        rainRelief: relief,
        midLift: midEvalAt(k, mm).lift
      })
      hourScoreCache.set(k, v)
      return v
    }

    const rawAt = (k: number): number => {
      if (k < 0 || k >= times.length) return hourScore(idx)
      return hourScore(k)
    }

    /* 每个时刻的「局部平滑值」= 0.25·前一小时 + 0.5·本小时 + 0.25·后一小时 */
    const smoothedAt = (k: number): number =>
      0.25 * rawAt(k - 1) + 0.5 * rawAt(k) + 0.25 * rawAt(k + 1)

    /* ---------- 峰值窗口 ----------
       主分数仍然报「日出/日落正点」这个时刻（与历史分数可比、也不虚高）。
       额外再找一次「正点前后各一小时」里平滑值最高的那个小时，
       作为「更值得蹲的时刻」单独展示：
         · 平稳天气下两者相同，不显示；
         · 连续两三小时都不错时，峰值会明显高于正点，提示用户晚/早半小时出发。
       不拿峰值当主分数，是因为它一定会 ≥ 正点值，会整体抬高全站分数。 */
    const cand = [smoothedAt(idx - 1), smoothedAt(idx), smoothedAt(idx + 1)]
    const peakVal = Math.max(...cand)
    const peakIdx = idx - 1 + cand.indexOf(peakVal)
    const peakTime = times[peakIdx] ? times[peakIdx].slice(11, 16) : (m.time || '')

    /* 高空湿度剖面（旧口径，保留以便和历史分数对比） */
    const prof = profileOf(pr, idx)

    /* 把「正点评分」和「窗口峰值」走同一串折扣，保证两者口径一致 */
    function finish(v: number): number {
      let s = v
      /* 模式分歧越大，分数越不可信 → 直接打折（最多扣 28%） */
      if (mids.length > 1) s = s * (1 - Math.min(0.28, spread / 55))
      /* 朝向匹配 */
      if (sun) s = Math.round(s * face)
      /* 高空湿度剖面 */
      if (prof) s = clamp(Math.round(s * prof.mod), 0, 100)
      /* 时效折扣 */
      if (state.day === 1) s = Math.round(s * 0.95)
      return clamp(s, 0, SCORE_MAX)
    }

    const baseScore = smoothedAt(idx)
    const score = finish(baseScore)
    const peakScore = finish(peakVal)

    /* ---- 其它几种“值得跑”的条件 ---- */
    const pop = m.pop ?? 0
    const rainNear = rainbowHint(spot, times, idx, prof, (k) => measureAt(w, null, k, mids).pop)
    const clarity = clarityOf(m)
    /* 彩虹要太阳高度 3°–42°（最好 15°–35°）。本刀的 iso 是日落时刻（el≈0），
       直接拿 sun 去算 rainbowOf 恒等于 0 —— 决策卡的「彩虹窗口」一直在空转。
       改为向前回溯到当天最接近 el=25° 的整点，用那个时次的云雨与太阳位置评估。
       （彩虹是白天的现象，本来就该按白天的太阳高度判。） */
    let rainbow = 0
    let rainbowTime = ''
    {
      let bestK = -1
      let bestD = Infinity
      for (let k = 0; k <= idx; k++) {
        const ms = Date.parse(times[k] + ':00+08:00')
        if (isNaN(ms)) continue
        const sp = sunPosition(ms, spot.lat, spot.lon)
        if (!sp || sp.el < 6 || sp.el > 42) continue
        const d = Math.abs(sp.el - 25)
        if (d < bestD) { bestD = d; bestK = k }
      }
      if (bestK >= 0) {
        rainbowTime = times[bestK].slice(11, 16)
        const ms = Date.parse(times[bestK] + ':00+08:00')
        const sp = sunPosition(ms, spot.lat, spot.lon)
        const mk = bestK === idx ? m : measureAt(w, airObj, bestK, mids)
        const capeK = pr ? profField(pr, 'cape', bestK) : null
        if (sp) rainbow = rainbowOf(mk, sp, capeK ?? cape, rainNear)
      }
    }

    /* 云层剖面与云种（SunsetBot 大气截面图的同款思路） */
    const prof2 = cloudProfile(pr, idx, { pop, cape, sunEl: sun ? sun.el : null })
    let layers = prof2.layers
    let sheets = prof2.sheets
    let genusText = prof2.genusText
    if (!layers.length) {
      const syn = syntheticProfile(m, pr, idx, cape, pop)
      layers = syn.layers
      sheets = syn.sheets
      genusText = syn.genusText
    }

    /* ---------- 中云「云底照亮」结果（给界面，也记录进了评分的那个抬升量）---------- */
    const obsMid = midEvalAt(idx, m)
    const obsMidOp = obsMid.opacity
    /* 高云超过 55%（fHigh 的甜区起点）时，scoreOfAt 里那道闸会让 lift 不起作用。
       这里把「没起作用」如实记成 0，否则界面会写「已计入评分」但分数其实一点没动。 */
    const obsMidLift = m.high != null && Number.isFinite(m.high) && m.high <= 55 ? obsMid.lift : 0
    const midLight: MidLight | undefined = midBaseM == null && obsMidOp.key === 'clear'
      ? undefined
      : {
          baseM: midBaseM,
          shadowAngleDeg: midLit ? Math.round(midLit.shadowAngleDeg * 100) / 100 : null,
          litFrom: midLit ? bjClock(midLit.startMs) : null,
          litTo: midLit ? bjClock(midLit.endMs) : null,
          litMinutes: midLit ? midLit.minutes : null,
          genus: obsMidOp.label,
          translucency: obsMidOp.translucency,
          lift: Math.round(obsMidLift * 100) / 100,
          why: obsMidOp.why
        }

    /* 光柱与云隙光分开算（用精确时刻的太阳高度） */
    const crep = crepuscularOf(m, sunExact, { face, cloudBase: cbLow })
    const pillar = pillarOf(m, sunExact, layers)
    const faceOff = face < 0.85
    /* 反日点方向的朝向匹配度：把「太阳方位 +180°」当成一个虚拟太阳再算一次 faceMatch。
       反云隙光的几何前提是真的背对太阳，faceOff（偏离太阳 >37°）判不了这件事。 */
    const antiFace = sunExact ? faceMatch(spot, (sunExact.az + 180) % 360) : 0.55

    /* ECMWF 单模式的三档云量：云种剖面就是用这套，和上面的平均值对照用 */
    const ecmM = mids.length > 1 ? measureAt(w, airObj, idx, ['ecmwf_ifs025']) : null

    /* 每个模式自己一份「粗分」：只把逐层云量换成该模式的，其它量共用。
       用来在界面上摊开「各家怎么看」——比只给一个平均值有信息量得多。
       务必标清它是粗分：差异只来自云量，不是完整的单模式预报。 */
    const perModel = allMids.map((mid) => {
      const mm = measureAt(w, airObj, idx, [mid])
      const ok = mm.high != null || mm.mid != null || mm.low != null
      const md = MODELS.find((x) => x.id === mid)
      return {
        id: mid,
        name: md ? md.name : mid,
        tag: md ? md.tag : '',
        ok: ok,
        high: mm.high,
        mid: mm.mid,
        low: mm.low,
        score: ok ? scoreOf(mm) : null
      }
    })

    /* 鲜亮度峰值：窗口内最鲜艳的那一小时。
       和上面的「峰值窗口」是两个不同判断 —— 后者看分数，前者看颜色。 */
    let vividBest = { t: '', sunEl: null as number | null, v: 0, label: '', aod: m.aod }
    for (let k = Math.max(0, idx - 1); k <= Math.min(times.length - 1, idx + 1); k++) {
      const e = hourSunEl(k)
      if (e == null) continue
      const mm = measureAt(w, airObj, k, mids)
      const v = vividnessOf(mm, { el: e, az: 0 })
      if (v > vividBest.v) {
        vividBest = {
          t: times[k].slice(11, 16),
          sunEl: Math.round(e * 10) / 10,
          v: v,
          label: vividLabel(v),
          aod: mm.aod
        }
      }
    }

    const gridText = typeof w.latitude === 'number' && typeof w.longitude === 'number'
      ? (w.latitude as number).toFixed(2) + '°N, ' + (w.longitude as number).toFixed(2) + '°E'
      : ''

    const detail = buildSpotDetail({
      spot, w, air: airObj, idx, iso, mids, m, sun: sunExact, score, spread, faceOff, antiFace,
      cape, crep, pillar, clarity, rainbow, cbLow, layers, sheets, genusText,
      profLabel: prof ? prof.label : '', profMod: prof ? prof.mod : 1,
      ecmwf: ecmM ? { high: ecmM.high, mid: ecmM.mid, low: ecmM.low } : undefined,
      grid: gridText
    })

    if (spot.n === DETAIL_SPOT) state.detail = detail

    /* 逐层「会被染成什么色」：用同一套 vividnessOf 口径的色相部分，
       只把「有没有云」换成这一层自己的云量。
       这样横条颜色和顶部「鲜亮度 75 橙金」说的是同一件事，不是另起一套标准。

       ★ 只有「会被照亮」的层才给色相。照不亮的层（太厚/太低）染不出颜色，
         给它一个假颜色会让人以为这层也能出霞——所以那几层返回「无」，
         界面上画成暗色小点。

       ★ 2026-10-25 修：云种剖面只看 ECMWF 单模式的逐层云量，
         所以经常出现「8 层全是无云 / 全照不亮」，但六格里的高云却有 74%。
         原因是计分用的三层云量是多模式平均，ECMWF 恰好报 0。
         这里加两条兜底，避免剖面条在明明有画布时一条都不亮：
           ① 「照不亮」只由云种判定给出；ECMWF 云量足够（≥15%）且本层湿度不像
              厚云（<88%）时，按可被照亮处理（多模式平均说有云，就该有这层）；
           ② 八层全无云、但多模式平均的高/中云量 ≥15% 时，把这些云量挂到
              对应高度段（中云→850/700、高云→500/300/200），让剖面至少画出来。 */
    const levelsRaw = layers.map((l) => l.level)
    const litSet = new Set(layers.filter((l) => l.lit).map((l) => l.level))
    /* ★ 挂起决定（全仓搜「挂起决定」）—— profile-data-source
       下面这段是补丁，不是正解：它让「剖面」和「六格」在模式分歧大时至少
       不自相矛盾，但剖面底层仍然是 ECMWF 单模式、计分仍是三家平均。
       要不要把剖面也改成多模式平均，等 A 级校验样本说话（约 2026-11-25）。
       台账：tools/todo.mjs　说明：交接文档 26.5 */
    const anyCover = layers.some((l) => l.cover >= 8)
    const multiHigh = m.high ?? 0
    const multiMid = m.mid ?? 0

    if (!anyCover && (multiHigh >= 15 || multiMid >= 15)) {
      for (const l of layers) {
        const seg = l.height >= 6000 ? 'high' : l.height >= 2000 ? 'mid' : 'low'
        const v = seg === 'high' ? multiHigh : seg === 'mid' ? multiMid : 0
        if (v >= 15) {
          l.cover = Math.round(v)
          if (l.code === '--') {
            l.code = seg === 'high' ? 'Ci' : 'Ac'
            l.genus = seg === 'high' ? '高云（多模式补）' : '中云（多模式补）'
            /* 只补「有云」这个事实，不假装知道具体云属：原代码写死卷云/高积云
               却没改 note，结果页面上同时出现「高云 74%」「卷云」「基本无云」三句打架的话。 */
            l.note = '多模式平均' + (seg === 'high' ? '高' : '中') +
              '云 ' + v + '%，ECMWF 气压层未报云，按多模式结果补入；具体云属未判'
            l.base = l.height
            l.top = l.height + (seg === 'high' ? 900 : 600)
            l.lit = true
          }
        }
      }
    }

    const hueByLevel = new Map<number, string>()
    for (const l of layers) {
      if (l.cover < 4) { hueByLevel.set(l.level, '无'); continue }
      const reachable = litSet.has(l.level) || (l.cover >= 15 && l.rh < 88)
      if (!reachable) { hueByLevel.set(l.level, '无'); continue }
      hueByLevel.set(l.level, vividLabel(vividnessOf({ ...m, high: l.cover, mid: 0, low: 0 }, sunExact)))
    }
    void levelsRaw

    let fogLocalCache: FogHourPoint[] | null = null
    rows.push({
      spot: spot,
      m: m,
      score: score,
      rawScore: scoreOf(m),
      /* 线上评分实际用到的修正系数（只读观察值，不参与计算；影子分数用它对齐基线） */
      horizonBlock,
      rainRelief: obsRelief,
      aodRefMass: refMass,
      /* 逐层云量（来自剖面请求，ECMWF 单模式）。只在有剖面数据时给，缺测保持 null，
         绝不把"没有这一层"写成 0% —— 影子分数的垂直连续性判断依赖这个区分。 */
      levelCover: buildLevelCover(pr, idx),
      midLight: midLight,
      quality: qualityOf(m),
      peakScore: peakScore,
      peakTime: peakTime,
      vivid: vividnessOf(m, sunExact),
      vividLabel: vividLabel(vividnessOf(m, sunExact)),
      vividPeak: vividBest.v,
      vividPeakTime: vividBest.t,
      vividPeakLabel: vividBest.label,
      perModel: perModel,
      level: levelOf(score),
      grade: gradeRangeOf(score),
      aodName: aodBand(m.aod).name,
      profLabel: prof ? prof.label : '',
      hues: layers.map((l) => hueByLevel.get(l.level) ?? '无'),
      rainbow: rainbow >= 35,
      rainbowScore: rainbow,
      rainbowTime: rainbowTime,
      clarity: clarity,
      rays: crep,
      pillar: pillar,
      spread: spread,
      models: perModel.length,
      cloudBaseLow: cbLow,
      cloudBaseMid: cbMid,
      sunAz: sun ? Math.round(sun.az) : null,
      faceOff: faceOff,
      date: iso.slice(0, 10),
      ms: ms,
      /* 雾卡本地缓存兜底序列：惰性计算（默认 169 行列表不读它，只有雾卡读取时才组装） */
      get fogLocal(): FogHourPoint[] {
        if (fogLocalCache === null) fogLocalCache = buildFogLocal(w, pr, iso.slice(0, 10))
        return fogLocalCache
      },
      detail: detail
    })
  })

  rows.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    /* 同分时把“拍不到”的机位排后面 */
    if (a.faceOff !== b.faceOff) return a.faceOff ? 1 : -1
    return 0
  })

  state.rows = rows
  state.loading = false
  state.error = null
  state.updatedAt = CACHE ? CACHE.at : Date.now()
  state.nextUpdateAt = nextUpdateMs()

  /* 预报目标：所有机位同一天，取第一行的日期与时刻 */
  const first = rows[0]
  if (first && first.detail) {
    state.targetDate = first.detail.date
    state.targetTime = first.detail.time
  }
}
