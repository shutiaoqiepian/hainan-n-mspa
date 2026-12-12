/**
 * POST /api/admin/logout —— 退出登录（清 Cookie）
 */
import { clearCookie } from '../../_lib/auth'
import { json, type Ctx } from '../../_lib/env'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return json({ code: 'method_not_allowed', message: '只支持 POST' }, 405)
  return json({ ok: true }, 200, { 'set-cookie': clearCookie() })
}
