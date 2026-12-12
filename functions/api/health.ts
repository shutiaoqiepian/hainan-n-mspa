/**
 * GET /api/health
 * 体检接口：确认 Functions 跑起来了、D1 绑定有没有生效。
 * 这个接口不返回任何业务数据，可以公开。
 */
import { json, type Ctx } from '../_lib/env'

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const hasDb = Boolean(ctx.env?.DB)
  let tableCount: number | null = null
  let dbError: string | null = null
  if (ctx.env?.DB) {
    try {
      const row = await ctx.env.DB.prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      ).first<{ n: number }>()
      tableCount = row ? Number(row.n) : null
    } catch (e) {
      dbError = e instanceof Error ? e.message : String(e)
    }
  }
  return json({
    service: '18n-mspa-api',
    version: 1,
    dbBound: hasDb,
    tables: tableCount,
    dbError,
    time: new Date().toISOString()
  })
}
