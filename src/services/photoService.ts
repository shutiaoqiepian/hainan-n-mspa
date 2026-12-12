/**
 * 作品数据访问层。
 * 组件不要直接 import `@/data/photos`，统一走这里 —— 将来数据挪到接口/数据库时，
 * 只改这个文件的实现，页面一行不用动。
 */
import { CATEGORIES, PHOTOS, worksOf, type Photo } from '@/data/photos'
import { PHOTO_SIZES, type PhotoSize } from '@/data/photo-sizes'

export type { Photo } from '@/data/photos'

/** 作品分类（由 CATEGORIES 推导，避免再抄一份枚举） */
export type PhotoCategory = (typeof CATEGORIES)[number]

/** 全部作品（只读） */
export function listPhotos(): readonly Photo[] {
  return PHOTOS
}

/** 作品分类，顺序即筛选按钮顺序 */
export function listCategories(): readonly PhotoCategory[] {
  return CATEGORIES
}

/** 某位摄影师的全部作品 */
export function photosOf(author: string): Photo[] {
  return worksOf(author)
}

/** 某张照片的真实像素尺寸（没有记录返回 null，由调用方决定兜底） */
export function sizeOfPhoto(file: string): PhotoSize | null {
  return PHOTO_SIZES[file] ?? null
}
