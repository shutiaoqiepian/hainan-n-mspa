/**
 * 把 images/ 里还没登记的照片自动加进 src/data/photos.ts。
 *
 * 由 4-加图一键.bat 调用；也可以单独跑：node tools/register-photos.mjs 作者名
 *
 * 作者优先：分类一律留空（不影响作品墙显示，只是不进筛选按钮），
 * 作者从环境变量 PHOTO_AUTHOR 或第一个命令行参数读取，且必须匹配 members.ts
 * 里的 name / id；文件夹名就是作者名，这是最常用的入口。
 * 认不出成员名时默认署「薯条切片」（本机主人），要给别人就改文件夹名或 a 字段。
 *
 * 标题不用碰 photos.ts：从「标题.txt」读（一行：文件名=标题），没写就从文件名自动清理。
 * 标题.txt 放在拖进来的文件夹里；双击 bat 时读仓库根目录的那份。
 * 改完 标题.txt 重跑本脚本，已登记照片的标题也会一起更新。
 * 文件名里的单引号会转义，带空格的文件名照常可用（页面侧已做 encodeURI）。
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, dirname, basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const photosPath = join(ROOT, 'src/data/photos.ts')
const membersPath = join(ROOT, 'src/data/members.ts')
const imagesDir = join(ROOT, 'images')

const source = readFileSync(photosPath, 'utf8')
const memberSource = readFileSync(membersPath, 'utf8')
const registered = new Set([...source.matchAll(/f:\s*'([^']+)'/g)].map((m) => m[1]))

/* members.ts 里 id/name 成对出现；支持用 id 或显示名指定作者 */
const memberIds = [...memberSource.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1])
const memberNames = [...memberSource.matchAll(/name:\s*'([^']+)'/g)].map((m) => m[1])
const known = new Map()
memberIds.forEach((id, i) => {
  const name = memberNames[i] || id
  known.set(id.toLowerCase(), name)
  known.set(name.toLowerCase(), name)
})

const requested = (process.env.PHOTO_AUTHOR || process.argv[2] || '').trim()
const matched = requested && known.get(requested.toLowerCase())
/* 主人就是薯条切片：文件夹名不是成员名时默认署自己，不悬空成「待署名」 */
const DEFAULT_AUTHOR = '薯条切片'
const author = matched || DEFAULT_AUTHOR

/* 标题.txt：一行一个「文件名=标题」，# 或 // 开头是注释。文件不存在就用文件名。 */
const titlesPath = process.env.PHOTO_TITLES
  ? String(process.env.PHOTO_TITLES)
  : join(ROOT, '标题.txt')
const titles = new Map()
let titleCount = 0
try {
  const txt = readFileSync(titlesPath, 'utf8').replace(/^\uFEFF/, '')
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim()
    if (!key || !val) continue
    titles.set(key, val)
    titles.set(key.toLowerCase(), val)
    titleCount++
  }
} catch {
  if (process.env.PHOTO_TITLES) {
    console.log('提示：没找到标题文件 ' + titlesPath + '，标题改为从文件名生成。')
  }
}

const autoTitle = (filename) => {
  const base = basename(filename, extname(filename))
  let s = base
    .replace(/ 拷贝$| 副本$/g, '')
    .replace(/-?(?:已增强(?:-SR)?|DxO_DeepPRIME(?: XD2s_XD)?)/gi, '')
    .replace(/^(?:DSC|D81|IMG|DSCF|微信图片)[_-]/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s || /^[\d\s]+$/.test(s)) s = '新作品 ' + (s || base)
  return s
}
const titleFor = (f) => titles.get(f) || titles.get(f.toLowerCase()) || autoTitle(f)

/* images/ 里除了作品还混着二维码、首屏大图、 OG 封面 —— 这些被页面直接引用，
   不是作品，绝不能登记进作品墙。换成按「已被别处引用」自动排除，
   再加一份显式名单兜底（新加的辅助图可能暂时还没被代码引用）。 */
const NON_PHOTO = /^(二维码|hero-\d+|og-cover|readme-cover)/i
const allSource = ['src', 'shells']
  .flatMap((dir) => {
    try {
      return readdirSync(join(ROOT, dir), { recursive: true })
        .filter((f) => /\.(ts|vue|html|css)$/i.test(String(f)))
        /* photo-sizes.ts 是从 images/ 自动生成的，里面有全部图片名，
           拿它当「被引用」会把每张新照片都误排除，必须跳过。 */
        .filter((f) => !String(f).endsWith('photo-sizes.ts'))
        .map((f) => readFileSync(join(ROOT, dir, String(f)), 'utf8'))
    } catch {
      return []
    }
  })
  .join('\n')

const fresh = readdirSync(imagesDir)
  .filter((f) => /\.jpe?g$/i.test(f) && !registered.has(f))
  .filter((f) => !NON_PHOTO.test(f))
  .filter((f) => !allSource.includes(f))
  .sort((a, b) => a.localeCompare(b, 'zh-CN'))

if (!fresh.length && !titleCount) {
  console.log('没有新照片需要登记，也没有 标题.txt 可更新。')
  process.exit(0)
}

const quote = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const lines = fresh.map((f) => {
  const title = titleFor(f)
  return `  { f: '${quote(f)}', t: '${quote(title)}', c: '', a: '${quote(author)}' },`
})

/* photos.ts 在 Windows 上是 CRLF，锚点和插入块都按文件自己的换行符来，
   否则 indexOf 匹配不到（或插入后整份文件换行符混用，git diff 刷屏）。 */
const nl = source.includes('\r\n') ? '\r\n' : '\n'
const anchor = 'export const PHOTOS: readonly Photo[] = [' + nl
const at = source.indexOf(anchor)
if (at < 0) {
  console.error('找不到 PHOTOS 数组，没改动 photos.ts。')
  process.exit(1)
}

const insertAt = at + anchor.length
const label = '作者：' + author
const block = fresh.length
  ? '  // ---------- 新加作品 · ' + label + '（分类可稍后再填） ----------' + nl +
    lines.join(nl) + nl
  : ''
let out = source.slice(0, insertAt) + block + source.slice(insertAt)

/* 标题.txt 也能改已登记照片的标题：只替换同一行的 t 字段，其它字段一律不动。 */
let changedTitles = 0
if (titleCount) {
  const lineRe = /^(\s*\{\s*f:\s*')((?:\\.|[^'\\])+)(',\s*t:\s*')((?:\\.|[^'\\])*)('.*)$/
  out = out.split(nl).map((line) => {
    const m = line.match(lineRe)
    if (!m) return line
    const t = titles.get(m[2]) || titles.get(m[2].toLowerCase())
    if (!t || m[4] === quote(t)) return line
    changedTitles++
    return m[1] + m[2] + m[3] + quote(t) + m[5]
  }).join(nl)
}
writeFileSync(photosPath, out, 'utf8')

if (fresh.length) {
  console.log(`已登记 ${fresh.length} 张新照片，作者：${author}。`)
  fresh.forEach((f) => console.log('  ' + f + ' → ' + titleFor(f)))
} else {
  console.log('没有新照片，只按 标题.txt 更新已有标题。')
}
if (changedTitles) console.log('另更新了 ' + changedTitles + ' 条已有照片的标题。')
if (titleCount) console.log('标题文件：' + titlesPath)
else console.log('标题自动从文件名生成；想改标题就在照片文件夹里放 标题.txt（一行：文件名=标题），再跑一次。')
if (fresh.length) {
  if (!matched) {
    console.log('没识别到成员名，默认署「薯条切片」；要给别人就改文件夹名，或改 photos.ts 的 a 字段。')
  } else {
    console.log('分类 c 留空不影响展示；成员页会按作者自动出现作品条。')
  }
}
