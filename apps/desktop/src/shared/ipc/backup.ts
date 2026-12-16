/** 备份 ZIP 内的 manifest.json；恢复前先校验它，再校验 db 的 sha256。 */
export interface BackupManifest {
  format: 'lumenprism-backup'
  formatVersion: 1
  schemaVersion: number
  appVersion: string
  createdAt: number
  deviceId: string
  dbSha256: string
  books: number
  sources: number
  annotations: number
  covers: number
}

export interface BackupListItem {
  fileName: string
  path: string
  bytes: number
  createdAt: number
  schemaVersion: number
  deviceId: string
  books: number
  valid: boolean
  error?: string
}

export interface BackupCreateResult {
  item: BackupListItem
  /** 备份过程跳过的封面数量（不存在 / 不是普通文件）。 */
  skippedCovers: number
}

/**
 * 检查更新的结果。
 *
 * `status`：
 * - `up-to-date` 已是最新
 * - `outdated`   有更新的正式版本
 * - `unavailable` 查不到（仓库私有 / 还没有 Release / 网络不通），`message` 里说明原因
 */
export interface UpdateCheckResult {
  status: 'up-to-date' | 'outdated' | 'unavailable'
  currentVersion: string
  latestVersion?: string
  tagName?: string
  publishedAt?: string
  /** 发布说明（Markdown 原文，界面按纯文本截断展示） */
  notes?: string
  /** 发布页地址；渲染层只能经 `update.openReleases()` 打开，不能直接跳任意 URL */
  releasesUrl: string
  /** 查不到时的原因分类，界面按语言包翻译；`message` 放原始细节（如 HTTP 状态） */
  reason?: 'private' | 'http' | 'network'
  message?: string
  checkedAt: string
}

export interface RestoreStageResult {
  /** 已解压并校验通过，等待下次启动替换。 */
  staged: boolean
  manifest: BackupManifest
  /** 当前库的自动备份路径（用于反悔）。 */
  safetyBackup: string
}

export interface WebdavSnapshotItem {
  fileName: string
  href: string
  bytes: number
  modifiedAt: number | null
  etag: string | null
}

export interface WebdavSnapshotResult {
  uploaded: number
  pruned: number
  items: WebdavSnapshotItem[]
}

export interface WebdavDownloadResult {
  downloaded: boolean
  path: string
  bytes: number
}
