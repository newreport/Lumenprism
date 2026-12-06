/**
 * Slice：扫描状态与控制（scanning / 进度 / 暂停 / 重扫）。
 *
 * 扫描进度由主进程通过 `onScanProgress` 推过来，这里是渲染层的唯一收口：
 *  - `scanBySource`：每个源的最新进度（多源同时扫时单个全局进度会互相覆盖）；
 *  - `pausedSources`：用户暂停的源 —— 暂停 = 不再读网络，所以**不算**「正在扫描」；
 *  - `scanning`：由上两者派生，工具栏转圈 / 「重新扫描」禁用看它。
 */

import type { StateCreator } from 'zustand'
import type { StoreApi } from 'zustand'
import type { ScanProgress } from '@reader/core'
import type { AppState } from '../appStore'
import { errorText } from '../types'
import { t } from '../../../../shared/i18n'

export interface ScanSlice {
  scanning: boolean
  scanProgress: ScanProgress | null
  /**
   * 每个挂载源的最新扫描进度。
   *
   * 为什么不是单个 scanProgress：挂载多个远程源时可能同时（或先后）在扫，
   * 设置页要按源显示「第 N / M 本」，单个全局进度会把另一个源的数字盖掉。
   */
  scanBySource: Record<string, ScanProgress>
  /** 被用户暂停的源（暂停后仍可阅读已识别书目） */
  pausedSources: string[]
  scanSource(sourceId: string): Promise<void>
  pauseScan(sourceId: string): Promise<void>
  resumeScan(sourceId: string): Promise<void>
  rescanAll(): Promise<void>
}

let scanUnsub: (() => void) | null = null
let scanToken = 0
const SCAN_DONE_LINGER_MS = 1200
/**
 * 扫描提交的增量刷新节奏。
 *
 * 扫描器每批 commit 只带变化的 bookId；这里攒一小段时间后按 id 回主进程
 * 取投影行，不再每隔几秒把整库 4,000 多本重新序列化一遍。扫描结束 / 暂停
 * 时立即 flush，保证已落库的书马上可见。
 */
const SCAN_ROWS_FLUSH_MS = 800
let pendingScanBookIds = new Set<string>()
let scanRowsTimer: ReturnType<typeof setTimeout> | null = null

function flushScanBookRows(get: Get): Promise<void> {
  if (scanRowsTimer !== null) {
    clearTimeout(scanRowsTimer)
    scanRowsTimer = null
  }
  if (pendingScanBookIds.size === 0) return Promise.resolve()
  const ids = [...pendingScanBookIds]
  pendingScanBookIds = new Set()
  return get().refreshBookRows(ids)
}

function queueScanBookRows(get: Get, ids: readonly string[]): void {
  for (const id of ids) pendingScanBookIds.add(id)
  if (scanRowsTimer !== null) return
  scanRowsTimer = setTimeout(() => {
    scanRowsTimer = null
    void flushScanBookRows(get)
  }, SCAN_ROWS_FLUSH_MS)
}

/**
 * 还有源在「真的往 NAS 发请求」→ 工具栏转圈 / 「重新扫描」禁用。
 *
 * 暂停中的源要排除：它的扫描协程虽然还挂着（promise 未结束），
 * 但已经不读网络了。把暂停也算成「正在扫描」会让顶部刷新按钮永远转圈、
 * 而且别的源想重扫也点不动 —— 与「暂停后照常看书/干别的」相违背。
 */
export function hasActiveScan(
  scanBySource: Record<string, ScanProgress>,
  pausedSources: readonly string[] = []
): boolean {
  return Object.values(scanBySource).some(
    (progress) =>
      progress.phase !== 'done' &&
      progress.phase !== 'failed' &&
      !pausedSources.includes(progress.sourceId)
  )
}

type Set = StoreApi<AppState>['setState']
type Get = StoreApi<AppState>['getState']

function scheduleScanClear(set: Set): void {
  const token = ++scanToken
  window.setTimeout(() => {
    if (token !== scanToken) return
    // 只收掉悬浮提示，不动 scanning：可能还有另一个源在扫
    set({ scanProgress: null })
  }, SCAN_DONE_LINGER_MS)
}

/**
 * 订阅主进程的扫描进度事件（幂等，整个进程只订一次）。
 *
 * 导出给 `library.load()`：首屏 load 时就要把订阅挂上，
 * 否则启动后立即开始的「分类器版本落后自动补扫」的进度渲染层收不到。
 */
export function ensureScanSubscription(set: Set, get: Get): void {
  if (scanUnsub) return
  scanUnsub = window.reader.library.onScanProgress((progress) => {
    set((state) => {
      const scanBySource = { ...state.scanBySource, [progress.sourceId]: progress }
      // 扫完 / 中断的源自动取消「已暂停」标记
      const pausedSources =
        progress.phase === 'done' || progress.phase === 'failed'
          ? state.pausedSources.filter((id) => id !== progress.sourceId)
          : state.pausedSources
      return {
        scanProgress: progress,
        scanBySource,
        pausedSources,
        scanning: hasActiveScan(scanBySource, pausedSources)
      }
    })

    if (progress.commit !== undefined) {
      queueScanBookRows(get, progress.commit.changedIds)
    }

    if (progress.phase === 'done') {
      void flushScanBookRows(get)
      scheduleScanClear(set)
    } else if (progress.phase === 'failed') {
      void flushScanBookRows(get)
      get().pushToast(t('scan.toast.interrupted'), 'error')
      scheduleScanClear(set)
    }
  })
}

export const createScanSlice: StateCreator<AppState, [], [], ScanSlice> = (set, get) => ({
  scanning: false,
  scanProgress: null,
  scanBySource: {},
  pausedSources: [],

  async scanSource(sourceId) {
    set({ scanning: true })
    try {
      const result = await window.reader.library.scan(sourceId)
      await flushScanBookRows(get)
      const source = get().sources.find((item) => item.id === sourceId)
      if (source) {
        set({
          sources: get().sources.map((item) =>
            item.id === sourceId ? { ...item, lastScanAt: Date.now() } : item
          )
        })
      }
      if (result.warnings.length > 0) {
        get().pushToast(`${result.warnings[0]}`, 'info')
      } else {
        get().pushToast(
          t('scan.toast.finished', { comic: result.comic, novel: result.novel, pending: result.pending }),
          'success'
        )
      }
    } catch (error) {
      get().pushToast(errorText(error, t('scan.toast.failed')), 'error')
    } finally {
      set((state) => ({ scanning: hasActiveScan(state.scanBySource, state.pausedSources) }))
    }
  },

  async pauseScan(sourceId) {
    try {
      await window.reader.library.pauseScan(sourceId)
      set((state) => {
        const pausedSources = [...new Set([...state.pausedSources, sourceId])]
        return {
          pausedSources,
          // 暂停 = 不再读网络：顶部「重新扫描」要恢复可点
          scanning: hasActiveScan(state.scanBySource, pausedSources)
        }
      })
      // 暂停前最后一批可能刚落库：立即合并，让用户马上能挑书看
      await flushScanBookRows(get)
      get().pushToast(t('scan.toast.paused'), 'info')
    } catch (error) {
      get().pushToast(errorText(error, t('scan.toast.pause-failed')), 'error')
    }
  },

  async resumeScan(sourceId) {
    try {
      await window.reader.library.resumeScan(sourceId)
      set((state) => {
        const pausedSources = state.pausedSources.filter((id) => id !== sourceId)
        return {
          pausedSources,
          scanning: hasActiveScan(state.scanBySource, pausedSources)
        }
      })
      get().pushToast(t('scan.toast.resumed'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('scan.toast.resume-failed')), 'error')
    }
  },

  async rescanAll() {
    set({ scanning: true })
    try {
      const results = await window.reader.library.rescanAll()
      await flushScanBookRows(get)
      const pending = results.reduce((sum, item) => sum + item.pending, 0)
      get().pushToast(t('scan.toast.rescanned', { pending: pending }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('scan.toast.rescan-failed')), 'error')
    } finally {
      set((state) => ({ scanning: hasActiveScan(state.scanBySource, state.pausedSources) }))
    }
  }
})
