/**
 * GET /api/photos
 * 只读作品接口（先做读，写接口留给后台那期）。
 *
 * 查询参数：
 *   category  分类名（可选，空字符串表示未分类）
 *   author    摄影师 id 或姓名（可选）
 *   featured  1 = 只看首页精选
 *   limit     默认 200，最多 500
 *
 * 返回结构与现有 photos.ts 对齐（f/t/c/a），前端 services 可以无缝替换。
 */
import { json, fail, type Ctx } from '../_lib/env'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const db = ctx.env?.DB
  if (!db) return fail('db_not_bound', '数据库尚未绑定（Pages 项目里需要加 D1 绑定 DB）', 503)

  const url = new URL(ctx.request.url)
  const category = url.searchParams.get('category')
  const author = url.searchParams.get('author')
  const featured = url.searchParams.get('featured')
  const limit = Math.min(Number(url.searchParams.get('limit') || 200) || 200, 500)

  const where: string[] = ['p.published = 1']
  const args: unknown[] = []
  if (category !== null) {
    where.push('p.category = ?')
    args.push(category)
  }
  if (author) {
    where.push('(ph.id = ? OR ph.name = ?)')
    args.push(author, author)
  }
  if (featured === '1') where.push('p.featured = 1')

  const sql =
    'SELECT p.id, p.file_key, p.title, p.category, p.width, p.height, p.featured, p.sort_order, ' +
    'ph.id AS photographer_id, ph.name AS photographer_name ' +
    'FROM photos p LEFT JOIN photographers ph ON ph.id = p.photographer_id ' +
    'WHERE ' + where.join(' AND ') + ' ORDER BY p.sort_order LIMIT ?'

  try {
    const { results } = await db.prepare(sql).bind(...args, limit).all<Record<string, unknown>>()
    const items = (results || []).map((r) => ({
      id: r.id,
      f: String(r.file_key || '').replace(/^images\//, ''),
      t: r.title,
      c: r.category,
      a: r.photographer_name ?? '',
      w: r.width,
      h: r.height,
      featured: r.featured
    }))
    return json({ total: items.length, items })
  } catch (e) {
    return fail('db_error', e instanceof Error ? e.message : '查询失败', 500)
  }
}
