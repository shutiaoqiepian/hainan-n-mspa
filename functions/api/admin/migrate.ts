/**
 * GET  /api/admin/migrate —— 看有哪些迁移、跑了哪些
 * POST /api/admin/migrate —— 按顺序执行没跑过的迁移（仅 owner）
 *
 * 安全设计：执行的 SQL **只能在 functions/_lib/migrations.ts 里写死**，
 * 接口本身不接受任何 SQL 入参，所以它不是「任意 SQL 执行器」。
 */
import { fail, json, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin, writeAudit } from '../../_lib/guard'
import { MIGRATIONS } from '../../_lib/migrations'

function split(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function applied(db: NonNullable<Ctx['env']['DB']>): Promise<Set<string>> {
  try {
    const res = await db.prepare('SELECT id FROM schema_migrations').all<{ id: string }>()
    return new Set((res.results || []).map((r) => r.id))
  } catch {
    return new Set()
  }
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const admin = await requireAdmin(ctx, 'owner')
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!

  const done = await applied(db)
  const pending = MIGRATIONS.filter((m) => !done.has(m.id))

  if (ctx.request.method === 'GET') {
    return json({
      total: MIGRATIONS.length,
      applied: MIGRATIONS.filter((m) => done.has(m.id)).map((m) => m.id),
      pending: pending.map((m) => ({ id: m.id, note: m.note }))
    })
  }
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 GET / POST', 405)

  const report: Array<{ id: string; statements: number; ok: boolean; error?: string }> = []
  for (const migration of pending) {
    const statements = split(migration.sql)
    try {
      for (const statement of statements) await db.prepare(statement).run()
      await db
        .prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)')
        .bind(migration.id, new Date().toISOString())
        .run()
      report.push({ id: migration.id, statements: statements.length, ok: true })
    } catch (e) {
      report.push({ id: migration.id, statements: statements.length, ok: false, error: e instanceof Error ? e.message : String(e) })
      break
    }
  }
  if (report.some((r) => r.ok)) {
    await writeAudit(ctx, admin.email, 'update', 'schema', { migrations: report.filter((r) => r.ok).map((r) => r.id) })
  }
  return json({ ran: report, alreadyApplied: [...done] })
}
