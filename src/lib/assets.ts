/**
 * 图片地址的唯一出口（M4 服务器化预备）
 * ============================================================
 * 现在图片全部放在仓库的 `images/` 下，跟着站点一起发布，路径写死在各处。
 * 将来换成对象存储 / CDN（R2、S3、又拍云……）时，只要改这里：
 *
 *   .env 里加一行  VITE_ASSET_ORIGIN=https://cdn.example.com
 *
 * 全站图片就会自动改从那个地址取，**页面代码一行不用动**。
 *
 * 两条纪律：
 *   1. 传进来的 key 用「相对仓库根目录」的写法，例如 `images/photo.jpg`，
 *      **不要**带前导斜杠（带了也能跑，但会和现在的相对路径行为不一致）；
 *   2. 没配 VITE_ASSET_ORIGIN 时，原样返回 —— 与改造前逐字节一致，零变化。
 *
 * 注意：`VITE_` 变量会打进前端产物，这里只能放公开地址，不能放任何密钥。
 */

/** 图片独立地址（留空 = 跟站点一起发布，用相对路径） */
export const ASSET_BASE = (import.meta.env?.VITE_ASSET_ORIGIN || '').trim().replace(/\/+$/, '')

/**
 * 把图片 key 变成可以直接放进 `src` / `href` 的地址。
 * 例：assetUrl('images/a.jpg') → 'images/a.jpg'（未配 CDN 时）
 *                              → 'https://cdn.example.com/images/a.jpg'（配了 CDN）
 */
export function assetUrl(key: string): string {
  const path = String(key || '').replace(/^\.?\//, '')
  if (!path) return path
  return ASSET_BASE ? ASSET_BASE + '/' + path : path
}
