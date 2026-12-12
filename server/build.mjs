#!/usr/bin/env node
/**
 * 把 functions/api/** 打包成一个可以在 Node 里跑的模块（M4 服务器化预备）
 *
 * 为什么需要「打包」：这些接口是 TypeScript，而且是按 Cloudflare 的文件路由组织的。
 * Node 不认文件路由，也不认 TS —— 所以这里做两件事：
 *   1. 读 `functions/_lib/routes.ts` 这张路由表（唯一真源）；
 *   2. 生成一张「路径 → 处理函数」的表，用 esbuild 打成 `server/dist/api.mjs`。
 *
 * 输出：server/dist/api.mjs（不进仓库，见 .gitignore）
 * 跑法：node server/build.mjs
 */
import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const DIST = path.join(ROOT, 'server', 'dist')
mkdirSync(DIST, { recursive: true })

/* 第一步：把路由表打包出来读（TS 不能直接 import） */
const tmp = mkdtempSync(path.join(tmpdir(), 'mspa-routes-'))
const routesEntry = path.join(tmp, 'routes.ts')
writeFileSync(routesEntry, "export * from '" + path.join(ROOT, 'functions/_lib/routes.ts').replace(/\\/g, '/') + "'\n")
await build({
  entryPoints: [routesEntry],
  bundle: true,
  format: 'esm',
  outfile: path.join(tmp, 'routes.mjs'),
  platform: 'node',
  logLevel: 'silent'
})
const { API_ROUTES } = await import(pathToFileURL(path.join(tmp, 'routes.mjs')).href)

/* 第二步：生成入口文件：静态 import 每个处理模块 + 一张分发表 */
const imports = API_ROUTES.map((r, i) => `import * as h${i} from '${path.join(ROOT, r.module).replace(/\\/g, '/')}'`)
const entries = API_ROUTES.map((r, i) => `  { path: ${JSON.stringify(r.path)}, methods: ${JSON.stringify(r.methods)}, auth: ${JSON.stringify(r.auth)}, handler: h${i}.onRequest }`)
const entrySource = `${imports.join('\n')}
import { API_ROUTES } from '${path.join(ROOT, 'functions/_lib/routes.ts').replace(/\\/g, '/')}'

/** 路由表：路径里的 :id 会变成参数 */
export const ROUTES = [
${entries.join(',\n')}
]

export { API_ROUTES }

function match(routePath, pathname) {
  const a = routePath.split('/').filter(Boolean)
  const b = pathname.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

/**
 * 唯一入口：给一个标准 Request，返回标准 Response。
 * 和 Cloudflare Pages Functions 的 ctx 形状保持一致，所以处理函数一行都不用改。
 */
export async function dispatch(request, env) {
  const url = new URL(request.url)
  for (const route of ROUTES) {
    const params = match(route.path, url.pathname)
    if (!params) continue
    if (!route.methods.includes(request.method)) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'method_not_allowed', message: '只支持 ' + route.methods.join(' / ') } }), {
        status: 405,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      })
    }
    return route.handler({ request, env, params })
  }
  return new Response(JSON.stringify({ ok: false, error: { code: 'not_found', message: '没有这个接口' } }), {
    status: 404,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  })
}
`
const entryFile = path.join(tmp, 'entry.ts')
writeFileSync(entryFile, entrySource)

await build({
  entryPoints: [entryFile],
  bundle: true,
  format: 'esm',
  outfile: path.join(DIST, 'api.mjs'),
  platform: 'node',
  target: 'node20',
  logLevel: 'silent'
})

console.log('✅ 已生成 server/dist/api.mjs（' + API_ROUTES.length + ' 条接口）')
