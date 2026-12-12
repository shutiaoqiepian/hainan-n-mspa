/**
 * GET /api/admin/session —— 当前登录的是谁
 * 后台页面进来第一件事就问这个：200 说明还有效，401 说明要重新登录。
 */
import { json, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin } from '../../_lib/guard'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const user = await requireAdmin(ctx)
  if (isResponse(user)) return user
  return json({ user })
}
