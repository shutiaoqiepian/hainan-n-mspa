/**
 * POST /api/admin/submissions/:id —— 通过 / 驳回一条成员资料
 *
 * body: { action: 'approve' | 'reject', note?: string }
 *   approve：同名的摄影师存在就更新，不存在就新建一位（id 自动 m-0001 起）
 *   reject ：只改状态 + 备注，不碰 photographers
 */
import { fail, json, readJson, type Ctx } from '../../../_lib/env'
import { isResponse, nextId, paramId, requireAdmin, writeAudit } from '../../../_lib/guard'

interface Body {
  action?: 'approve' | 'reject'
  note?: string
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 POST', 405)
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin
  const db = ctx.env.DB!
  const id = paramId(ctx)
  if (!id) return fail('missing_id', '缺少提交 id', 400)

  const body = await readJson<Body>(ctx.request)
  if (!body || (body.action !== 'approve' && body.action !== 'reject')) {
    return fail('bad_action', 'action 只能是 approve 或 reject', 400)
  }

  const row = await db.prepare('SELECT * FROM member_submissions WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!row) return fail('not_found', '这条提交不存在', 404)
  if (row.status !== 'pending') return fail('already_reviewed', '这条已经处理过了', 409)

  const now = new Date().toISOString()
  const note = (body.note || '').trim().slice(0, 200)

  if (body.action === 'reject') {
    await db
      .prepare("UPDATE member_submissions SET status = 'rejected', note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
      .bind(note, now, admin.email, id)
      .run()
    await writeAudit(ctx, admin.email, 'update', 'submissions/' + id, { action: 'reject', note })
    return json({ id, status: 'rejected' })
  }

  const name = String(row.name || '').trim()
  const group = row.member_group === 'core' ? 'core' : 'community'
  const titles = String(row.titles || '[]')
  const bio = String(row.bio || '')
  const existing = await db.prepare('SELECT id FROM photographers WHERE name = ?').bind(name).first<{ id: string }>()
  let photographerId = existing?.id

  if (photographerId) {
    await db
      .prepare('UPDATE photographers SET member_group = ?, titles = ?, bio = ?, updated_at = ? WHERE id = ?')
      .bind(group, titles, bio, now, photographerId)
      .run()
  } else {
    photographerId = await nextId(ctx, 'photographers', 'm-')
    await db
      .prepare(
        'INSERT INTO photographers (id, name, member_group, titles, bio, avatar_key, featured, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 0, 0, ?)'
      )
      .bind(photographerId, name, group, titles, bio, now)
      .run()
  }

  await db
    .prepare("UPDATE member_submissions SET status = 'approved', note = ?, photographer_id = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
    .bind(note, photographerId, now, admin.email, id)
    .run()
  await writeAudit(ctx, admin.email, 'update', 'submissions/' + id, { action: 'approve', photographerId, existed: Boolean(existing) })
  return json({ id, status: 'approved', photographerId, updated: Boolean(existing) })
}
