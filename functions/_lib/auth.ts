/**
 * 自建登录的密码与会话工具（WebCrypto，无第三方依赖）
 *
 * 为什么不用 Cloudflare Access：免费版激活也要求绑定付款方式（2026-12-13 实测）。
 * 自建方案的安全性来自四件事：
 *   1. 密码只存 PBKDF2-SHA256 哈希（10 万次迭代 + 每用户随机 salt），不存明文；
 *   2. 会话是 HMAC 签名的 Cookie，HttpOnly + Secure + SameSite=Lax，前端脚本读不到；
 *   3. 签名密钥只存在服务端环境变量 SESSION_SECRET；
 *   4. 登录失败有等待（见 login.ts），避免暴力猜密码。
 */

const enc = new TextEncoder()
const ITER = 100000
export const SESSION_COOKIE = 'mspa_session'
const SESSION_DAYS = 7

function b64(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const b of arr) s += String.fromCharCode(b)
  return btoa(s)
}

function unb64(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, 256)
  return new Uint8Array(bits)
}

/** 生成可入库的密码哈希：pbkdf2:100000:<salt>:<hash> */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await pbkdf2(password, salt, ITER)
  return `pbkdf2:${ITER}:${b64(salt)}:${b64(hash)}`
}

/** 校验密码（常量时间比较，避免时序泄露） */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
  const iter = Number(parts[1])
  if (!Number.isFinite(iter) || iter < 10000) return false
  const salt = unb64(parts[2])
  const expect = unb64(parts[3])
  const got = await pbkdf2(password, salt, iter)
  if (got.length !== expect.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ expect[i]
  return diff === 0
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** 签发会话值：base64(payload).base64(sig) */
export async function signSession(payload: { sub: string; role: string; exp: number }, secret: string): Promise<string> {
  const body = b64(enc.encode(JSON.stringify(payload)))
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body))
  return body + '.' + b64(sig)
}

/** 校验会话；签名不对 / 过期 / 结构不对都返回 null */
export async function verifySession(token: string, secret: string, nowMs = Date.now()): Promise<{ sub: string; role: string; exp: number } | null> {
  const dot = token.indexOf('.')
  if (dot < 0) return null
  const body = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64(sig), enc.encode(body))
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(unb64(body)))
    if (!payload || typeof payload.exp !== 'number' || payload.exp < nowMs) return null
    if (typeof payload.sub !== 'string') return null
    return payload
  } catch {
    return null
  }
}

/** 生成 Set-Cookie 头 */
export function sessionCookie(token: string, maxAgeSec = SESSION_DAYS * 86400): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`
}

export function clearCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

/** 从请求里取会话（给管理接口用） */
export async function currentUser(req: Request, secret: string | undefined) {
  if (!secret) return null
  const raw = req.headers.get('cookie') || ''
  const hit = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(SESSION_COOKIE + '='))
  if (!hit) return null
  return verifySession(hit.slice(SESSION_COOKIE.length + 1), secret)
}
