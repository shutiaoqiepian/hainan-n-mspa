/**
 * GET /api/photographers —— 公开只读：摄影师名录
 * 前台成员页可以用它替换写死的常量；不含任何敏感字段。
 */
import { json, type Ctx } from '../_lib/env'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'GET') return json({ code: 'method_not_allowed', message: '只支持 GET' }, 405)
  if (!ctx.env.DB) return json({ code: 'no_db', message: '数据库没绑定' }, 503)
  try {
    const rows = await ctx.env.DB.prepare(
      'SELECT id, name, member_group, titles, bio, avatar_key, featured, sort_order FROM photographers ORDER BY sort_order ASC, id ASC'
    ).all<Record<string, unknown>>()
    const items = rows.results.map((row) => ({
      id: row.id,
      name: row.name,
      group: row.member_group,
      titles: safeTitles(row.titles),
      bio: row.bio,
      avatar: row.avatar_key,
      featured: Number(row.featured) || 0
    }))
    return json({ total: items.length, items })
  } catch (e) {
    return json({ code: 'db_error', message: e instanceof Error ? e.message : String(e) }, 500)
  }
}

function safeTitles(raw: unknown): string[] {
  if (typeof raw !== 'string') return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((t) => typeof t === 'string') : []
  } catch {
    return []
  }
}
