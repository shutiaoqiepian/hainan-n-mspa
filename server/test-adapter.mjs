#!/usr/bin/env node
/**
 * Node 适配器自测：不连数据库，只验证「HTTP 层可搬」。
 *
 * 覆盖：
 *   1. /api/health 200 且是 JSON、服务名对；
 *   2. 不存在的路径 → 404；
 *   3. 方法不对（POST /api/health）→ 405；
 *   4. /api/admin/session 无 Cookie → 401（说明鉴权链路也在）。
 *
 * 跑法：node server/build.mjs && node server/test-adapter.mjs
 */
import { spawn } from 'node:child_process'
import path from 'node:path'

const PORT = 8791 + Math.floor(Math.random() * 100)
const child = spawn(process.execPath, [path.join('server', 'node-server.mjs')], {
  env: { ...process.env, PORT: String(PORT), SESSION_SECRET: 'test-secret-only-for-local' },
  stdio: 'ignore'
})

const base = 'http://127.0.0.1:' + PORT
let failures = 0

async function waitReady(tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      await fetch(base + '/api/health')
      return true
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  return false
}

function check(name, ok, extra = '') {
  if (ok) console.log('✓ ' + name)
  else {
    console.log('✗ ' + name + (extra ? '  → ' + extra : ''))
    failures++
  }
}

try {
  if (!(await waitReady())) throw new Error('服务没起来')

  const health = await fetch(base + '/api/health')
  const healthBody = await health.json()
  check('/api/health 返回 200', health.status === 200, 'status=' + health.status)
  check('体检内容是 JSON 且服务名正确', healthBody?.data?.service === '18n-mspa-api', JSON.stringify(healthBody).slice(0, 120))
  check('没接数据库时如实报告 dbBound:false', healthBody?.data?.dbBound === false)

  const missing = await fetch(base + '/api/not-exist')
  check('不存在的接口返回 404', missing.status === 404, 'status=' + missing.status)

  const wrongMethod = await fetch(base + '/api/health', { method: 'POST', body: '{}' })
  check('方法不对返回 405', wrongMethod.status === 405, 'status=' + wrongMethod.status)

  const noAuth = await fetch(base + '/api/admin/session')
  check('未登录访问管理接口返回 401', noAuth.status === 401, 'status=' + noAuth.status)

  console.log(failures === 0 ? '\n✅ Node 适配器自测全部通过（HTTP 层可搬）' : '\n❌ 有 ' + failures + ' 项没过')
} catch (e) {
  console.error('自测异常：' + (e instanceof Error ? e.message : String(e)))
  failures++
} finally {
  child.kill()
}

process.exit(failures === 0 ? 0 : 1)
