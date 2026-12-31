/**
 * 雾卡静态机位元数据（构建期由 tools/build-fog-site-meta.mjs 离线生成并核验）。
 * 覆盖 src/data/forecast/spots.json 全部 224 个机位，键为机位名 n（不改动机位表顺序与下标）。
 *   elev     ：Open-Meteo Elevation（DEM）机位地面海拔，米，海拔基准 ASL
 *   seaDirs  ：机位 8 个方位向外 20 km 探点 DEM 海拔 ≤0.5 m（判定为海面）的方位角列表；
 *              空数组 = 周边 20 km 无海（内陆/深山），即使 Marine 粗网格给了海温也不算海雾
 *   airport  ：data/obs/stations-cn.json 里最近的气象机场（≤150 km），含 ICAO、名称、直线距离 km
 */
import raw from '@/data/forecast/fog-site-meta.json'

export interface FogAirportInfo {
  id: string
  name: string
  distKm: number
}

export interface FogSiteMeta {
  elev: number | null
  nearSea: boolean
  seaDirs: number[]
  airport: FogAirportInfo | null
}

const table = (raw as unknown as { spots: Record<string, FogSiteMeta> }).spots || {}

export function fogSiteMeta(spotName: string): FogSiteMeta | null {
  const hit = table[spotName]
  return hit || null
}
