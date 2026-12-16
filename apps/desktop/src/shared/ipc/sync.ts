import type { SyncMergeStats } from '@reader/core'
import { IPC } from './channels'

/**
 * 插件子系统的渲染层入口（PRD REQ-11 / REQ-13）。
 *
 * 为什么 `invoke` 单独设计成「返回结果对象」而不是「抛异常」：调用方是阅读器，
 * 它要根据失败原因决定是"回落原图（插件炸了）"还是"提示去授权（没权限）"还是
 * "把开关关掉（插件被禁用）"。异常穿过 IPC 只剩一条字符串，判断不了。
 *
 * ⚠️ `payload` 可能是 `Uint8Array`（整页图片字节），preload 必须**原样透传** ——
 * 一旦 JSON 化就会变成 `{"0":137,...}` 这种对象，插件侧再也解不出图。
 */
/**
 * 跨设备同步（WebDAV）的状态与结果。
 *
 * 只暴露「用户需要知道的东西」：是否配置、上次成功/失败、这次合并了什么。
 * 密码、原始载荷、服务器响应体都不出主进程。
 */
export interface SyncCounts {
  books: number
  progress: number
  bookmarks: number
  annotations: number
  sessions: number
  settings: number
}

export interface SyncStatus {
  /** URL + 用户名 + 密码都齐了才算配置完成 */
  configured: boolean
  hasCredential: boolean
  enabled: boolean
  running: boolean
  deviceId: string
  deviceName: string
  /** 展示用的远端地址（不含密码） */
  remoteUrl: string
  lastSyncAt: number | null
  lastError: string | null
  lastMessage: string | null
  local: SyncCounts
}

export interface SyncRunResult {
  ok: boolean
  /** 远端内容有变化时才会回写（没有变化就不上传，省流量也避免无谓的 etag 变化） */
  uploaded: boolean
  at: number
  stats: SyncMergeStats
  local: SyncCounts
  message: string
}

export interface SyncTestResult {
  ok: boolean
  message: string
  elapsedMs: number
}
