/**
 * 离线生成「雾模块机位静态地理元数据」 → src/data/forecast/fog-site-meta.json
 *
 * 1. 地面海拔 elev：Open-Meteo Elevation API（底层为 Copernicus DEM），
 *    比 GFS orog（0.25° 平滑模型地形，data/cross 里的 terrainM）和天气接口粗网格高程都准。
 * 2. 海所在方向 seaDirs：从机位向 8 个罗盘方位向外 20 km 探点查 DEM 海拔，
 *    海拔 <= 0.5 m 判定为海面（海面 DEM=0，陆地海边一般 ≥2 m）。
 *    ★ 踩坑记录：不能用 Marine 海温非空判海陆（粗网格把海拔 14 m 的陆地也给了海温）；
 *      也不能用剖面 terrainM（那是 GFS orog 平滑地形且强制非负，火山口 222 m 被抹成 35 m）。
 * 3. 最近机场 airport：读 data/obs/stations-cn.json 取球面距离最近 1 个（≤150 km）。
 *
 * 带断点缓存（.cache/fog-site-meta-partial.json），遇分钟级 429 自动等待重试，不丢已查结果。
 * 用法：node tools/build-fog-site-meta.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const spots = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/forecast/spots.json'), 'utf8'))
const stations = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/obs/stations-cn.json'), 'utf8')).stations
const CACHE_FILE = path.join(ROOT, '.cache/fog-site-meta-partial.json')
const OUT_FILE = path.join(ROOT, 'src/data/forecast/fog-site-meta.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const partial = fs.existsSync(CACHE_FILE)
  ? JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))
  : { selfElev: {}, probeElev: {} }

async function fetchElev(lats, lons) {
  for (let t = 0; t < 10; t++) {
    try {
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) })
      if (r.status === 429) {
        console.log('  429 分钟级限速，等待 22s…')
        await sleep(22000)
        continue
      }
      if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + (await r.text()).slice(0, 100))
      const j = await r.json()
      if (!Array.isArray(j.elevation) || j.elevation.length !== lats.length) throw new Error('返回长度不符')
      return j.elevation
    } catch (e) {
      console.log('  重试(' + (t + 1) + '):', e.message)
      await sleep(4000)
    }
  }
  throw new Error('高程接口多次重试失败')
}

function haversineKm(aLat, aLon, bLat, bLon) {
  const R = 6371
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLon = ((bLon - aLon) * Math.PI) / 180
  const y = Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(y)))
}

function offsetPoint(lat, lon, bearingDeg, km) {
  const R = 6371
  const br = (bearingDeg * Math.PI) / 180
  const d = km / R
  const la1 = (lat * Math.PI) / 180
  const lo1 = (lon * Math.PI) / 180
  const sinLat2 = Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(br)
  const lat2 = Math.asin(sinLat2)
  const lon2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * sinLat2)
  return { lat: (lat2 * 180) / Math.PI, lon: (lon2 * 180) / Math.PI }
}

/* 1. 机位自身海拔（按机位名缓存，一批 30 点） */
for (let i = 0; i < spots.length; i += 30) {
  const part = spots.slice(i, i + 30)
  const todo = part.filter((s) => partial.selfElev[s.n] === undefined)
  if (!todo.length) continue
  const e = await fetchElev(todo.map((s) => s.lat), todo.map((s) => s.lon))
  todo.forEach((s, k) => { partial.selfElev[s.n] = typeof e[k] === 'number' ? Math.round(e[k]) : null })
  fs.writeFileSync(CACHE_FILE, JSON.stringify(partial), 'utf8')
  console.log('自身高程进度:', Object.keys(partial.selfElev).length, '/', spots.length)
  await sleep(1500)
}

/* 2. 8 个方向 20 km 探点海拔 */
const DIRS = [0, 45, 90, 135, 180, 225, 270, 315]
const probes = []
for (let idx = 0; idx < spots.length; idx++) {
  const s = spots[idx]
  for (const d of DIRS) {
    const key = s.n + '|' + d
    if (partial.probeElev[key] !== undefined) continue
    const p = offsetPoint(s.lat, s.lon, d, 20)
    probes.push({ key, lat: Math.round(p.lat * 10000) / 10000, lon: Math.round(p.lon * 10000) / 10000 })
  }
}
for (let i = 0; i < probes.length; i += 30) {
  const part = probes.slice(i, i + 30)
  const e = await fetchElev(part.map((p) => p.lat), part.map((p) => p.lon))
  part.forEach((p, k) => { partial.probeElev[p.key] = typeof e[k] === 'number' ? e[k] : 999 })
  fs.writeFileSync(CACHE_FILE, JSON.stringify(partial), 'utf8')
  if ((i / 30) % 10 === 0) console.log('方向探点进度:', i + part.length, '/', probes.length, '(剩余总批次约', Math.ceil(probes.length / 30), ')')
  await sleep(1500)
}

const out = {
  generatedAt: new Date().toISOString(),
  source: 'Open-Meteo Elevation API (DEM) + stations-cn.json',
  notes: '键为 spots.json 的机位名 n。elev=机位坐标 DEM 地面海拔(m)；seaDirs=距机位20km的8方位探点 DEM 海拔≤0.5m 的海域方位角（风向 wind_direction_10m 指向该方位±75°内即为向岸风）；airport=最近机场及球面距离(km)。',
  spots: {}
}
for (const s of spots) {
  const seaDirs = DIRS.filter((d) => partial.probeElev[s.n + '|' + d] <= 0.5)
  let bestSt = null
  for (const st of stations) {
    const d = haversineKm(s.lat, s.lon, st.lat, st.lon)
    if (!bestSt || d < bestSt.d) bestSt = { st, d }
  }
  out.spots[s.n] = {
    elev: partial.selfElev[s.n] ?? null,
    nearSea: seaDirs.length > 0,
    seaDirs,
    airport: bestSt && bestSt.d <= 150
      ? { id: bestSt.st.id, name: bestSt.st.city ? `${bestSt.st.city}机场` : bestSt.st.name, distKm: Math.round(bestSt.d * 10) / 10 }
      : null
  }
}
fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1) + '\n', 'utf8')
console.log('写入完成:', Object.keys(out.spots).length, 'elev 非空:', Object.values(out.spots).filter((v) => v.elev != null).length)
for (const [n, v] of Object.entries(out.spots)) {
  if (/海口|三亚|栈桥|光明顶|火山口/.test(n)) console.log(' ', n, 'elev=' + v.elev, 'seaDirs=' + JSON.stringify(v.seaDirs))
}
console.log('海拔最高5个:', Object.entries(out.spots).sort((a, b) => (b[1].elev || 0) - (a[1].elev || 0)).slice(0, 5).map(([n, v]) => `${n}:${v.elev}m`).join(' | '))
