/**
 * 核心业务数据模型（Milestone 2 · 统一出口）
 *
 * 原则：**不在这里重新定义数据结构**，只把已有的类型集中导出一份，
 * 免得出现「两个地方各写一个 Photo，字段慢慢对不上」。
 * 类型本体仍在各自的数据文件里，改字段只需改一处。
 */

export type { Photo } from '@/data/photos'
export type { PhotoCategory } from '@/services/photoService'
export type { Member, MemberGroup } from '@/data/members'
export type { Province } from '@/data/forecast/spots'
export type { Spot, ModelInfo, CloudLayer, ProvKey } from '@/lib/forecast/types'

/**
 * 内容类型：哪些东西属于「内容」（可以被运营编辑），
 * 哪些属于「程序逻辑」（只能改代码）——这条界线是 Milestone 3 的前提。
 * 摄影作品 / 摄影师 / 机位 / 首页精选 / 站点文案 = 内容；
 * 评分算法、云层判据、路由 = 代码。
 */
export type ContentKind = 'photo' | 'photographer' | 'spot' | 'homepage' | 'siteCopy'

/** 内容条目上的运营信息（Milestone 3 的管理后台要写这些字段） */
export interface ContentMetadata {
  kind: ContentKind
  /** 稳定主键，一旦分配不再改动（改 id 会让分享链接失效） */
  id: string
  /** 最后编辑时间，ISO 8601 */
  updatedAt: string
  /** 最后编辑人（后台账号 id；现在为人工填写） */
  updatedBy?: string
  /** 是否对外展示；下架用 false，不要删数据 */
  published?: boolean
}
