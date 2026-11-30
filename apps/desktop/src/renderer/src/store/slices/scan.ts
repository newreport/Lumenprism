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
/** 扫描期间书架「活更新」的节奏：太频繁会把整库列表反复传过 IPC */
const SCAN_LIVE_REFRESH_MS = 2500
let lastLiveRefreshAt = 0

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
    const now = Date.now()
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

    if (progress.phase === 'done') {
      void get().refreshBooks()
      scheduleScanClear(set)
    } else if (progress.phase === 'failed') {
      get().pushToast(t('scan.toast.interrupted'), 'error')
      scheduleScanClear(set)
    } else if (now - lastLiveRefreshAt >= SCAN_LIVE_REFRESH_MS && progress.scanned > 0) {
      /*
       * 扫描期间也刷新书架。
       *
       * 100GB 的共享要扫很久，如果只在 done 时刷新，用户扫到一半打开目录
       * 只会看到「空的」—— 而扫描器已经分批落库了，书架却不知道。
       */
      lastLiveRefreshAt = now
      void get().refreshBooks()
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
      await get().refreshBooks()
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
      // 暂停前最后一批可能刚落库：刷新一次，让用户马上能挑书看
      await get().refreshBooks()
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
      await get().refreshBooks()
      const pending = results.reduce((sum, item) => sum + item.pending, 0)
      get().pushToast(t('scan.toast.rescanned', { pending: pending }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('scan.toast.rescan-failed')), 'error')
    } finally {
      set((state) => ({ scanning: hasActiveScan(state.scanBySource, state.pausedSources) }))
    }
  }
})
