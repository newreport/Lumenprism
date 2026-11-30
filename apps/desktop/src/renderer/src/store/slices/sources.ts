/**
 * Slice：挂载源列表与挂载 / 移除。
 *
 * 远程相关 action（mountRemote / testRemote / testSource / updateRemote）是从原 appStore
 * **逐字节搬来**的胶水层，行为零改动（远程挂载冻结中）。
 */

import type { StateCreator } from 'zustand'
import type { RemoteMountConfig, RemoteProbeResult, SourceRecord } from '@reader/core'
import type { AppState } from '../appStore'
import { errorText } from '../types'
import { hasActiveScan } from './scan'
import { t } from '../../../../shared/i18n'

export interface SourcesSlice {
  sources: SourceRecord[]
  currentSourceId: string | null
  selectSource(sourceId: string | null): void
  mountLocal(): Promise<void>
  mountRemote(config: RemoteMountConfig): Promise<void>
  testRemote(config: RemoteMountConfig): Promise<RemoteProbeResult>
  testSource(sourceId: string): Promise<RemoteProbeResult>
  /** 修改远程源的地址/路径；成功后主进程会清空旧索引并自动重扫 */
  updateRemote(sourceId: string, config: RemoteMountConfig): Promise<SourceRecord>
  removeSource(sourceId: string): Promise<void>
}

export const createSourcesSlice: StateCreator<AppState, [], [], SourcesSlice> = (set, get) => ({
  sources: [],
  currentSourceId: null,

  selectSource(sourceId) {
    set({ currentSourceId: sourceId })
  },

  async mountLocal() {
    try {
      const source = await window.reader.sources.mountLocal()
      if (!source) return
      const exists = get().sources.some((item) => item.id === source.id)
      const sources = exists
        ? get().sources.map((item) => (item.id === source.id ? source : item))
        : [...get().sources, source]
      set({ sources, currentSourceId: source.id, view: 'shelf' })
      get().pushToast(t('sources.toast.mounted', { label: source.label }), 'success')
      // 扫描在后台跑：挂载对话框/书架的响应不能被整库扫描拖住
      void get().scanSource(source.id)
    } catch (error) {
      get().pushToast(errorText(error, t('sources.toast.mount-failed')), 'error')
    }
  },

  async mountRemote(config) {
    try {
      const source = await window.reader.sources.mountRemote(config)
      const exists = get().sources.some((item) => item.id === source.id)
      const sources = exists
        ? get().sources.map((item) => (item.id === source.id ? source : item))
        : [...get().sources, source]
      set({ sources, currentSourceId: source.id, view: 'shelf' })
      get().pushToast(t('sources.toast.connected', { label: source.label }), 'success')
      // ★ 这里绝不能 await 扫描：100GB 的共享要扫几十分钟，
      //   await 会把对话框一直卡在「连接中」，用户以为挂载失败。
      //   进度走 scanProgress 事件，在挂载源列表里看，可暂停。
      void get().scanSource(source.id)
    } catch (error) {
      get().pushToast(errorText(error, t('sources.toast.connect-failed')), 'error')
      // 对话框要靠这个 error 留在原地显示原因；不能吞掉。
      throw error
    }
  },

  async testRemote(config) {
    return window.reader.sources.testRemote(config)
  },

  async testSource(sourceId) {
    return window.reader.sources.testSource(sourceId)
  },

  async updateRemote(sourceId, config) {
    // 不包 try/catch：编辑对话框要拿到原始错误留在原地显示（密码错、路径不存在）
    const source = await window.reader.sources.updateRemote(sourceId, config)
    set({
      sources: get().sources.map((item) => (item.id === source.id ? source : item)),
    })
    get().pushToast(t('sources.toast.updated', { label: source.label }), 'success')
    // 主进程已自动开始重扫，这里不再触发第二轮；进度靠 onScanProgress
    return source
  },

  async removeSource(sourceId) {
    try {
      await window.reader.sources.remove(sourceId)
      const sources = get().sources.filter((item) => item.id !== sourceId)
      const books = get().books.filter((item) => item.sourceId !== sourceId)
      const current = get().currentSourceId
      const scanBySource = { ...get().scanBySource }
      delete scanBySource[sourceId]
      const pausedSources = get().pausedSources.filter((id) => id !== sourceId)
      set({
        sources,
        books,
        scanBySource,
        pausedSources,
        scanning: hasActiveScan(scanBySource, pausedSources),
        currentSourceId:
          current === sourceId || current === null ? (sources[0]?.id ?? null) : current
      })
      get().pushToast(t('sources.toast.removed'), 'info')
    } catch (error) {
      get().pushToast(errorText(error, t('sources.toast.remove-failed')), 'error')
    }
  }
})
