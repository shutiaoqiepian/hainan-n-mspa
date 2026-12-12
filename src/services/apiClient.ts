/**
 * 统一取数客户端（Milestone 2 · 数据访问层）
 * ============================================================
 * 全站所有 HTTP 请求都应该从这里出去，不要在组件里各自 new fetch。
 * 这样做的三个直接好处：
 *   1. 换后端只改 .env 一行（VITE_API_BASE_URL），页面代码不动；
 *   2. 超时 / 重试 / 错误信息只有一份实现，不会有的地方设了超时、有的没设；
 *   3. 将来接数据库接口 / 对象存储，签名、鉴权、错误码都只加在这一层。
 *
 * 现在站点还是纯静态：数据来自 /data/*.json，另有 jsDelivr 镜像兜底。
 * 国内网络到 *.pages.dev 会整段时间取不到东西（2026-11-28 实测），
 * 所以「本站 → 镜像」的顺序必须保留 —— 这不是加速，是可用性兜底。
 */

/** jsDelivr 的仓库镜像前缀。改仓库名/分支时这里一起改。 */
export const STATIC_MIRROR = 'https://cdn.jsdelivr.net/gh/shutiaoqiepian/hainan-n-mspa@main/'

const trimSlash = (u: string) => u.replace(/\/+$/, '')

/**
 * 未来后台服务的地址（Node / Workers 都行）。
 * 留空 = 同源请求，也就是现在的静态站点行为。
 * 注意：VITE_ 变量会被打进前端产物，**只能放公开地址**，
 * 任何数据库密码、API Secret、管理员密钥都不许放这里（见 docs/governance/ARCHITECTURE.md）。
 */
export const API_BASE_URL = trimSlash((import.meta.env?.VITE_API_BASE_URL || '').trim())

/**
 * 数据独立地址（.env 的 VITE_DATA_ORIGIN，留空表示随站点一起发布）。
 *
 * 为什么留这个口子：预报缓存每天更新 8 次，现在每更新一次就要重新构建、
 * 重新发布整站，一个月约 400 次，逼近 Cloudflare Pages 免费版 500 次/月的上限。
 * 把 data/ 挪到独立位置（R2 或独立仓库）后，在这里填一个域名即可，
 * 数据更新不再触发站点构建，站点代码一行都不用改。
 *
 * 用可选链是因为 tools/test-*.mjs 会把模块打成一个纯 ESM 丢进 Node 跑，
 * 那边没有 import.meta.env；写成 import.meta.env.VITE_DATA_ORIGIN 会让
 * 「文档里写着的回归命令」在模块加载阶段就崩掉（2026-11-29 实测踩到）。
 */
export const DATA_ORIGIN = trimSlash((import.meta.env?.VITE_DATA_ORIGIN || '').trim())

/** 统一错误类型：调用方可以据此区分「网络不通」「404」「返回不是 JSON」 */
export class ApiError extends Error {
  readonly url: string
  readonly status: number | null
  readonly cause?: unknown

  constructor(message: string, url: string, status: number | null = null, cause?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.url = url
    this.status = status
    this.cause = cause
  }
}

/** 把相对路径拼成绝对地址：优先 API_BASE_URL，没有就保持相对（同源） */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const p = path.replace(/^\.?\//, '')
  return API_BASE_URL ? API_BASE_URL + '/' + p : p
}

/** 带超时的 fetch：主站不通时浏览器默认会挂很久，不设上限就轮不到下一个源 */
export function fetchWithTimeout(url: string, ms = 9000, signal?: AbortSignal): Promise<Response> {
  if (typeof AbortController === 'undefined') return fetch(url, signal ? { signal } : undefined)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  const onAbort = () => ctl.abort()
  if (signal) signal.addEventListener('abort', onAbort, { once: true })
  return fetch(url, { signal: ctl.signal }).finally(() => {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  })
}

export interface JsonRequestOptions {
  /** 单次请求超时（ms） */
  timeoutMs?: number
  /** 同一次调用内重试几次（含首次） */
  tries?: number
  /** 外部取消信号（组件卸载时用） */
  signal?: AbortSignal
}

/**
 * 取一份 JSON。失败抛 ApiError，信息里带 URL，方便直接看出是哪个文件没下来。
 * 不做自动加缓存 —— 缓存策略属于业务层，放在各 Service 里更清楚。
 */
export async function requestJson<T>(url: string, opts: JsonRequestOptions = {}): Promise<T> {
  const { timeoutMs = 9000, tries = 1, signal } = opts
  let lastErr: unknown = null
  for (let attempt = 0; attempt < Math.max(1, tries); attempt++) {
    try {
      const r = await fetchWithTimeout(url, timeoutMs, signal)
      if (!r.ok) throw new ApiError('HTTP ' + r.status, url, r.status)
      return (await r.json()) as T
    } catch (e) {
      if (e instanceof ApiError) { lastErr = e; continue }
      lastErr = new ApiError(e instanceof Error ? e.message : '请求失败', url, null, e)
    }
  }
  throw lastErr instanceof ApiError ? lastErr : new ApiError('请求失败', url)
}

/**
 * 取静态数据文件（data/ 下的 JSON）：数据源 → 本站 → 镜像，依次试。
 * 顺序有讲究：配了 VITE_DATA_ORIGIN 就先走它（数据独立发布），
 * 再回退本站，最后回退 jsDelivr —— 全失败才抛错，让调用方核实时接口。
 */
export async function fetchStaticJson<T>(file: string, triesPerSource = 2): Promise<T> {
  const path = file.replace(/^\.?\//, '')
  const urls = DATA_ORIGIN
    ? [DATA_ORIGIN + '/' + path, file, STATIC_MIRROR + path]
    : [file, STATIC_MIRROR + path]
  let lastErr: unknown = null
  for (const u of urls) {
    try {
      return await requestJson<T>(u, { tries: triesPerSource })
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('取不到数据')
}
