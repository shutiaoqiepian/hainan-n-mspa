// 本地验证自建登录的密码学部分（不需要部署、不需要 D1）
// 跑法：node tools/db/test-auth.mjs
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const tmp = mkdtempSync(path.join(tmpdir(), 'mspa-auth-'))
const entry = path.join(tmp, 'entry.ts')
const authPath = path.join(ROOT, 'functions/_lib/auth.ts').replace(/\\/g, '/')
writeFileSync(entry, "export * from '" + authPath + "'\n")

await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  outfile: path.join(tmp, 'out.mjs'),
  platform: 'node',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'silent'
})

const m = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href)
let fail = 0
const check = (name, ok, extra = '') => {
  console.log((ok ? '  ✅ ' : '  ❌ ') + name + (extra ? '  ' + extra : ''))
  if (!ok) fail++
}

console.log('=== 密码哈希 ===')
const h1 = await m.hashPassword('椰青-test-123')
const h2 = await m.hashPassword('椰青-test-123')
check('哈希格式是 pbkdf2:100000:salt:hash', /^pbkdf2:100000:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(h1), h1.slice(0, 24) + '…')
check('同一密码两次哈希不同（有随机 salt）', h1 !== h2)
check('正确密码可通过', await m.verifyPassword('椰青-test-123', h1))
check('错误密码被拒', !(await m.verifyPassword('椰青-test-124', h1)))
check('篡改哈希被拒', !(await m.verifyPassword('椰青-test-123', h1.slice(0, -2) + 'AA')))
check('格式非法直接 false', !(await m.verifyPassword('x', 'not-a-hash')))

console.log('=== 会话签名 ===')
const secret = 'test-secret-0123456789'
const token = await m.signSession({ sub: 'u-1', role: 'owner', exp: Date.now() + 60000 }, secret)
check('能签发', token.includes('.'))
const ok = await m.verifySession(token, secret)
check('能校验并取回身份', ok && ok.sub === 'u-1' && ok.role === 'owner')
check('换密钥即失效', !(await m.verifySession(token, 'other-secret')))
check('改一个字符即失效', !(await m.verifySession(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), secret)))
const expired = await m.signSession({ sub: 'u-1', role: 'owner', exp: Date.now() - 1000 }, secret)
check('过期会话被拒', !(await m.verifySession(expired, secret)))
check('乱串被拒', !(await m.verifySession('abc', secret)))

console.log()
if (fail) {
  console.log('❌ ' + fail + ' 项未通过')
  process.exit(1)
}
console.log('✅ 全部通过：密码哈希与会话签名可用')
