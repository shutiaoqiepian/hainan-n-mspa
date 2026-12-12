/**
 * POST /api/admin/password —— 改自己的密码
 *
 * 为什么单独一个接口：账号只有一个，但密码要能自己换，不能每次都找 AI 改数据库。
 * 三道检查：登录有效 → 当前密码对 → 新密码够长。改完写一条审计。
 */
import { hashPassword, verifyPassword } from '../../_lib/auth'
import { fail, json, readJson, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin, writeAudit } from '../../_lib/guard'

interface Body {
  currentPassword?: string
  newPassword?: string
}

const MIN_LENGTH = 10

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 POST', 405)
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin

  const body = await readJson<Body>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)
  const current = body.currentPassword || ''
  const next = body.newPassword || ''
  if (!current) return fail('missing_current', '请填写当前密码', 400)
  if (next.length < MIN_LENGTH) return fail('weak_password', `新密码至少 ${MIN_LENGTH} 位`, 400)
  if (next === current) return fail('same_password', '新密码不能和当前密码一样', 400)

  const row = await ctx.env.DB!.prepare('SELECT password_hash FROM users WHERE id = ?').bind(admin.id).first<{ password_hash: string }>()
  if (!row) return fail('not_found', '账号不存在', 404)
  const ok = await verifyPassword(current, row.password_hash)
  if (!ok) return fail('wrong_password', '当前密码不对', 403)

  const hash = await hashPassword(next)
  await ctx.env.DB!.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, admin.id).run()
  const audited = await writeAudit(ctx, admin.email, 'update', 'users/' + admin.id, { changed: 'password' })
  return json({ changed: true, audited })
}
