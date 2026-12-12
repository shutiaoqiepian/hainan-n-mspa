/**
 * 前台内容的「活数据」（Milestone 3 · M3-2）
 * ============================================================
 * 原则：**先给静态快照，再从接口换成数据库里的最新内容。**
 *
 * 为什么不直接等接口：
 *   1. 接口慢、挂了、或者用户在弱网 —— 页面照样完整，只是内容停在快照上；
 *   2. 首屏不等网络，布局不会跳；
 *   3. 后台改完刷新就生效（接口返回 `cache-control: no-store`）。
 *
 * 快照来源仍是 `src/data/*`（打包时带上的那份），所以「接口不通」和「改之前」
 * 长得一模一样 —— 这是故意的：任何新链路出错时，用户看到的是旧站，不是白屏。
 */
import { shallowRef } from 'vue'
import { PHOTOS, type Photo } from '@/data/photos'
import { MEMBERS, type Member, type MemberGroup } from '@/data/members'
import { requestJson } from './apiClient'

/** 当前页面应该显示的作品；初始值就是静态快照 */
export const photosRef = shallowRef<readonly Photo[]>(PHOTOS)
/** 当前页面应该显示的成员 */
export const membersRef = shallowRef<readonly Member[]>(MEMBERS)

interface ApiPhoto {
  f?: unknown
  t?: unknown
  c?: unknown
  a?: unknown
}

interface ApiMember {
  id?: unknown
  name?: unknown
  group?: unknown
  titles?: unknown
}

/** 接口根地址：留空走同源（线上就是这样）；填了 VITE_API_BASE_URL 也可用 */
function apiRoot(): string {
  const base = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
  return base
}

function toPhoto(item: ApiPhoto): Photo | null {
  if (typeof item.f !== 'string' || !item.f) return null
  return {
    f: item.f,
    t: typeof item.t === 'string' ? item.t : '',
    c: typeof item.c === 'string' ? item.c : '',
    a: typeof item.a === 'string' ? item.a : ''
  }
}

function toMember(item: ApiMember): Member | null {
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || !item.name) return null
  const group: MemberGroup = item.group === 'core' ? 'core' : 'community'
  const titles = Array.isArray(item.titles) ? item.titles.filter((t): t is string => typeof t === 'string') : []
  return { id: item.id, name: item.name, group, titles }
}

let inflight: Promise<void> | null = null

/**
 * 拉一次最新内容。多处同时调用只会真正请求一次（同一个 Promise）。
 * 失败**不抛错**：保持静态快照，最多在控制台留一行提示。
 */
export function refreshContent(): Promise<void> {
  if (inflight) return inflight
  inflight = (async () => {
    const root = apiRoot()
    try {
      const [photoRes, memberRes] = await Promise.all([
        requestJson<{ items?: ApiPhoto[] }>(root + '/api/photos?limit=500', { timeoutMs: 6000 }),
        requestJson<{ items?: ApiMember[] }>(root + '/api/photographers', { timeoutMs: 6000 })
      ])
      const photos = (photoRes.items || []).map(toPhoto).filter((p): p is Photo => p !== null)
      const members = (memberRes.items || []).map(toMember).filter((m): m is Member => m !== null)
      if (photos.length > 0) photosRef.value = photos
      if (members.length > 0) membersRef.value = members
    } catch (e) {
      if (import.meta.env?.DEV) console.warn('[liveContent] 接口不可用，继续用静态快照', e)
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 某位摄影师的全部作品（按当前活数据算） */
export function photosOfLive(author: string): Photo[] {
  if (!author) return []
  return photosRef.value.filter((p) => p.a === author)
}
