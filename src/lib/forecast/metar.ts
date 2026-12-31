/**
 * 机场 METAR 实况与短时气象趋势（用于「平流雾 / 海雾 / 低空云海」卡片参考）。
 * ============================================================
 * 来源：NOAA Aviation Weather Center（https://aviationweather.gov/api/data/metar）。
 * 跨域说明：该接口不返回 Access-Control-Allow-Origin，浏览器直连会被 CORS 拦截，
 *   因此线上走本站代理 `/api/metar`（Cloudflare Pages Function，见 functions/api/metar.ts，
 *   已在 functions/_lib/routes.ts 登记，Node 适配器同样可用）；
 *   本地 vite dev / preview 通过 vite.config.ts 的 proxy 转发到同一地址，返回格式一致。
 *
 * ★ 展示纪律：
 *   1. 必须写明「最近机场（距离 XX km）的观测，不代表机位现场」。
 *   2. 这里显示的是观测与机场气象台趋势，不参与霞光主分 scoreOf()。
 *   3. 界面时间统一用北京时（UTC+8）；METAR 里的 TL/FM 是 UTC 时分，需处理跨日（如 TL2400）。
 */

export interface MetarTrend {
  kind: 'BECMG' | 'TEMPO'
  /** 趋势发布时刻（北京时 HH:MM，告诉读者这是几点发布的趋势） */
  issuedHm: string
  fromHm: string | null
  untilHm: string | null
  untilMs: number | null
  fromMs: number | null
  visM: number | null
  vvM: number | null
  cloudBaseM: number | null
  fog: boolean
  /** 直接可读的人话描述 */
  text: string
}

export interface MetarReport {
  /** 观测时间（UTC 毫秒；parseMetarPayload 优先取 AVWX obsTime，缺失时退回报文 reportTime） */
  timeMs: number
  raw: string
  /** 能见度（米）；9999 表示 10 公里以上；CAVOK 记 10000 */
  visM: number | null
  /** 是否含雾码 FG（含 BCFG/PRFG；不含薄雾 BR） */
  fg: boolean
  br: boolean
  hz: boolean
  /** 风向（°，风从哪边吹来）；VRB 为 null */
  windDir: number | null
  /** 风速（m/s，已从 MPS 或 KT 换算统一为 m/s） */
  windMps: number | null
  t2m: number | null
  td2m: number | null
  /** 垂直能见度（米，VVxxx 由百英尺换算） */
  vvM: number | null
  /** 最低 BKN/OVC 云底高度（米） */
  cloudBaseM: number | null
  /** 跑道视程最小值（米） */
  rvrMinM: number | null
  trends: MetarTrend[]
}

export interface MetoutSummary {
  timeHm: string
  visText: string
  wxText: string
  windText: string
  vvText: string | null
  tempText: string
  rvrText: string | null
  raw: string
}

export interface AirportBrief {
  name: string
  icao: string
  distKm: number
  latest: MetoutSummary | null
  minVis3h: number | null
  fogIn3h: boolean
  trends: MetarTrend[]
  headline: string
  ageMin: number | null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function hmBj(ms: number): string {
  const d = new Date(ms + 8 * 3600e3)
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

/** 若趋势目标时刻与北京发报日不在同一日历日，补「次日」等前缀，防止把次日 08:00 误读成当天 08:00 */
function bjDayTag(ms: number, refMs: number): string {
  const dayOf = (t: number) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10)
  const a = dayOf(ms)
  const b = dayOf(refMs)
  if (a === b) return ''
  const diffDays = Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400e3)
  if (diffDays === 1) return '次日 '
  if (diffDays === -1) return '前一日 '
  const d = new Date(ms + 8 * 3600e3)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} `
}

export function fmtVisM(v: number): string {
  if (v >= 9999) return '10 公里以上'
  if (v >= 1000) return `${Math.round((v / 1000) * 10) / 10} 公里`
  return `${Math.round(v)} 米`
}

/** 把趋势段里的 UTC 时分（TL0140 / TL2400 / FM2330）结合发报时刻推算出具体 UTC 毫秒 */
export function resolveTrendUtc(reportMs: number, hh: number, mm: number): number | null {
  if (hh < 0 || hh > 24 || mm < 0 || mm > 59) return null
  if (hh === 24 && mm !== 0) return null
  const d = new Date(reportMs)
  const baseUtcDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0)
  let cand = baseUtcDay + hh * 3600e3 + mm * 60e3
  // 结果若早于发报时刻 1 小时以上，说明指次日凌晨；若晚于 30 小时则往前回一天
  while (cand < reportMs - 3600e3) cand += 24 * 3600e3
  while (cand > reportMs + 30 * 3600e3) cand -= 24 * 3600e3
  return cand
}

export function parseMetar(reportTimeIso: string, rawInput: string): MetarReport | null {
  const timeMs = Date.parse(reportTimeIso)
  if (!Number.isFinite(timeMs) || !rawInput) return null
  const rawAll = rawInput.replace(/\s+/g, ' ').trim()
  const rmkIdx = rawAll.indexOf(' RMK')
  const raw = rmkIdx >= 0 ? rawAll.slice(0, rmkIdx) : rawAll
  const allTokens = raw.split(' ')
  // 当前天气部分必须截到 BECMG / TEMPO 之前，否则趋势段里的 FG、8000、BKN005 会被当成当前实况
  let cut = allTokens.length
  for (let i = 0; i < allTokens.length; i++) {
    if (allTokens[i] === 'BECMG' || allTokens[i] === 'TEMPO') { cut = i; break }
  }
  const tokens = allTokens.slice(0, cut)

  let visM: number | null = null
  if (tokens.includes('CAVOK')) {
    visM = 10000
  } else {
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i]
      if (!/^\d{4}$/.test(tk)) continue
      const prev = tokens[i - 1] || ''
      if (/^R\d/.test(prev)) continue
      visM = Number(tk)
      break
    }
  }

  let fg = false, br = false, hz = false
  for (const tk of tokens) {
    if (tk.includes('/')) continue
    const clean = tk.replace(/^[+-]/, '')
    if (clean === 'FG' || clean === 'BCFG' || clean === 'PRFG' || clean === 'MIFG' || clean === 'DRFG' || clean === 'FZFG') fg = true
    if (clean === 'BR' || clean === 'MIBR') br = true
    if (clean === 'HZ') hz = true
  }

  let windDir: number | null = null
  let windMps: number | null = null
  for (const tk of tokens) {
    const m = tk.match(/^(\d{3}|VRB)(\d{2})(?:G\d{2})?(MPS|KT)$/)
    if (!m) continue
    windMps = Math.round(Number(m[2]) * (m[3] === 'KT' ? 0.514444 : 1) * 10) / 10
    windDir = m[1] === 'VRB' ? null : Number(m[1])
    break
  }

  let t2m: number | null = null
  let td2m: number | null = null
  for (const tk of tokens) {
    const m = tk.match(/^(M?\d{2})\/(M?\d{2})$/)
    if (!m) continue
    t2m = m[1].startsWith('M') ? -Number(m[1].slice(1)) : Number(m[1])
    td2m = m[2].startsWith('M') ? -Number(m[2].slice(1)) : Number(m[2])
    break
  }

  let vvM: number | null = null
  let cloudBaseM: number | null = null
  for (const tk of tokens) {
    const mv = tk.match(/^VV(\d{3})$/)
    if (mv) { vvM = Math.round(Number(mv[1]) * 100 * 0.3048); continue }
    const mc = tk.match(/^(BKN|OVC)(\d{3})/)
    if (mc) {
      const hM = Math.round(Number(mc[2]) * 100 * 0.3048)
      if (cloudBaseM == null || hM < cloudBaseM) cloudBaseM = hM
    }
  }

  let rvrMinM: number | null = null
  for (const tk of tokens) {
    const m = tk.match(/^R\d{2}[LCR]?\/([PM])?(\d{4})(?:V([PM])?(\d{4}))?/)
    if (!m) continue
    const vals = m[4] ? [Number(m[2]), Number(m[4])] : [Number(m[2])]
    for (const v of vals) {
      if (Number.isFinite(v) && v > 0 && (rvrMinM == null || v < rvrMinM)) rvrMinM = v
    }
  }

  return {
    timeMs, raw, visM, fg, br, hz, windDir, windMps, t2m, td2m, vvM, cloudBaseM, rvrMinM,
    trends: parseTrends(raw, timeMs)
  }
}

function buildTrendText(
  kind: 'BECMG' | 'TEMPO',
  fromMs: number | null,
  untilMs: number | null,
  visM: number | null,
  vvM: number | null,
  cloudBaseM: number | null,
  fog: boolean,
  refMs: number
): string {
  let timePart = ''
  if (fromMs != null && untilMs != null) {
    timePart = `${bjDayTag(fromMs, refMs)}${hmBj(fromMs)}–${bjDayTag(untilMs, fromMs)}${hmBj(untilMs)}`
  } else if (untilMs != null) {
    const u = `${bjDayTag(untilMs, refMs)}${hmBj(untilMs)}`
    timePart = kind === 'BECMG' ? `至 ${u} 前后` : `至 ${u}`
  } else if (fromMs != null) {
    timePart = `${bjDayTag(fromMs, refMs)}${hmBj(fromMs)} 起`
  }
  const changes: string[] = []
  if (visM != null) changes.push(`能见度约 ${fmtVisM(visM)}`)
  if (fog) changes.push('雾维持')
  if (vvM != null && visM == null) changes.push(`垂直能见度约 ${vvM} 米`)
  if (cloudBaseM != null) changes.push(`云底约 ${cloudBaseM} 米`)
  const kindLabel = kind === 'BECMG' ? '渐变趋势' : '短时波动趋势'
  return `气象部门${kindLabel}${timePart ? '（' + timePart + '）' : ''}：${changes.join('；')}`
}

export function parseTrends(rawBody: string, reportMs: number): MetarTrend[] {
  const re = /\b(BECMG|TEMPO)\b/g
  const starts: Array<{ kind: 'BECMG' | 'TEMPO'; at: number }> = []
  let m: RegExpExecArray | null
  while ((m = re.exec(rawBody)) !== null) starts.push({ kind: m[1] as 'BECMG' | 'TEMPO', at: m.index })

  const out: MetarTrend[] = []
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]
    const end = i + 1 < starts.length ? starts[i + 1].at : rawBody.length
    const seg = rawBody.slice(s.at + s.kind.length, end).trim()
    if (!seg || seg === 'NOSIG') continue
    const toks = seg.split(' ')

    let fromMs: number | null = null
    let untilMs: number | null = null
    let visM: number | null = null
    let vvM: number | null = null
    let cloudBaseM: number | null = null
    let fog = false

    for (const tk of toks) {
      let mt = tk.match(/^TL(\d{2})(\d{2})$/)
      if (mt) { untilMs = resolveTrendUtc(reportMs, Number(mt[1]), Number(mt[2])); continue }
      mt = tk.match(/^FM(\d{2})(\d{2})$/)
      if (mt) { fromMs = resolveTrendUtc(reportMs, Number(mt[1]), Number(mt[2])); continue }
      if (/^\d{4}$/.test(tk) && visM == null) { visM = Number(tk); continue }
      const mv = tk.match(/^VV(\d{3})$/)
      if (mv) { vvM = Math.round(Number(mv[1]) * 100 * 0.3048); continue }
      const mb = tk.match(/^(BKN|OVC)(\d{3})/)
      if (mb) {
        const hM = Math.round(Number(mb[2]) * 100 * 0.3048)
        // 取最低 BKN/OVC 云底：多层云组（如 BKN005 BKN020）中最低那层最影响能否穿出雾面
        if (cloudBaseM == null || hM < cloudBaseM) cloudBaseM = hM
        continue
      }
      if (tk.replace(/^[+-]/, '') === 'FG') fog = true
    }

    if (visM == null && vvM == null && cloudBaseM == null && !fog) continue

    out.push({
      kind: s.kind,
      issuedHm: hmBj(reportMs),
      fromHm: fromMs != null ? hmBj(fromMs) : null,
      untilHm: untilMs != null ? hmBj(untilMs) : null,
      untilMs,
      fromMs,
      visM,
      vvM,
      cloudBaseM,
      fog,
      text: buildTrendText(s.kind, fromMs, untilMs, visM, vvM, cloudBaseM, fog, reportMs)
    })
  }
  return out
}

export function parseMetarPayload(payload: unknown): MetarReport[] {
  let arr: unknown = payload
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const p = payload as { data?: unknown }
    if (Array.isArray(p.data)) arr = p.data
    else if (p.data && typeof p.data === 'object' && Array.isArray((p.data as { items?: unknown }).items)) {
      arr = (p.data as { items: unknown[] }).items
    }
  }
  if (!Array.isArray(arr)) return []
  const out: MetarReport[] = []
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const r = item as { reportTime?: unknown; obsTime?: unknown; rawOb?: unknown }
    if (typeof r.rawOb !== 'string') continue
    let iso = ''
    if (typeof r.obsTime === 'number' && Number.isFinite(r.obsTime) && r.obsTime > 0) {
      iso = new Date(r.obsTime * 1000).toISOString()
    } else if (typeof r.reportTime === 'string') {
      iso = r.reportTime
    }
    if (!iso) continue
    const parsed = parseMetar(iso, r.rawOb)
    if (parsed) out.push(parsed)
  }
  out.sort((a, b) => a.timeMs - b.timeMs)
  return out
}

export function summarizeAirport(
  reports: MetarReport[],
  info: { id: string; name: string; distKm: number },
  nowMs: number
): AirportBrief {
  /* 调用方通常已按时间升序，这里再排一次兜底，防止乱序输入把「最新报文」取错 */
  const ordered = reports.slice().sort((a, b) => a.timeMs - b.timeMs)
  const recent = ordered.filter((r) => r.timeMs <= nowMs + 20 * 60e3)
  const pool = recent.length ? recent : ordered
  const latest = pool.length ? pool[pool.length - 1] : null
  const last3h = pool.filter((r) => r.timeMs >= nowMs - 3 * 3600e3)

  const visVals = last3h.map((r) => r.visM).filter((v): v is number => v != null && v > 0)
  const minVis3h = visVals.length ? Math.min(...visVals) : null
  const fogIn3h = last3h.some((r) => r.fg)

  // 趋势：取最新几条报文中的未过期趋势，去重，最多 3 条
  const trends: MetarTrend[] = []
  const seen = new Set<string>()
  const backTo = Math.max(0, recent.length - 8)
  for (let i = recent.length - 1; i >= backTo && trends.length < 3; i--) {
    const r = recent[i]
    if (r.timeMs < nowMs - 6 * 3600e3) break
    for (const t of r.trends) {
      if (t.untilMs != null && t.untilMs < nowMs - 20 * 60e3) continue
      const key = `${t.kind}|${t.untilMs}|${t.fromMs}|${t.visM}|${t.cloudBaseM}`
      if (seen.has(key)) continue
      seen.add(key)
      /* 「次日」按读者当前查看日期重算（2027-01-01 回放实测抓出：23:00 发报写「次日 07:50」，
         读者 00:53 看时已是同一日历日，再写「次日」会误读成明早）。 */
      trends.push({ ...t, text: buildTrendText(t.kind, t.fromMs, t.untilMs, t.visM, t.vvM, t.cloudBaseM, t.fog, nowMs) })
      if (trends.length >= 3) break
    }
  }

  const ageMin = latest ? Math.max(0, Math.round((nowMs - latest.timeMs) / 60e3)) : null
  const sum: MetoutSummary | null = latest
    ? {
        timeHm: hmBj(latest.timeMs),
        visText: latest.visM != null ? fmtVisM(latest.visM) : '缺测',
        wxText: latest.fg ? '浓雾 FG' : latest.br ? '薄雾/轻雾 BR' : latest.hz ? '有霾 HZ' : '未报雾',
        windText: latest.windMps != null
          ? `${latest.windDir != null ? Math.round(latest.windDir) + '°' : '不定'} · ${latest.windMps} m/s`
          : '—',
        vvText: latest.vvM != null ? `约 ${latest.vvM} 米` : null,
        tempText: latest.t2m != null && latest.td2m != null ? `${latest.t2m}°C / ${latest.td2m}°C` : '—',
        rvrText: latest.rvrMinM != null ? `最低约 ${latest.rvrMinM} 米` : null,
        raw: latest.raw
      }
    : null

  let headline = ''
  if (latest && sum) {
    const parts = [`${bjDayTag(latest.timeMs, nowMs)}${sum.timeHm} 观测：${sum.wxText}，能见度 ${sum.visText}`]
    if (latest.vvM != null) parts.push(`垂直能见度约 ${latest.vvM} 米`)
    if (fogIn3h && !latest.fg) parts.push('近 3 小时内曾报雾')
    if (ageMin != null && ageMin > 120) parts.push('（报文偏旧）')
    headline = parts.join('，')
  } else {
    headline = '暂未取到近期机场报文'
  }

  return {
    name: info.name,
    icao: info.id,
    distKm: info.distKm,
    latest: sum,
    minVis3h,
    fogIn3h,
    trends,
    headline,
    ageMin
  }
}

/** 带 5 分钟内存缓存的机场报文加载（只请求最近 12 小时 JSON） */
const cache = new Map<string, { at: number; promise: Promise<MetarReport[]> }>()

export function loadAirportMetar(icao: string): Promise<MetarReport[]> {
  const code = icao.toUpperCase()
  if (!/^[A-Z]{4}$/.test(code)) return Promise.resolve([])
  const now = Date.now()
  const hit = cache.get(code)
  if (hit && now - hit.at < 5 * 60e3) return hit.promise

  const p = (async (): Promise<MetarReport[]> => {
    try {
      const res = await fetch(`/api/metar?ids=${encodeURIComponent(code)}`, {
        signal: AbortSignal.timeout(9000)
      })
      if (!res.ok) return []
      const j: unknown = await res.json()
      return parseMetarPayload(j)
    } catch {
      return []
    }
  })()
  cache.set(code, { at: now, promise: p })
  return p
}
