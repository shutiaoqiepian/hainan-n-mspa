/**
 * POST /api/setup —— 一次性初始化接口（临时，用完即删）
 *
 * 背景：Cloudflare 控制台在这次操作中渲染异常，D1 控制台无法粘贴 120 KB 的初始化数据，
 * 所以改用「由函数代跑」的方式完成建表 + 灌数据。设计上刻意做窄：
 *
 *   1. 只接受 POST，且必须带 x-setup-token 头，值等于环境变量 SESSION_SECRET；
 *   2. 不会执行任意查询：schema 只接受建表/建索引语句，数据只接受四张表的行；
 *   3. 全部写入都是幂等的（INSERT OR REPLACE），重复调用不会产生重复行；
 *   4. 初始化完成后本文件会从仓库删除，下一次部署起这个路由就不存在了。
 *
 * 用完之后：删掉本文件 → 提交 → 部署，接口即消失（见 docs/governance/M3-PLAN.md）。
 */
import { fail, json, readJson, type Ctx } from '../_lib/env'

type Row = Record<string, string | number | null>

interface SetupBody {
  /** db/schema.sql 的全文 */
  schemaSql?: string
  /** db/seed.json 的四张表数据 */
  seed?: {
    photographers?: Row[]
    spots?: Row[]
    photos?: Row[]
    site_content?: Row[]
  }
  /** 首个管理员（密码哈希由 tools/db/make-admin.mjs 在本地算好，明文不经过网络） */
  admin?: { id: string; email: string; passwordHash: string }
}

/** 去掉行注释后按分号切语句（D1 的 exec() 按行执行，多行建表语句会报 incomplete input，所以自己切） */
function splitStatements(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** 只允许建表 / 建索引 / PRAGMA，防止这个临时接口变成任意 SQL 执行器 */
function schemaLooksSafe(statements: string[]): boolean {
  if (statements.length === 0 || statements.length > 200) return false
  return statements.every((s) => /^(PRAGMA\s+foreign_keys\s*=\s*ON|CREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX)\s+IF\s+NOT\s+EXISTS\s+\w+)/i.test(s))
}

/** 把一个 JS 值转成可以 bind 的标量（对象/数组存 JSON 字符串） */
function scalar(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return JSON.stringify(value)
}

/** 按表名生成 INSERT OR REPLACE，列名取第一行并集，避免漏列 */
async function insertRows(ctx: Ctx, table: string, rows: Row[]): Promise<number> {
  if (rows.length === 0) return 0
  const columns: string[] = []
  for (const row of rows) {
    for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key)
  }
  const placeholders = columns.map(() => '?').join(', ')
  const sql =
    'INSERT OR REPLACE INTO ' + table + ' (' + columns.join(', ') + ') VALUES (' + placeholders + ')'
  const db = ctx.env.DB!
  const statements = rows.map((row) =>
    db.prepare(sql).bind(...columns.map((column) => scalar(row[column])))
  )
  const CHUNK = 20
  let done = 0
  for (let i = 0; i < statements.length; i += CHUNK) {
    await db.batch(statements.slice(i, i + CHUNK))
    done += Math.min(CHUNK, statements.length - i)
  }
  return done
}

async function countOf(ctx: Ctx, table: string): Promise<number | null> {
  try {
    const row = await ctx.env.DB!.prepare('SELECT COUNT(*) AS n FROM ' + table).first<{ n: number }>()
    return row ? Number(row.n) : null
  } catch {
    return null
  }
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  const method = ctx.request.method.toUpperCase()
  if (method !== 'POST') return fail('method_not_allowed', '这个接口只接受 POST', 405)

  const secret = ctx.env.SESSION_SECRET
  if (!secret) return fail('not_configured', '环境变量 SESSION_SECRET 没配置，接口不可用', 503)
  const token = ctx.request.headers.get('x-setup-token') || ''
  if (token !== secret) return fail('forbidden', '令牌不对', 403)

  if (!ctx.env.DB) return fail('no_db', 'D1 绑定 DB 不存在', 503)

  const body = await readJson<SetupBody>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)

  const report: Record<string, unknown> = {}

  if (body.schemaSql) {
    const statements = splitStatements(body.schemaSql)
    if (!schemaLooksSafe(statements)) {
      return fail('unsafe_schema', 'schemaSql 里出现了建表/建索引以外的语句，已拒绝', 400)
    }
    try {
      for (const statement of statements) {
        await ctx.env.DB.prepare(statement).run()
      }
      report.schema = 'ok'
      report.schemaStatements = statements.length
    } catch (e) {
      report.schema = 'failed'
      report.schemaError = e instanceof Error ? e.message : String(e)
      return json(report, 500)
    }
  }

  if (body.seed) {
    try {
      report.photographers = await insertRows(ctx, 'photographers', body.seed.photographers ?? [])
      report.spots = await insertRows(ctx, 'spots', body.seed.spots ?? [])
      report.photos = await insertRows(ctx, 'photos', body.seed.photos ?? [])
      report.site_content = await insertRows(ctx, 'site_content', body.seed.site_content ?? [])
    } catch (e) {
      report.seedError = e instanceof Error ? e.message : String(e)
      return json(report, 500)
    }
  }

  if (body.admin) {
    const admin = body.admin
    if (!admin.id || !admin.email || !admin.passwordHash) {
      return fail('bad_admin', 'admin 需要 id / email / passwordHash', 400)
    }
    try {
      await ctx.env.DB.prepare(
        "INSERT OR REPLACE INTO users (id, email, role, password_hash, created_at) VALUES (?, ?, 'owner', ?, ?)"
      )
        .bind(admin.id, admin.email.trim().toLowerCase(), admin.passwordHash, new Date().toISOString())
        .run()
      report.admin = 'ok'
    } catch (e) {
      report.adminError = e instanceof Error ? e.message : String(e)
      return json(report, 500)
    }
  }

  report.counts = {
    photographers: await countOf(ctx, 'photographers'),
    spots: await countOf(ctx, 'spots'),
    photos: await countOf(ctx, 'photos'),
    site_content: await countOf(ctx, 'site_content'),
    users: await countOf(ctx, 'users')
  }
  try {
    const listed = await ctx.env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all<{ name: string }>()
    report.tables = listed.results.map((row) => row.name)
  } catch (e) {
    report.tablesError = e instanceof Error ? e.message : String(e)
  }
  return json(report)
}
