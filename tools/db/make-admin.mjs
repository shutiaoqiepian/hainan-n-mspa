#!/usr/bin/env node
/**
 * 生成第一个管理员的 INSERT 语句（不接触数据库，只算哈希）。
 *
 * 用法：
 *   node tools/db/make-admin.mjs you@example.com '你的密码'
 *
 * 把输出的 SQL 粘到 D1 控制台执行即可。密码不会出现在仓库里。
 */
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [email, password] = process.argv.slice(2)
if (!email || !password) {
  console.error("用法: node tools/db/make-admin.mjs <邮箱> '<密码>'")
  process.exit(1)
}
if (password.length < 10) {
  console.error('密码至少 10 位（这是管理后台，不是论坛账号）')
  process.exit(1)
}

const ROOT = process.cwd()
const tmp = mkdtempSync(path.join(tmpdir(), 'mspa-admin-'))
const entry = path.join(tmp, 'entry.ts')
const authPath = path.join(ROOT, 'functions/_lib/auth.ts').replace(/\\/g, '/')
writeFileSync(entry, "export * from '" + authPath + "'\n")

await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  outfile: path.join(tmp, 'out.mjs'),
  platform: 'node',
  logLevel: 'silent'
})

const { hashPassword } = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href)
const hash = await hashPassword(password)
const id = 'u-' + email.split('@')[0].replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 12) || 'u-owner'
const now = new Date().toISOString()

console.log('-- 在 D1 控制台执行下面这条 SQL 创建管理员 --')
console.log(
  "INSERT INTO users (id, email, role, password_hash, created_at) VALUES ('" +
    id + "', '" + email.trim().toLowerCase() + "', 'owner', '" + hash + "', '" + now + "');"
)
console.log('-- 密码明文没有被保存到任何文件里 --')
