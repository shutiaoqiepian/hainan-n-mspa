/**
 * /api/admin/photographers —— 摄影师管理（需要登录）
 * GET 列出全部（含核心组/交流群），POST 新增一位。
 */
import { fail, json, readJson, type Ctx } from '../../_lib/env'
import { isResponse, nextId, requireAdmin, writeAudit } from '../../_lib/guard'

export interface PhotographerInput {
  name?: string
  memberGroup?: string
  titles?: string[]
  bio?: string
  avatarKey?: string | null
  featured?: boolean
  sortOrder?: number
}

const GROUPS = ['core', 'community']

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!

  if (ctx.request.method === 'GET') {
    const rows = await db
      .prepare('SELECT id, name, member_group, titles, bio, avatar_key, featured, sort_order, updated_at FROM photographers ORDER BY sort_order ASC, id ASC')
      .all<Record<string, unknown>>()
    return json({ total: rows.results.length, items: rows.results })
  }

  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 GET / POST', 405)

  const body = await readJson<PhotographerInput>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)
  const name = (body.name || '').trim()
  if (!name) return fail('missing_name', '缺少名字', 400)
  if (name.length > 40) return fail('name_too_long', '名字最多 40 字', 400)
  const group = GROUPS.includes(body.memberGroup || '') ? body.memberGroup! : 'community'

  const id = await nextId(ctx, 'photographers', 'm-')
  await db.prepare(
    'INSERT INTO photographers (id, name, member_group, titles, bio, avatar_key, featured, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      id,
      name,
      group,
      JSON.stringify(Array.isArray(body.titles) ? body.titles.filter((t) => typeof t === 'string') : []),
      (body.bio || '').trim(),
      body.avatarKey || null,
      body.featured ? 1 : 0,
      body.sortOrder ?? 0,
      new Date().toISOString()
    )
    .run()

  const audited = await writeAudit(ctx, admin.email, 'create', 'photographers/' + id, { name, group })
  return json({ id, audited }, 201)
}
