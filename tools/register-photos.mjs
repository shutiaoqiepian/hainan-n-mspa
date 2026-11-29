/**
 * 把 images/ 里还没登记的照片自动加进 src/data/photos.ts。
 *
 * 由 4-加图一键.bat 调用；也可以单独跑：node tools/register-photos.mjs
 *
 * 只做一件事：找出 images/ 里有、photos.ts 里没有的 .jpg/.jpeg，
 * 在数组开头插一段「待分类」区块，标题先用文件名，分类留空，作者默认薯条切片。
 * 标题和分类随后在 photos.ts 里手工改 —— 脚本不猜题材，猜错比留空更糟。
 *
 * 文件名里的单引号会转义，带空格的文件名照常可用（页面侧已做 encodeURI）。
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, dirname, basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const photosPath = join(ROOT, 'src/data/photos.ts')
const imagesDir = join(ROOT, 'images')

const source = readFileSync(photosPath, 'utf8')
const registered = new Set([...source.matchAll(/f:\s*'([^']+)'/g)].map((m) => m[1]))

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

if (!fresh.length) {
  console.log('没有新照片需要登记。')
  process.exit(0)
}

const quote = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const lines = fresh.map((f) => {
  const title = basename(f, extname(f))
  return `  { f: '${quote(f)}', t: '${quote(title)}', c: '', a: '薯条切片' },`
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
const block = '  // ---------- 待分类（新加，请改标题与分类） ----------' + nl +
  lines.join(nl) + nl
const out = source.slice(0, insertAt) + block + source.slice(insertAt)
writeFileSync(photosPath, out, 'utf8')

console.log(`已登记 ${fresh.length} 张新照片：`)
fresh.forEach((f) => console.log('  ' + f))
console.log('去 src/data/photos.ts 把「待分类」那几行的 t（标题）和 c（分类）改掉。')
