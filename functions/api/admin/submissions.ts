/**
 * GET /api/admin/submissions?status=pending —— 审核队列
 */
import { fail, json, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin } from '../../_lib/guard'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'GET') return fail('method_not_allowed', '只支持 GET', 405)
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin

  const status = new URL(ctx.request.url).searchParams.get('status') || 'pending'
  const allowed = ['pending', 'approved', 'rejected', 'all']
  if (!allowed.includes(status)) return fail('bad_status', 'status 只能是 pending / approved / rejected / all', 400)

  const sql =
    'SELECT id, name, member_group, titles, bio, status, note, photographer_id, submitted_at, reviewed_at, reviewed_by ' +
    'FROM member_submissions' +
    (status === 'all' ? '' : ' WHERE status = ?') +
    ' ORDER BY submitted_at DESC LIMIT 200'
  const res = status === 'all' ? await ctx.env.DB!.prepare(sql).all() : await ctx.env.DB!.prepare(sql).bind(status).all()
  return json({ total: (res.results || []).length, items: res.results || [] })
}
