/**
 * /api/admin/photos —— 作品管理（需要登录）
 *
 * GET  ：列出**全部**作品，包括已下架的（前台接口只给 published=1）
 * POST ：新增一件作品
 *
 * 约定（对齐 M3-PLAN 第 4 章）：
 *   - 删除一律走"下架"（published=0），真正删行只在 owner 显式要求时做；
 *   - 每次写操作都写 audit_log。
 */
import { fail, json, readJson, type Ctx } from '../../_lib/env'
import { isResponse, nextId, requireAdmin, writeAudit } from '../../_lib/guard'

const MAX_TITLE = 120

export interface PhotoInput {
  fileKey?: string
  title?: string
  category?: string
  photographerId?: string | null
  spotId?: string | null
  width?: number | null
  height?: number | null
  featured?: boolean
  published?: boolean
  sortOrder?: number
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!

  if (ctx.request.method === 'GET') {
    const url = new URL(ctx.request.url)
    const q = (url.searchParams.get('q') || '').trim()
    const where: string[] = ['1 = 1']
    const args: unknown[] = []
    if (q) {
      where.push('(p.title LIKE ? OR p.file_key LIKE ? OR COALESCE(m.name, \'\') LIKE ?)')
      args.push('%' + q + '%', '%' + q + '%', '%' + q + '%')
    }
    const category = (url.searchParams.get('category') || '').trim()
    if (category) {
      where.push('p.category = ?')
      args.push(category)
    }
    if (url.searchParams.get('published') === '1') where.push('p.published = 1')
    if (url.searchParams.get('published') === '0') where.push('p.published = 0')

    const sql =
      'SELECT p.id, p.file_key, p.title, p.category, p.photographer_id, p.spot_id, p.width, p.height, ' +
      'p.featured, p.sort_order, p.published, p.updated_at, COALESCE(m.name, \'\') AS author ' +
      'FROM photos p LEFT JOIN photographers m ON m.id = p.photographer_id ' +
      'WHERE ' + where.join(' AND ') + ' ORDER BY p.sort_order ASC, p.id ASC'
    const rows = await db.prepare(sql).bind(...args).all<Record<string, unknown>>()
    return json({ total: rows.results.length, items: rows.results })
  }

  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 GET / POST', 405)

  const body = await readJson<PhotoInput>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)
  const fileKey = (body.fileKey || '').trim().replace(/^\/+/, '')
  if (!fileKey) return fail('missing_file', '缺少图片文件名（fileKey）', 400)
  if (fileKey.length > 200) return fail('too_long', '文件名太长', 400)
  const title = (body.title || '').trim()
  if (title.length > MAX_TITLE) return fail('title_too_long', `标题最多 ${MAX_TITLE} 字`, 400)

  const exists = await db.prepare('SELECT id FROM photos WHERE file_key = ?').bind(fileKey).first<{ id: string }>()
  if (exists) return fail('duplicate_file', '这张图已经在作品库里了', 409)

  if (body.photographerId) {
    const ok = await db.prepare('SELECT id FROM photographers WHERE id = ?').bind(body.photographerId).first<{ id: string }>()
    if (!ok) return fail('bad_photographer', '摄影师不存在', 400)
  }

  const id = await nextId(ctx, 'photos', 'p-')
  const now = new Date().toISOString()
  await db.prepare(
    'INSERT INTO photos (id, file_key, title, category, photographer_id, spot_id, width, height, featured, sort_order, published, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      id,
      fileKey,
      title,
      (body.category || '').trim(),
      body.photographerId || null,
      body.spotId || null,
      body.width ?? null,
      body.height ?? null,
      body.featured ? 1 : 0,
      body.sortOrder ?? 0,
      body.published === false ? 0 : 1,
      now
    )
    .run()

  const audit = await writeAudit(ctx, admin.email, 'create', 'photos/' + id, { fileKey, title })
  return json({ id, audited: audit }, 201)
}
