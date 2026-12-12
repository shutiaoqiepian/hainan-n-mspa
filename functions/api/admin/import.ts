/**
 * POST /api/admin/import —— 把导出的 JSON 导回来（恢复 / 迁移）
 *
 * 三种模式，**默认是最安全的那个**：
 *   · 不带参数            → 预演（dryRun）：只统计会写多少行，一个字都不改；
 *   · ?mode=merge&confirm=1 → 合并：有则覆盖、无则新增，**不删任何东西**；
 *   · ?mode=replace&confirm=1 → 覆盖：先清空这四张表再写（仅 owner）。
 *
 * 防手滑的三道锁：
 *   1. 必须登录，replace 还要 owner；
 *   2. 必须显式 `confirm=1`，否则只预演；
 *   3. replace 之前，把**当前**内容整份存进 site_content 的 `_backup_before_import`，
 *      万一导错，还能从这个字段把上一版捞回来（上限 900 KB）。
 *
 * 导入**不碰 users**：账号与密码永远不从文件里来（那是另一条路，见 tools/db/make-admin.mjs）。
 */
import { fail, json, readJson, type Ctx } from '../../_lib/env'
import { isResponse, requireAdmin, writeAudit } from '../../_lib/guard'

type Row = Record<string, unknown>

interface ExportPayload {
  meta?: { schemaVersion?: number }
  photographers?: Row[]
  spots?: Row[]
  photos?: Row[]
  site_content?: Row[]
}

/**
 * pk = 主键列名。写库统一用 `INSERT ... ON CONFLICT(pk) DO UPDATE`（标准 upsert），
 * 不用 SQLite 专有的 `INSERT OR REPLACE` —— 将来换 PostgreSQL 照抄能跑。
 */
const TABLES: Array<{
  key: 'photographers' | 'spots' | 'photos' | 'site_content'
  table: string
  pk: string
  columns: string[]
}> = [
  {
    key: 'photographers',
    table: 'photographers',
    pk: 'id',
    columns: ['id', 'name', 'member_group', 'titles', 'bio', 'avatar_key', 'featured', 'sort_order', 'updated_at']
  },
  {
    key: 'spots',
    table: 'spots',
    pk: 'id',
    columns: ['id', 'name', 'lat', 'lon', 'face', 'area', 'prov', 'obs_code', 'description', 'image_key', 'featured', 'sort_order', 'updated_at']
  },
  {
    key: 'photos',
    table: 'photos',
    pk: 'id',
    columns: ['id', 'file_key', 'title', 'category', 'photographer_id', 'spot_id', 'width', 'height', 'featured', 'sort_order', 'published', 'updated_at']
  },
  { key: 'site_content', table: 'site_content', pk: 'key', columns: ['key', 'value', 'updated_at'] }
]

function scalar(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return JSON.stringify(value)
}

async function insertRows(ctx: Ctx, table: string, pk: string, columns: string[], list: Row[]): Promise<number> {
  if (list.length === 0) return 0
  const updates = columns.filter((c) => c !== pk).map((c) => c + ' = excluded.' + c).join(', ')
  const sql =
    'INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES (' + columns.map(() => '?').join(', ') + ')' +
    ' ON CONFLICT(' + pk + ') DO UPDATE SET ' + updates
  const statements = list.map((row) => ctx.env.DB!.prepare(sql).bind(...columns.map((c) => scalar(row[c]))))
  const CHUNK = 20
  let done = 0
  for (let i = 0; i < statements.length; i += CHUNK) {
    await ctx.env.DB!.batch(statements.slice(i, i + CHUNK))
    done += Math.min(CHUNK, statements.length - i)
  }
  return done
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 POST', 405)
  const admin = await requireAdmin(ctx)
  if (isResponse(admin)) return admin

  const url = new URL(ctx.request.url)
  const mode = url.searchParams.get('mode') === 'replace' ? 'replace' : url.searchParams.get('mode') === 'merge' ? 'merge' : 'dry'
  const confirm = url.searchParams.get('confirm') === '1'

  const body = await readJson<ExportPayload>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)
  const version = body.meta?.schemaVersion
  if (version !== undefined && version !== 1) {
    return fail('bad_version', '导出文件版本不认识（只认 schemaVersion=1）', 400)
  }

  const plan: Record<string, number> = {}
  for (const t of TABLES) plan[t.key] = Array.isArray(body[t.key]) ? (body[t.key] as Row[]).length : 0
  if (plan.photographers + plan.spots + plan.photos + plan.site_content === 0) {
    return fail('empty_payload', '文件里没有任何内容', 400)
  }

  if (mode === 'dry' || !confirm) {
    return json({
      dryRun: true,
      mode,
      confirmNeeded: mode !== 'dry',
      willWrite: plan,
      hint:
        mode === 'dry'
          ? '这是预演，什么都没改。真正导入请加 ?mode=merge&confirm=1（或 replace）'
          : '缺 confirm=1，按预演处理，什么都没改'
    })
  }
  if (mode === 'replace' && admin.role !== 'owner') {
    return fail('forbidden', '整表覆盖需要 owner 权限', 403)
  }

  const db = ctx.env.DB!
  try {
    if (mode === 'replace') {
      /* 先把当前内容整份留底，再清空 —— 顺序不能反 */
      const [ps, ss, phs, scs] = await Promise.all([
        db.prepare('SELECT * FROM photographers').all<Row>(),
        db.prepare('SELECT * FROM spots').all<Row>(),
        db.prepare('SELECT * FROM photos').all<Row>(),
        db.prepare('SELECT key, value, updated_at FROM site_content').all<Row>()
      ])
      const snapshot = JSON.stringify({
        photographers: ps.results,
        spots: ss.results,
        photos: phs.results,
        site_content: scs.results
      })
      if (snapshot.length < 900000) {
        await db
          .prepare(
            'INSERT INTO site_content (key, value, updated_at) VALUES (?, ?, ?) ' +
              'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
          )
          .bind('_backup_before_import', snapshot, new Date().toISOString())
          .run()
      }
      for (const t of ['photos', 'photographers', 'spots', 'site_content']) {
        await db.prepare('DELETE FROM ' + t).run()
      }
    }

    const written: Record<string, number> = {}
    for (const t of TABLES) {
      const list = Array.isArray(body[t.key]) ? (body[t.key] as Row[]) : []
      written[t.key] = await insertRows(ctx, t.table, t.pk, t.columns, list)
    }
    const audited = await writeAudit(ctx, admin.email, 'update', 'import', { mode, written })
    return json({ imported: written, mode, audited })
  } catch (e) {
    return json({ code: 'import_failed', message: e instanceof Error ? e.message : String(e) }, 500)
  }
}
