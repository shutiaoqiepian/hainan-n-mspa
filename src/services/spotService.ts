/**
 * 机位数据访问层。
 * 机位表是唯一事实来源（`src/data/forecast/spots.json`，页面与 tools/build-cache.mjs 共用），
 * 这里只做「读」的统一入口，不复制数据。
 */
import { PROVINCES, SPOTS, areasFor, provName, spotsFor, type Province } from '@/data/forecast/spots'
import type { Spot } from '@/lib/forecast/types'

/** 全部机位（只读） */
export function listSpots(): readonly Spot[] {
  return SPOTS
}

/** 省级单元清单 */
export function listProvinces(): readonly Province[] {
  return PROVINCES
}

/** 某省的真实机位（不含机场观测点） */
export function spotsOf(prov: string): Spot[] {
  return spotsFor(prov)
}

/** 某省的分区（页面筛选用，自动去重） */
export function areasOf(prov: string, includeObs = false): readonly string[] {
  return areasFor(prov, includeObs)
}

/** 省份中文名；未知 key 回退海南（与原实现一致） */
export function provinceName(prov: string): string {
  return provName(prov)
}
