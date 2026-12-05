/**
 * 按 src/data/members.ts 的成员名单，在项目根生成 待加图/<成员名>/ 文件夹。
 *
 * 由 5-生成成员文件夹.bat 调用；也可以单独跑：node tools/make-member-folders.mjs
 *
 * 本站没有后端数据库，members.ts 就是成员唯一事实来源。新增/改名成员后重跑一次即可。
 * 只创建文件夹，不删除、不重命名任何已有文件夹——里面可能有还没登记的照片。
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const membersPath = join(ROOT, 'src/data/members.ts')
const stageDir = join(ROOT, '待加图')

const source = readFileSync(membersPath, 'utf8')
const ids = [...source.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1])
const names = [...source.matchAll(/name:\s*'([^']+)'/g)].map((m) => m[1])
if (ids.length !== names.length) {
  console.error('members.ts 里 id 与 name 数量对不上（' + ids.length + ' / ' + names.length + '），没建文件夹。')
  process.exit(1)
}
if (!ids.length) {
  console.error('members.ts 里没读到成员，没建文件夹。')
  process.exit(1)
}

/* Windows 文件名非法字符；当前成员名都没有，这里只作兜底，改动会明确报出来。 */
const safeName = (name) => name.replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '').trim()
const seen = new Set()
const members = []
ids.forEach((id, i) => {
  const raw = names[i] || id
  const folder = safeName(raw)
  if (!folder) return
  const key = folder.toLowerCase()
  if (seen.has(key)) {
    console.log('跳过重名文件夹：' + folder)
    return
  }
  seen.add(key)
  members.push({ folder, id, raw })
})

mkdirSync(stageDir, { recursive: true })
let created = 0
for (const m of members) {
  const dir = join(stageDir, m.folder)
  if (existsSync(dir)) continue
  mkdirSync(dir, { recursive: true })
  created++
}

const readmePath = join(stageDir, '说明.txt')
if (!existsSync(readmePath)) {
  writeFileSync(readmePath, [
    '加图流程：',
    '1. 把照片放进对应成员的文件夹（文件夹名就是作者名）。',
    '2. 把这个文件夹拖到仓库根目录的 4-加图一键.bat 上。',
    '3. 想改标题，在文件夹里放 标题.txt，一行写：文件名=标题。',
    '4. 新增或改名成员后，双击 5-生成成员文件夹.bat 补齐文件夹。',
    '本目录是本地暂存区，原图不会进 GitHub；不会自动删除任何文件夹。',
    ''
  ].join('\r\n'), 'utf8')
}

const extras = readdirSync(stageDir).filter((f) => {
  if (f === '说明.txt' || !statSync(join(stageDir, f)).isDirectory()) return false
  return !seen.has(f.toLowerCase())
})

console.log('成员文件夹：共 ' + members.length + ' 位成员，本次新建 ' + created + ' 个，其余已存在。')
console.log('位置：' + stageDir)
const changed = members.filter((m) => safeName(m.raw) !== m.raw)
if (changed.length) {
  console.log('以下名字含 Windows 非法字符，已替换后建文件夹：' + changed.map((m) => m.raw + ' → ' + m.folder).join('、'))
}
if (extras.length) {
  console.log('提示：以下文件夹不在成员名单里（没删，请自行确认）：' + extras.join('、'))
}
console.log('接下来：把照片放进对应成员的文件夹，再把这个文件夹拖到 4-加图一键.bat 上。')
