/**
 * 预报数据访问层。
 *
 * 现在的预报数据来自静态缓存 `data/forecast/<省份>.json`（每天 8 次由 CI 生成）。
 * 这一层只负责「从哪个地址取」，不参与评分计算 —— 评分仍然在 `lib/forecast/scoring.ts`，
 * 那是一段有历史标定、必须版本化的代码，不归数据层管。
 *
 * 将来接后端时，把 `readProvinceCache()` 换成打接口即可，页面无感。
 */
import { dataFileFor } from '@/data/forecast/spots'
import { fetchStaticJson } from '@/services/apiClient'

/** 某省缓存文件的相对路径（也是缓存一致性检查用的键） */
export function provinceCachePath(prov: string): string {
  return dataFileFor(prov)
}

/**
 * 读某省的预报缓存。
 * 走统一客户端：VITE_DATA_ORIGIN → 本站 → jsDelivr 镜像，全失败才抛错。
 * 泛型 T 由调用方指定具体缓存结构（见 lib/forecast/types.ts）。
 */
export function readProvinceCache<T>(prov: string): Promise<T> {
  return fetchStaticJson<T>(dataFileFor(prov))
}
