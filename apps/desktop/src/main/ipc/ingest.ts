/**
 * IPC 域：拖拽导入 + 运行日志。
 *
 * 这两件事放在一起是因为它们都是「应用与外部世界之间的杂务」：一边把外面的文件收进来，
 * 一边把里面的运行情况送出去。挂载源的 handler 在 sources.ts（远程段冻结），所以导入
 * 单独成域，只通过 LibraryStore / Scanner 做事，不碰 sources.ts。
 */

import { BrowserWindow, dialog } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import * as path from 'node:path'
import { describeImport } from '@reader/core'
import type { BookImporter } from '../library/importer'
import type { RuntimeLog, RuntimeLogLevel } from '../store/runtimeLog'
import { IPC } from '../../shared/ipc'
import { requireString, type IpcContext, type IpcHandle } from './shared'

/** 渲染进程一次最多能拉多少行：够看，又不至于把 500 行全量塞进 DOM。 */
const LOG_TAIL_MAX_LINES = 500

function requireStringArray(value: unknown, name: string, maxItems: number): string[] {
  if (!Array.isArray(value)) throw new Error(`${name} 必须是数组`)
  const items = value.slice(0, maxItems)
  for (const item of items) {
    if (typeof item !== 'string' || item.trim() === '') throw new Error(`${name} 里只能是非空字符串`)
  }
  return items as string[]
}

export interface IngestServices {
  importer: BookImporter
  runtimeLog: RuntimeLog
}

export function registerIngestHandlers(context: IpcContext, ipc: IpcHandle, services: IngestServices): void {
  const { handle, handleWithEvent } = ipc
  const { importer, runtimeLog } = services

  /* ── 拖拽导入 ──────────────────────────────────────────────────────────── */
  handle(IPC.libraryImport, async (pathsArg, targetArg): Promise<unknown> => {
    // 一次拖一大堆也只收前 200 项：再多就该用「添加书库目录」而不是拖
    const paths = requireStringArray(pathsArg, 'paths', 200)
    if (paths.length === 0) return importer.importPaths([], typeof targetArg === 'string' ? targetArg : undefined)
    const targetSourceId = targetArg === undefined || targetArg === null ? undefined : requireString(targetArg, 'targetSourceId')
    const result = await importer.importPaths(paths, targetSourceId)
    const tone = describeImport(result.summary)
    console.log(`[import] ${tone.text} → ${result.targetDir}`)
    for (const entry of result.entries) {
      if (entry.status === 'failed') console.warn(`[import] 失败 ${entry.source}：${entry.message}`)
    }
    return result
  })

  /* ── 运行日志 ──────────────────────────────────────────────────────────── */
  handle(IPC.logTail, (linesArg): Promise<string[]> => {
    const lines = typeof linesArg === 'number' && Number.isFinite(linesArg) ? Math.trunc(linesArg) : 200
    return runtimeLog.tail(Math.max(1, Math.min(lines, LOG_TAIL_MAX_LINES)))
  })

  handle(IPC.logDir, (): string => runtimeLog.dir)

  handle(IPC.logWrite, (levelArg, messageArg): void => {
    const level: RuntimeLogLevel = levelArg === 'warn' || levelArg === 'error' ? levelArg : 'info'
    runtimeLog.write(level, requireString(messageArg, 'message'))
  })

  handle(IPC.logClear, async (): Promise<void> => {
    await runtimeLog.clear()
  })

  handleWithEvent(IPC.logExport, async (event: IpcMainInvokeEvent): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const date = new Date()
    const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const options = {
      title: '导出运行日志',
      defaultPath: path.join(context.dataRoot.dataDir, `lumenprism-日志-${stamp}.log`),
      filters: [{ name: '日志', extensions: ['log', 'txt'] }]
    }
    const result = win === null ? await dialog.showSaveDialog(options) : await dialog.showSaveDialog(win, options)
    if (result.canceled || result.filePath === '') return null
    await runtimeLog.exportTo(result.filePath)
    console.log(`[log] 日志已导出到 ${result.filePath}`)
    return result.filePath
  })
}
