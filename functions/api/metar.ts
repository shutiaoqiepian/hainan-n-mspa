/**
 * GET /api/metar?ids=ZJHK
 * 机场 METAR 原始报文只读代理（供晨雾 / 低空云海卡片读取气象趋势与垂直能见度）。
 * 为什么要代理：aviationweather.gov 不返回 CORS 头，浏览器直接 fetch 会被拦截。
 * 安全约束：只接受 1~5 个标准 4 位 ICAO 字母代码，固定上游地址，不做任意 URL 转发。
 * 返回：AVWX 原生 JSON 数组（与 vite dev proxy 返回格式完全一致），缓存 4 分钟。
 */
import { json, type Ctx } from '../_lib/env'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'GET') {
    return json({ code: 'method_not_allowed', message: '只支持 GET' }, 405)
  }
  const url = new URL(ctx.request.url)
  const idsRaw = (url.searchParams.get('ids') || '').trim().toUpperCase()
  if (!/^[A-Z]{4}(,[A-Z]{4}){0,4}$/.test(idsRaw)) {
    return json({ code: 'bad_ids', message: 'ids 须为 1~5 个 4 位机场代码，逗号分隔' }, 400)
  }
  const upstream = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(idsRaw)}&format=json&hours=12`
  try {
    const r = await fetch(upstream, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': '18n-mspa-fog-card/1.0 (https://github.com/18n-mspa)' }
    })
    if (!r.ok) return json({ code: 'upstream_error', message: '上游气象服务返回 ' + r.status }, 502)
    const text = await r.text()
    return new Response(text, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=240',
        'access-control-allow-origin': '*'
      }
    })
  } catch {
    return json({ code: 'upstream_timeout', message: '机场气象服务暂时无响应' }, 504)
  }
}
