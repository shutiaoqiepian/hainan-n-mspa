/**
 * PATCH  /api/admin/photos/:id —— 改一件作品（只改传上来的字段）
 * DELETE /api/admin/photos/:id —— 默认=下架（published=0）；?purge=1 且 owner 才真删
 */
import { fail, json, readJson, type Ctx } from '../../../_lib/env'
import { isResponse, paramId, requireAdmin, writeAudit } from '../../../_lib/guard'
import type { PhotoInput } from '../photos'

const FIELDS: Array<{ key: keyof PhotoInput; column: string; kind: 'text' | 'int' | 'bool' | 'ref' }> = [
  { key: 'fileKey', column: 'file_key', kind: 'text' },
  { key: 'title', column: 'title', kind: 'text' },
  { key: 'category', column: 'category', kind: 'text' },
  { key: 'photographerId', column: 'photographer_id', kind: 'ref' },
  { key: 'spotId', column: 'spot_id', kind: 'ref' },
  { key: 'width', column: 'width', kind: 'int' },
  { key: 'height', column: 'height', kind: 'int' },
  { key: 'featured', column: 'featured', kind: 'bool' },
  { key: 'published', column: 'published', kind: 'bool' },
  { key: 'sortOrder', column: 'sort_order', kind: 'int' }
]

function toValue(kind: 'text' | 'int' | 'bool' | 'ref', value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (kind === 'bool') return value ? 1 : 0
  if (kind === 'int') {
    const n = Number(value)
    return Number.isFinite(n) ? Math.trunc(n) : null
  }
  if (kind === 'ref') {
    const t = String(value).trim()
    return t ? t : null
  }
  return String(value).trim()
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!
  const id = paramId(ctx)
  if (!id) return fail('missing_id', '缺少作品 id', 400)

  const before = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!before) return fail('not_found', '这件作品不存在', 404)

  if (ctx.request.method === 'DELETE') {
    const purge = new URL(ctx.request.url).searchParams.get('purge') === '1'
    if (purge) {
      if (admin.role !== 'owner') return fail('forbidden', '真删除需要 owner 权限', 403)
      await db.prepare('DELETE FROM photos WHERE id = ?').bind(id).run()
      const audited = await writeAudit(ctx, admin.email, 'delete', 'photos/' + id, { purge: true, before })
      return json({ id, purged: true, audited })
    }
    await db.prepare('UPDATE photos SET published = 0, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), id).run()
    const audited = await writeAudit(ctx, admin.email, 'update', 'photos/' + id, { unpublished: true })
    return json({ id, published: 0, audited })
  }

  if (ctx.request.method !== 'PATCH' && ctx.request.method !== 'PUT') {
    return fail('method_not_allowed', '只支持 PATCH / PUT / DELETE', 405)
  }

  const body = await readJson<PhotoInput>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)

  const sets: string[] = []
  const args: unknown[] = []
  const changed: Record<string, unknown> = {}
  for (const field of FIELDS) {
    if (!(field.key in body)) continue
    sets.push(field.column + ' = ?')
    args.push(toValue(field.kind, (body as Record<string, unknown>)[field.key]))
    changed[field.key] = (body as Record<string, unknown>)[field.key]
  }
  if (sets.length === 0) return fail('nothing_to_update', '没有要改的字段', 400)

  sets.push('updated_at = ?')
  args.push(new Date().toISOString(), id)
  await db.prepare('UPDATE photos SET ' + sets.join(', ') + ' WHERE id = ?').bind(...args).run()
  const audited = await writeAudit(ctx, admin.email, 'update', 'photos/' + id, { changed, before })
  return json({ id, changed: Object.keys(changed), audited })
}
