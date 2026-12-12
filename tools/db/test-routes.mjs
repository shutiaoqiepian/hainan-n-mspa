#!/usr/bin/env node
/**
 * 校验「路由表 functions/_lib/routes.ts」与「实际文件 functions/api/**」一一对应。
 *
 * 为什么需要：Cloudflare 的文件路由是隐式的，漏登记在搬家当天才会暴露。
 * 这个测试把隐式约定变成显式契约：文件加了没登记 → 报错；登记了没文件 → 报错。
 *
 * 跑法：node tools/db/test-routes.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const TMP = mkdtempSync(path.join(tmpdir(), 'mspa-routes-'))
const entry = path.join(TMP, 'entry.ts')
const routesPath = path.join(ROOT, 'functions/_lib/routes.ts').replace(/\\/g, '/')
writeFileSync(entry, "export * from '" + routesPath + "'\n")

await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  outfile: path.join(TMP, 'out.mjs'),
  platform: 'node',
  logLevel: 'silent'
})
const { API_ROUTES } = await import(pathToFileURL(path.join(TMP, 'out.mjs')).href)

/** 把文件路径变成路由路径：functions/api/admin/photos/[id].ts → /api/admin/photos/:id */
function toRoute(rel) {
  let route = rel.replace(/^functions/, '').replace(/\.ts$/, '')
  route = route.replace(/\/index$/, '')
  route = route.replace(/\[([^\]]+)\]/g, ':$1')
  return route
}

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else if (entry.name.endsWith('.ts')) out.push(path.relative(ROOT, full).split(path.sep).join('/'))
  }
  return out
}

const files = (await walk(path.join(ROOT, 'functions/api'))).sort()
const declared = new Map(API_ROUTES.map((r) => [toRoute(r.module.replace(/^functions/, 'functions')), r]))

const problems = []
for (const file of files) {
  const route = toRoute(file)
  if (!declared.has(route)) problems.push('文件存在但路由表没登记：' + file + '（→ ' + route + '）')
}
for (const r of API_ROUTES) {
  const route = toRoute('functions' + r.path)
  if (!files.includes(r.module)) problems.push('路由表登记了但文件不存在：' + r.path + ' → ' + r.module)
  if (!r.methods.length) problems.push('路由没写方法：' + r.path)
  if (!r.note) problems.push('路由没写说明：' + r.path)
  void route
}

if (problems.length) {
  console.error('❌ 路由表与实际文件对不上（' + problems.length + ' 项）')
  for (const p of problems) console.error('   · ' + p)
  process.exit(1)
}

console.log('✅ 路由表校验通过：' + files.length + ' 个接口文件，全部已登记')
console.log('   ' + API_ROUTES.map((r) => r.methods.join('/') + ' ' + r.path).join('\n   '))
