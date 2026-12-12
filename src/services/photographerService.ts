/**
 * 摄影师（成员）数据访问层。
 * 现在读 `src/data/members.ts`；将来接管理后台时只换这里的实现。
 */
import { MEMBERS, MEMBER_GROUPS, type Member, type MemberGroup } from '@/data/members'

/** 全部成员（只读） */
export function listPhotographers(): readonly Member[] {
  return MEMBERS
}

/** 按 id 取一位成员；找不到返回 null（调用方决定怎么提示） */
export function photographerById(id: string): Member | null {
  return MEMBERS.find((m) => m.id === id) ?? null
}

/** 分组的中文名（core = 小组成员，community = 交流群） */
export function groupLabel(group: MemberGroup): string {
  return MEMBER_GROUPS[group]
}
