/**
 * @deprecated 实现已迁到 `src/services/apiClient.ts`（Milestone 2 · 数据访问层）。
 * 这里只做 re-export，兼容旧 import 和文档里「见 lib/net/static-json.ts」的说法。
 * 新代码请直接：`import { fetchStaticJson } from '@/services/apiClient'`
 */
export { STATIC_MIRROR, fetchWithTimeout, fetchStaticJson } from '@/services/apiClient'
