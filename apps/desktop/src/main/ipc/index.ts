/**
 * IPC 边界总装：把 ReaderApi 的每个方法映射成一个 handler。
 *
 * 本文件只做**装配**：按域调用各自的 register 函数，不写任何业务分支。
 * 各域文件：
 *   sources.ts   挂载源（远程段冻结，逐字节搬自旧 ipc.ts）
 *   library.ts   书库 / 扫描 / 标签 / 合集
 *   settings.ts  设置与缓存目录
 *   reading.ts   pages / novel / covers
 *   data.ts      数据位置与迁移
 *   ingest.ts    拖拽导入 + 运行日志
 *   window.ts    窗口控制
 * 共享层（上下文类型、包装器、校验器）在 shared.ts。
 */

import { RemoteCoverWarmup } from '../covers/remoteWarmup'
import type { IpcContext } from './shared'
import { createHandle } from './shared'
import { registerSourceHandlers } from './sources'
import { registerLibraryHandlers } from './library'
import { registerSettingsHandlers } from './settings'
import { registerReadingHandlers } from './reading'
import { registerDataHandlers } from './data'
import { registerWindowHandlers } from './window'
import { registerSyncHandlers } from './sync'
import { registerAnnotationHandlers } from './annotations'
import { registerCatalogHandlers } from './catalogs'
import { registerIngestHandlers, type IngestServices } from './ingest'
import { registerAiHandlers } from './ai'
import { registerTranslationHandlers } from './translation'
import { registerFontHandlers } from './fonts'
import { registerComicHandlers } from './comic'
import { registerDictionaryHandlers } from './dictionary'
import { registerAppLockHandlers } from './appLock'
import { registerInteropHandlers } from './interop'
import { registerWebHandlers } from './web'

export type { IpcContext } from './shared'

/**
 * 注册所有 IPC handler。
 *
 * 返回创建出来的 `RemoteCoverWarmup`：它有跨域的生命周期（扫描启动它、移除源时该停），
 * 装配方（main/index.ts）可能需要在关停前 await 它。
 */
export function registerIpcHandlers(context: IpcContext, ingest: IngestServices): RemoteCoverWarmup {
  const ipc = createHandle()
  const warmup = new RemoteCoverWarmup({
    store: context.store,
    scanner: context.scanner,
    remotePages: context.remotePages,
    getProvider: context.getProvider,
  })

  registerSourceHandlers(context, ipc, warmup)
  registerLibraryHandlers(context, ipc, warmup)
  registerSettingsHandlers(context, ipc)
  registerReadingHandlers(context, ipc)
  registerDataHandlers(context, ipc)
  registerWindowHandlers()
  registerSyncHandlers(context, ipc)
  registerAnnotationHandlers(context, ipc)
  registerCatalogHandlers(context, ipc)
  registerIngestHandlers(context, ipc, ingest)
  registerAiHandlers(context, ipc)
  registerTranslationHandlers(context, ipc)
  registerFontHandlers(context, ipc)
  registerComicHandlers(context, ipc)
  registerDictionaryHandlers(context, ipc)
  registerAppLockHandlers(context, ipc)
  registerInteropHandlers(context, ipc)
  registerWebHandlers(context, ipc)
  return warmup
}
