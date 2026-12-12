#!/usr/bin/env node
/**
 * Node 版接口服务器（M4 服务器化预备）
 *
 * 它做的事只有一件：把 HTTP 请求翻译成接口处理函数认识的样子，再把结果写回去。
 * 所以「搬到自己的服务器」= 静态文件交给 Nginx + 这个进程跑 /api。**页面代码一行不用改。**
 *
 * 跑法：
 *   node server/build.mjs && node server/node-server.mjs
 *   PORT=8787 node server/node-server.mjs
 *
 * 环境变量：
 *   PORT            端口，默认 8787
 *   SESSION_SECRET  登录 Cookie 的签名密钥（必填，缺失则管理接口全部 503）
 *   DATABASE_URL    预留：接 PostgreSQL 时用（当前版本还没接数据库驱动）
 *
 * ⚠️ 当前版本的**已知边界**（不装作有）：
 *   · 没有数据库驱动：`env.DB` 为空，所以 /api/health 会如实报告 `dbBound:false`，
 *     读内容的接口会返回 503。这一版验证的是「HTTP 层能不能搬」，不是「数据层能不能跑」。
 *   · 接数据库要额外加一个驱动（pg / better-sqlite3），属于新依赖，需要单独决定。
 */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIST_FILE = path.join(HERE, 'dist', 'api.mjs')
if (!existsSync(DIST_FILE)) {
  console.error('缺 server/dist/api.mjs，先跑：node server/build.mjs')
  process.exit(1)
}
const { dispatch } = await import(pathToFileURL(DIST_FILE).href)

const PORT = Number(process.env.PORT || 8787)
const env = {
  SESSION_SECRET: process.env.SESSION_SECRET || '',
  /* 预留：将来接上 PostgreSQL 后，这里放一个与 D1 API 同形状的适配器 */
  DB: undefined
}

/** 把 node 的请求体收成 Buffer（只在有 body 的方法上读） */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

const server = createServer(async (req, res) => {
  try {
    const host = req.headers.host || 'localhost:' + PORT
    const url = 'http://' + host + (req.url || '/')
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const body = hasBody ? await readBody(req) : undefined

    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: body && body.length > 0 ? body : undefined
    })
    const response = await dispatch(request, env)

    const headers = {}
    response.headers.forEach((value, key) => {
      headers[key] = value
    })
    res.writeHead(response.status, headers)
    const buffer = Buffer.from(await response.arrayBuffer())
    res.end(buffer)
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: { code: 'server_error', message: e instanceof Error ? e.message : String(e) } }))
  }
})

server.listen(PORT, () => {
  console.log('接口服务已启动：http://127.0.0.1:' + PORT + '/api/health')
  if (!env.SESSION_SECRET) console.log('⚠️ 没设 SESSION_SECRET：管理接口会返回 503（体检与公开接口不受影响）')
  if (!env.DB) console.log('⚠️ 没接数据库：/api/health 会报 dbBound:false（这一版只验证 HTTP 层可搬）')
})
