/**
 * GET /api/admin/export —— 一键导出全部内容（JSON）
 *
 * 用途：备份、迁移、以及在换服务器时把内容带走。
 * 约定：
 *   - 导出结构 = db/seed.json 的结构 + meta，**这份文件能直接喂给 /api/admin/import**；
 *   - users 只导出 id / email / role / 时间，**绝不导出密码哈希**；
 *   - 内容都是公开数据，但接口仍要求登录（避免被人批量抓取管理视角的字段）。
 */
import { json, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin } from '../../_lib/guard'

async function rows(ctx: Ctx, sql: string): Promise<Record<string, unknown>[]> {
  const res = await ctx.env.DB!.prepare(sql).all<Record<string, unknown>>()
  return res.results || []
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'GET') return json({ code: 'method_not_allowed', message: '只支持 GET' }, 405)
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin

  try {
    const photographers = await rows(
      ctx,
      'SELECT id, name, member_group, titles, bio, avatar_key, featured, sort_order, updated_at FROM photographers ORDER BY sort_order, id'
    )
    const spots = await rows(
      ctx,
      'SELECT id, name, lat, lon, face, area, prov, obs_code, description, image_key, featured, sort_order, updated_at FROM spots ORDER BY id'
    )
    const photos = await rows(
      ctx,
      'SELECT id, file_key, title, category, photographer_id, spot_id, width, height, featured, sort_order, published, updated_at FROM photos ORDER BY sort_order, id'
    )
    const siteContent = await rows(ctx, 'SELECT key, value, updated_at FROM site_content ORDER BY key')
    const users = await rows(ctx, 'SELECT id, email, role, created_at, last_login_at FROM users ORDER BY created_at')

    return json({
      meta: {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        exportedBy: admin.email,
        counts: {
          photographers: photographers.length,
          spots: spots.length,
          photos: photos.length,
          site_content: siteContent.length,
          users: users.length
        },
        note: '这个文件可以直接 POST 回 /api/admin/import 还原内容（不含密码，账号要另外建）'
      },
      photographers,
      spots,
      photos,
      site_content: siteContent,
      users
    })
  } catch (e) {
    return json({ code: 'export_failed', message: e instanceof Error ? e.message : String(e) }, 500)
  }
}
