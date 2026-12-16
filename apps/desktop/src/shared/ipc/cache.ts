/** 缓存目录的占用情况 */
export interface CacheInfo {
  cacheDir: string
  coversDir: string
  remoteDir: string
  isCustom: boolean
  source: 'env' | 'settings' | 'default'
  fileCount: number
  totalBytes: number
  warning: string | null
}

/** 缓存搬迁结果 */
export interface CacheMoveResult {
  ok: boolean
  cacheDir: string
  copiedFiles: number
  copiedBytes: number
  warnings: string[]
  /** 搬迁成功但运行期缓存根仍指向旧目录，需重启后完全生效（调用方据此提示/重启） */
  restarting?: boolean
}
