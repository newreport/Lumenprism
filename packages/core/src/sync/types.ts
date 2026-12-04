/**
 * 跨设备同步载荷（Lumenprism Sync v1）。
 *
 * 这一层是**纯数据契约**：桌面端、Android、iOS 都按同一份结构读写，
 * 云端只存一个 gzip 过的 JSON 文件（见 docs/SCHEMA.md §5）。
 *
 * 设计边界（刻意为之）：
 * - 只同步**用户产生的阅读状态**，不同步书目清单本身。书目来自各设备自己的扫描，
 *   同一本书靠 `bookSyncKey(sourceKey, relPath)` 对齐；手机上没有的文件不会因为同步凭空出现。
 * - 每条记录自带 `updatedAt`（Unix 毫秒），冲突按「后写者胜」；时间相同再按
 *   `deviceId` 字典序兜底，保证两端算出同一个结果。
 * - 删除用墓碑（tombstone）表达，不能靠「对方没有这条」推断 —— 离线设备不知道别人删了什么。
 */

import type { BookKind, BookMetaPatch, ReadingStatus } from '../types'
import type {
  Annotation,
  AnnotationColor,
  AnnotationKind,
  AnnotationRect
} from '../annotations'

export const SYNC_FORMAT = 'lumenprism-sync'
export const SYNC_VERSION = 2

/** 一本书的跨设备用户状态。整条记录 LWW（后写者胜）。 */
export interface SyncBookState {
  /** 稳定书键，见 keys.ts */
  key: string
  title?: string
  author?: string | null
  series?: string | null
  status?: string | null
  tags?: string[]
  tagIds?: string[]
  favorite?: boolean
  /** 人工改判；null = 没有人工改判（恢复自动判定） */
  kind?: BookKind | null
  /** 元信息补丁；null = 无补丁 */
  meta?: BookMetaPatch | null
  /** 自定义封面时间戳；null = 用原封面 */
  coverCustom?: number | null
  /** B9：归档 / 评分 / 书评 / 阅读状态 / 手动顺序。旧版载荷没有这些字段，按 undefined 跳过。 */
  archived?: boolean
  rating?: number | null
  review?: string | null
  readingStatus?: ReadingStatus
  manualOrder?: number | null
  updatedAt: number
  deviceId: string
}

/** 阅读进度。按书键 LWW。 */
export interface SyncProgressEntry {
  key: string
  permille: number
  pageIndex: number
  charOffset: number
  updatedAt: number
  deviceId: string
}

/** 页书签（PDF 等）。同书同页只保留一条，创建时间决定冲突。 */
export interface SyncBookmark {
  key: string
  pageIndex: number
  title: string
  createdAt: number
}

/** 跨设备标注。`key` 是书键，不是书 id；正文由各端从原文件重建。 */
export interface SyncAnnotation {
  id: string
  key: string
  kind: AnnotationKind
  color: AnnotationColor
  pageIndex: number | null
  chapterId: string | null
  chapterIndex: number | null
  chapterTitle: string
  startOffset: number | null
  endOffset: number | null
  quote: string
  note: string
  rects: AnnotationRect[]
  createdAt: number
  updatedAt: number
  deviceId: string
}

export type SyncTombstoneEntity = 'bookmark' | 'annotation'

/** 删除墓碑。entity + key 唯一，只保留最晚一次删除。 */
export interface SyncTombstone {
  entity: SyncTombstoneEntity
  /** bookmark：`<bookKey>#<pageIndex>` */
  key: string
  deletedAt: number
  deviceId: string
}

/** 一次阅读会话；只追加、不合并（同 id 去重）。 */
export interface SyncSession {
  id: string
  key: string
  startedAt: number
  endedAt: number
  seconds: number
  pagesRead: number
  deviceId: string
}

/** 单项设置。只同步白名单里的偏好（见 SYNCABLE_SETTING_KEYS）。 */
export interface SyncSetting {
  key: string
  value: unknown
  updatedAt: number
}

export interface SyncDeviceInfo {
  id: string
  name: string
  platform: string
}

export interface SyncPayload {
  format: typeof SYNC_FORMAT
  version: number
  /** 生成端的库结构版本，仅用于诊断；合并时不拒绝更高版本 */
  schema: number
  generatedAt: number
  device: SyncDeviceInfo
  books: SyncBookState[]
  progress: SyncProgressEntry[]
  bookmarks: SyncBookmark[]
  annotations: SyncAnnotation[]
  tombstones: SyncTombstone[]
  sessions: SyncSession[]
  settings: SyncSetting[]
}

export interface SyncMergeStats {
  booksFromRemote: number
  booksKeptLocal: number
  progressFromRemote: number
  progressKeptLocal: number
  bookmarksFromRemote: number
  bookmarksRemovedByTombstone: number
  annotationsFromRemote: number
  annotationsRemovedByTombstone: number
  sessionsFromRemote: number
  settingsFromRemote: number
  tombstonesFromRemote: number
  /** 两端都改过、且时间不同（被一方覆盖）的条数，用于同步结果提示 */
  conflicts: number
}

export interface SyncMergeResult {
  payload: SyncPayload
  stats: SyncMergeStats
  /** 远端是否带来了本地没有的新信息（false 表示不必回写云端） */
  remoteChanged: boolean
}

/**
 * 可以跨设备同步的设置项。
 *
 * 只放**阅读偏好**：主题、字号、方向、翻页动画、书架布局之类。
 * 不放：缓存目录、数据目录、语言（跟随设备）、自动阅读计时（可保留本机差异）、
 * `groupCollapse`（哪层折叠是本机屏幕尺寸的事）。
 */
export const SYNCABLE_SETTING_KEYS: readonly string[] = [
  'viewMode',
  'sortKey',
  'sortDir',
  'directoryLayout',
  'readerZoom',
  'comicDirection',
  'novelDirection',
  'novelFontSize',
  'novelTheme',
  'pageTurnAnimation',
  'continuousScope',
  'shelfCardScale',
  'coverSizeMode',
  'folderCardCover',
  'appTheme',
  'accentColor',
  'comicWarmth',
  'comicBrightness'
] as const
