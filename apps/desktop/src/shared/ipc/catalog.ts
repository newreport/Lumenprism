import type { BookItem, OpdsFeed } from '@reader/core'

/** 网络书库类型：通用 OPDS / Komga / Kavita / LANraragi / Suwayomi。 */
export type CatalogKind = 'opds' | 'komga' | 'kavita' | 'lanraragi' | 'suwayomi'

/** 已保存的网络书库。密码 / API key 不在这里，只在 CredentialStore。 */
export interface CatalogRecord {
  id: string
  kind: CatalogKind
  label: string
  url: string
  /** 用户名不是秘密，放目录里用于表单回显；密码 / API key 不放 */
  username: string | null
  createdAt: number
}

export interface CatalogInput {
  kind: CatalogKind
  label: string
  url: string
  username?: string
  password?: string
}

/** 一次目录浏览结果：feed + 实际地址（重定向后），UI 用它建面包屑。 */
export interface CatalogPage {
  feed: OpdsFeed
  url: string
  /** OPDS 的 OpenSearch 模板（已解析 `{searchTerms}`）；没有就是 null */
  searchTemplate: string | null
}

/** 远程书库「在线阅读」：只把这一本缓存到本地，不写书库表。 */
export interface RemoteBookRequest {
  catalogId: string
  /** 目录条目 id；Komga / Kavita 的进度回写靠它定位远端对象 */
  entryId: string
  title: string
  url: string
  extension: string
  author?: string | null
  summary?: string | null
  coverUrl?: string | null
}

export interface RemoteBookPrepareResult {
  book: BookItem
  /** 这次是否命中已有缓存（false = 刚下载完） */
  cached: boolean
  /** 网络失败但命中了本地缓存：仍可继续读，UI 需要提示「离线」 */
  offline: boolean
  warning: string | null
}

/** 「已缓存」列表项：断网时也能从这里重新打开。 */
export interface RemoteBookCachedItem {
  book: BookItem
  catalogId: string
  catalogLabel: string
  cachedAt: number | null
  /** 最近一次成功回写服务端进度的时间；null = 没回写过 / 该类型不支持 */
  progressSyncedAt: number | null
  lastError: string | null
}

export interface RemoteBookProgress {
  bookId: string
  receivedBytes: number
  totalBytes: number
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface DownloadJob {
  id: string
  catalogId: string
  title: string
  url: string
  extension: string
  totalBytes: number
  receivedBytes: number
  status: DownloadStatus
  error: string | null
  filePath: string | null
  bookId: string | null
  targetSourceId: string
  createdAt: number
  updatedAt: number
}

export interface DownloadRequest {
  catalogId: string
  title: string
  url: string
  extension: string
  totalBytes: number
  targetSourceId: string
}

export interface DownloadProgress {
  jobId: string
  status: DownloadStatus
  receivedBytes: number
  totalBytes: number
  error: string | null
  bookId: string | null
}
