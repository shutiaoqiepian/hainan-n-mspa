/**
 * PATCH  /api/admin/photographers/:id —— 改一位摄影师
 * DELETE /api/admin/photographers/:id —— 真删（需 owner；作品里的引用会自动置空）
 */
import { fail, json, readJson, type Ctx } from '../../../_lib/env'
import { isResponse, paramId, requireAdmin, writeAudit } from '../../../_lib/guard'
import type { PhotographerInput } from '../photographers'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!
  const id = paramId(ctx)
  if (!id) return fail('missing_id', '缺少 id', 400)

  const before = await db.prepare('SELECT * FROM photographers WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!before) return fail('not_found', '这位摄影师不存在', 404)

  if (ctx.request.method === 'DELETE') {
    if (admin.role !== 'owner') return fail('forbidden', '删除需要 owner 权限', 403)
    await db.prepare('DELETE FROM photographers WHERE id = ?').bind(id).run()
    const audited = await writeAudit(ctx, admin.email, 'delete', 'photographers/' + id, { before })
    return json({ id, deleted: true, audited })
  }

  if (ctx.request.method !== 'PATCH' && ctx.request.method !== 'PUT') {
    return fail('method_not_allowed', '只支持 PATCH / PUT / DELETE', 405)
  }

  const body = await readJson<PhotographerInput>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)

  const sets: string[] = []
  const args: unknown[] = []
  const changed: Record<string, unknown> = {}
  if (typeof body.name === 'string' && body.name.trim()) {
    sets.push('name = ?')
    args.push(body.name.trim())
    changed.name = body.name.trim()
  }
  if (typeof body.memberGroup === 'string' && ['core', 'community'].includes(body.memberGroup)) {
    sets.push('member_group = ?')
    args.push(body.memberGroup)
    changed.memberGroup = body.memberGroup
  }
  if (Array.isArray(body.titles)) {
    const titles = body.titles.filter((t) => typeof t === 'string')
    sets.push('titles = ?')
    args.push(JSON.stringify(titles))
    changed.titles = titles
  }
  if (typeof body.bio === 'string') {
    sets.push('bio = ?')
    args.push(body.bio.trim())
    changed.bio = body.bio.trim()
  }
  if ('avatarKey' in body) {
    sets.push('avatar_key = ?')
    args.push(body.avatarKey || null)
    changed.avatarKey = body.avatarKey || null
  }
  if (typeof body.featured === 'boolean') {
    sets.push('featured = ?')
    args.push(body.featured ? 1 : 0)
    changed.featured = body.featured
  }
  if (typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)) {
    sets.push('sort_order = ?')
    args.push(Math.trunc(body.sortOrder))
    changed.sortOrder = body.sortOrder
  }
  if (sets.length === 0) return fail('nothing_to_update', '没有要改的字段', 400)

  sets.push('updated_at = ?')
  args.push(new Date().toISOString(), id)
  await db.prepare('UPDATE photographers SET ' + sets.join(', ') + ' WHERE id = ?').bind(...args).run()
  const audited = await writeAudit(ctx, admin.email, 'update', 'photographers/' + id, { changed, before })
  return json({ id, changed: Object.keys(changed), audited })
}
