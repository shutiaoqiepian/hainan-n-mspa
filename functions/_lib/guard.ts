/**
 * 管理接口的通行证（服务端判定，绝不靠前端藏按钮）
 *
 * 三道检查，缺一不可：
 *   1. Cookie 签名有效且未过期（auth.ts 的 verifySession）；
 *   2. 这个用户**现在**还在 users 表里（签名对了但账号被删 → 立刻失效）；
 *   3. 角色够（owner / editor）。
 *
 * 第 2 步很关键：只验签名的话，密钥一旦泄露就能凭空捏一个"管理员"进来。
 */
import { currentUser } from './auth'
import { fail, type Ctx } from './env'

export interface AdminUser {
  id: string
  email: string
  role: string
}

/** 通过返回用户，不通过直接返回一个现成的 401/403 Response */
export async function requireAdmin(ctx: Ctx, minRole: 'editor' | 'owner' = 'editor'): Promise<AdminUser | Response> {
  const session = await currentUser(ctx.request, ctx.env.SESSION_SECRET)
  if (!session) return fail('unauthorized', '请先登录', 401)
  if (!ctx.env.DB) return fail('no_db', '数据库没绑定', 503)
  const row = await ctx.env.DB.prepare('SELECT id, email, role FROM users WHERE id = ?')
    .bind(session.sub)
    .first<AdminUser>()
  if (!row) return fail('unauthorized', '账号已失效，请重新登录', 401)
  if (minRole === 'owner' && row.role !== 'owner') return fail('forbidden', '这个操作需要 owner 权限', 403)
  return row
}

export function isResponse(value: unknown): value is Response {
  return typeof value === 'object' && value !== null && typeof (value as Response).status === 'number' && 'headers' in (value as object)
}

/**
 * 写一条审计记录。审计失败**不能**让业务失败（否则改内容会莫名其妙的报错），
 * 但失败会在返回的 detail 里留痕，方便事后排查。
 */
export async function writeAudit(
  ctx: Ctx,
  actor: string,
  action: 'create' | 'update' | 'delete',
  target: string,
  detail: unknown
): Promise<boolean> {
  if (!ctx.env.DB) return false
  try {
    await ctx.env.DB.prepare(
      'INSERT INTO audit_log (id, actor, action, target, detail, at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind('a-' + crypto.randomUUID(), actor, action, target, JSON.stringify(detail ?? {}), new Date().toISOString())
      .run()
    return true
  } catch {
    return false
  }
}

/** 取路径参数里的 id（可能被框架包成数组） */
export function paramId(ctx: Ctx): string {
  const raw = ctx.params?.id
  const value = Array.isArray(raw) ? raw[0] : raw
  return (value || '').trim()
}

/** 生成下一个业务 id：p-0001 / s-0001 / m-0001 */
export async function nextId(ctx: Ctx, table: string, prefix: string): Promise<string> {
  const row = await ctx.env.DB!.prepare('SELECT id FROM ' + table + ' ORDER BY id DESC LIMIT 1').first<{ id: string }>()
  let n = 0
  if (row?.id) {
    const m = row.id.match(/(\d+)$/)
    if (m) n = Number(m[1])
  }
  return prefix + String(n + 1).padStart(4, '0')
}
