/**
 * POST /api/member-submissions —— 成员自助提交/更新资料（公开，进审核队列）
 *
 * 谁都能填，但**填了不会立刻上线**，要管理员在后台点「通过」。
 * 三道防滥用：
 *   1. 蜜罐字段 `website`：正常用户看不到也填不到，填了就当机器人（假装成功，不入库）；
 *   2. 同一个 IP 每小时最多 3 条（只存 IP 的哈希，不存原始 IP）；
 *   3. 字段长度/条数上限。
 */
import { fail, json, readJson, type Ctx } from '../_lib/env'

interface Body {
  name?: string
  group?: string
  titles?: unknown
  bio?: string
  /** 蜜罐：真人不会填 */
  website?: string
}

const MAX_TITLES = 6
const MAX_TITLE_LEN = 40
const MAX_BIO = 200
const MAX_PER_HOUR = 3

async function ipHash(ctx: Ctx): Promise<string> {
  const ip =
    ctx.request.headers.get('cf-connecting-ip') ||
    ctx.request.headers.get('x-forwarded-for') ||
    'unknown'
  const secret = ctx.env.SESSION_SECRET || 'mspa'
  const bytes = new TextEncoder().encode(ip + '|' + secret)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只支持 POST', 405)
  if (!ctx.env.DB) return fail('no_db', '数据库没绑定', 503)

  const body = await readJson<Body>(ctx.request)
  if (!body) return fail('bad_json', '请求体不是合法 JSON', 400)

  /* 蜜罐：机器人填了 website，就给它一个「成功」的假象，不写库 */
  if ((body.website || '').trim()) return json({ id: '', status: 'pending' }, 201)

  const name = (body.name || '').trim()
  if (name.length < 1 || name.length > 20) return fail('bad_name', '名字请填 1–20 个字', 400)
  const group = body.group === 'core' ? 'core' : 'community'
  const rawTitles = Array.isArray(body.titles) ? body.titles : []
  const titles = rawTitles
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim())
    .filter(Boolean)
  if (titles.length > MAX_TITLES) return fail('too_many_titles', `头衔最多 ${MAX_TITLES} 条`, 400)
  if (titles.some((t) => t.length > MAX_TITLE_LEN)) return fail('title_too_long', `每条头衔最多 ${MAX_TITLE_LEN} 字`, 400)
  const bio = (body.bio || '').trim()
  if (bio.length > MAX_BIO) return fail('bio_too_long', `简介最多 ${MAX_BIO} 字`, 400)

  const hash = await ipHash(ctx)
  const since = new Date(Date.now() - 3600 * 1000).toISOString()
  const row = await ctx.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM member_submissions WHERE ip_hash = ? AND submitted_at > ?'
  )
    .bind(hash, since)
    .first<{ n: number }>()
  if (Number(row?.n || 0) >= MAX_PER_HOUR) {
    return fail('rate_limited', '提交太频繁了，过一会儿再试', 429)
  }

  const id = 'sub-' + crypto.randomUUID().slice(0, 8)
  await ctx.env.DB.prepare(
    'INSERT INTO member_submissions (id, name, member_group, titles, bio, status, note, photographer_id, ip_hash, submitted_at) ' +
      "VALUES (?, ?, ?, ?, ?, 'pending', '', NULL, ?, ?)"
  )
    .bind(id, name, group, JSON.stringify(titles), bio, hash, new Date().toISOString())
    .run()

  return json({ id, status: 'pending' }, 201)
}
