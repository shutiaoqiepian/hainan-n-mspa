#!/usr/bin/env node
/**
 * 把线上内容整份导出到本地（备份用，不写数据库）。
 *
 * 用法：
 *   node tools/db/backup-remote.mjs <邮箱> '<密码>'
 *
 * 产物：db/backups/export-YYYYMMDD-HHmm.json（已在 .gitignore 里，不进仓库）
 * 注意：文件里**没有密码哈希**，只有公开内容 + 账号的邮箱/角色。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ORIGIN = process.env.MSPA_ORIGIN || 'https://hainan-n-mspa.pages.dev'
const [email, password] = process.argv.slice(2)
if (!email || !password) {
  console.error("用法: node tools/db/backup-remote.mjs <邮箱> '<密码>'")
  process.exit(1)
}

const login = await fetch(ORIGIN + '/api/admin/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password })
})
if (!login.ok) {
  console.error('登录失败：HTTP ' + login.status + ' ' + (await login.text()))
  process.exit(1)
}
const cookie = (login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie')])
  .filter(Boolean)
  .map((c) => String(c).split(';')[0])
  .join('; ')

const res = await fetch(ORIGIN + '/api/admin/export', { headers: { cookie } })
if (!res.ok) {
  console.error('导出失败：HTTP ' + res.status + ' ' + (await res.text()))
  process.exit(1)
}
const payload = await res.json()
const data = payload.data

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = join(ROOT, 'db', 'backups')
mkdirSync(dir, { recursive: true })
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')
const file = join(dir, 'export-' + stamp + '.json')
writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')

console.log('已导出：' + file)
console.log('内容：' + JSON.stringify(data.meta?.counts ?? {}))
