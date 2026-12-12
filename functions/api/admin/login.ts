/**
 * POST /api/admin/login
 * 自建登录：邮箱 + 密码 → 校验 PBKDF2 哈希 → 下发 HMAC 签名 Cookie。
 *
 * 安全要点：
 *   · 密码明文只在这一次请求里出现，不落日志、不入库；
 *   · 失败统一返回「邮箱或密码不对」，不区分「用户不存在」和「密码错」，避免枚举账号；
 *   · 同一邮箱连续失败 5 次后延迟 30 秒（Workers 单实例内存；多实例下是尽力而为）；
 *   · 成功后写 last_login_at。
 */
import { fail, json, readJson, type Ctx } from '../../_lib/env'
import { hashPassword, sessionCookie, signSession, verifyPassword } from '../../_lib/auth'

interface Body { email?: string; password?: string }

/** 失败计数：仅用于同一 isolate 内的快速限速（不代替真实验证码） */
const failures = new Map<string, { n: number; until: number }>()

export const onRequest = async (ctx: Ctx): Promise<Response> => {
  if (ctx.request.method !== 'POST') return fail('method_not_allowed', '只接受 POST', 405)

  const db = ctx.env?.DB
  const secret = ctx.env?.SESSION_SECRET
  if (!db) return fail('db_not_bound', '数据库尚未绑定', 503)
  if (!secret) return fail('secret_missing', '服务端缺少 SESSION_SECRET 环境变量', 500)

  const body = await readJson<Body>(ctx.request)
  const email = (body?.email || '').trim().toLowerCase()
  const password = body?.password || ''
  if (!email || !password) return fail('bad_request', '请填写邮箱和密码', 400)

  const now = Date.now()
  const f = failures.get(email)
  if (f && f.n >= 5 && now < f.until) {
    return fail('too_many_attempts', '尝试次数过多，请 ' + Math.ceil((f.until - now) / 1000) + ' 秒后再试', 429)
  }

  try {
    const user = await db
      .prepare('SELECT id, email, role, password_hash FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string; email: string; role: string; password_hash: string }>()

    const ok = user ? await verifyPassword(password, user.password_hash) : false
    if (!user || !ok) {
      const next = { n: (f?.n || 0) + 1, until: now + 30000 }
      failures.set(email, next)
      return fail('invalid_credentials', '邮箱或密码不对', 401)
    }

    failures.delete(email)
    const token = await signSession({ sub: user.id, role: user.role, exp: now + 7 * 86400000 }, secret)
    await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(new Date(now).toISOString(), user.id).run()

    return json(
      { id: user.id, email: user.email, role: user.role },
      200,
      { 'set-cookie': sessionCookie(token) }
    )
  } catch (e) {
    return fail('login_failed', e instanceof Error ? e.message : '登录失败', 500)
  }
}

/** 供工具脚本生成初始管理员（保持同一套哈希格式） */
export { hashPassword }
