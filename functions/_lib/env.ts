/**
 * Pages Functions 的运行环境（只用结构性类型，不装 @cloudflare/workers-types）
 *
 * 为什么不装依赖：本项目坚持「不加没有实际用途的依赖」。
 * 这里只声明我们真正用到的几个方法，Cloudflare 运行时里是原生存在的。
 */

/** D1 预处理语句（只声明用到的方法） */
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = unknown>(colName?: string): Promise<T | null>
  all<T = unknown>(): Promise<{ results: T[] }>
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  exec(query: string): Promise<unknown>
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>
}

export interface Env {
  /** D1 绑定名，见 docs/governance/M3-PLAN.md（Pages 项目里绑为 DB） */
  DB?: D1Database
  /** 会话签名密钥，放 Cloudflare 环境变量，绝不写进代码 */
  SESSION_SECRET?: string
  /** 允许的管理员邮箱白名单，逗号分隔（可选，额外一层） */
  ADMIN_EMAILS?: string
}

export interface Ctx {
  request: Request
  env: Env
  params: Record<string, string | string[]>
}

/** 组装 JSON 响应（统一格式，前端 ApiClient 只需判断 ok 字段） */
export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ ok: status < 400, data: status < 400 ? data : undefined, error: status >= 400 ? data : undefined }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    }
  })
}

export function fail(code: string, message: string, status = 400): Response {
  return json({ code, message }, status)
}

/** 读 JSON body；解析失败返回 null，调用方自己决定怎么报错 */
export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}
