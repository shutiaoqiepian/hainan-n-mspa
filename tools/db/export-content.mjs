#!/usr/bin/env node
/**
 * 把现有内容（TS/JSON 常量）导出成一份标准数据文件 db/seed.json。
 *
 * 为什么要有这一步：内容现在写死在 `src/data/*` 里，数据库要的是「数据」而不是「代码」。
 * 导出后，本文件就是**内容快照**：既能灌进 D1，也能在本地 SQLite 验证，
 * 还能作为迁移/备份的中间格式（换 PostgreSQL 也是这份 JSON 再导一次）。
 *
 * 用法：
 *   node tools/db/export-content.mjs            # 输出 db/seed.json
 *   node tools/db/export-content.mjs --out x.json
 */
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const outArg = process.argv.indexOf('--out')
const OUT = path.resolve(ROOT, outArg > -1 ? process.argv[outArg + 1] : 'db/seed.json')
const NOW = new Date().toISOString()

const tmp = mkdtempSync(path.join(tmpdir(), 'mspa-export-'))
const entry = path.join(tmp, 'entry.ts')
writeFileSync(
  entry,
  [
    "export { PHOTOS } from '@/data/photos'",
    "export { MEMBERS } from '@/data/members'",
    "export { SPOTS } from '@/data/forecast/spots'",
    "export { PHOTO_SIZES } from '@/data/photo-sizes'"
  ].join('\n')
)

await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  outfile: path.join(tmp, 'out.mjs'),
  platform: 'node',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'silent'
})

const mod = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href)
const { PHOTOS, MEMBERS, SPOTS, PHOTO_SIZES } = mod

const pad = (n, w = 4) => String(n).padStart(w, '0')

/* ---------- 摄影师 ---------- */
const photographers = MEMBERS.map((m, i) => ({
  id: m.id,
  name: m.name,
  member_group: m.group,
  titles: m.titles ?? [],
  bio: '',
  avatar_key: null,
  featured: m.group === 'core' ? 1 : 0,
  sort_order: i,
  updated_at: NOW
}))

const idByName = new Map(photographers.map((p) => [p.name, p.id]))

/* ---------- 机位 ---------- */
const spots = SPOTS.map((s, i) => ({
  id: 's-' + pad(i + 1),
  name: s.n,
  lat: s.lat,
  lon: s.lon,
  face: s.face,
  area: s.area,
  prov: s.prov,
  obs_code: s.obs ?? null,
  description: '',
  image_key: null,
  featured: 0,
  sort_order: i,
  updated_at: NOW
}))

/* ---------- 作品 ---------- */
const photos = PHOTOS.map((p, i) => {
  const size = PHOTO_SIZES[p.f] || null
  return {
    id: 'p-' + pad(i + 1),
    file_key: 'images/' + p.f,
    title: p.t || '',
    category: p.c || '',
    photographer_id: idByName.get(p.a) ?? null,
    spot_id: null,
    width: size ? size.w : null,
    height: size ? size.h : null,
    featured: 0,
    sort_order: i,
    published: 1,
    updated_at: NOW
  }
})

const seed = {
  meta: {
    generated_at: NOW,
    source: 'src/data/{photos,members,photo-sizes}.ts + src/data/forecast/spots.json',
    schema_version: 1
  },
  photographers,
  spots,
  photos,
  site_content: []
}

mkdirSync(path.dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(seed, null, 2), 'utf8')

const missingAuthor = photos.filter((p) => !p.photographer_id && p.title !== '').length
console.log('导出完成：', path.relative(ROOT, OUT))
console.log('  摄影师', photographers.length)
console.log('  机位  ', spots.length, '（含机场观测点）', spots.filter((s) => s.obs_code).length)
console.log('  作品  ', photos.length, '（缺尺寸', photos.filter((p) => p.width == null).length, '条）')
if (missingAuthor) console.log('  ⚠ 未匹配到摄影师的署名:', missingAuthor)
