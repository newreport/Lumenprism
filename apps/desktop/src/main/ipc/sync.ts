/**
 * IPC 域：跨设备同步（WebDAV）。
 *
 * 只做参数校验与转发；同步逻辑在 main/sync/syncService.ts。
 * 密码只走 `sync:save-credential`，不经过 `settings:set`（设置表会被导出/备份）。
 */

import { IPC } from '../../shared/ipc'
import type { SyncRunResult, SyncStatus, SyncTestResult } from '../../shared/ipc'
import { messageOf, requireString, type IpcContext, type IpcHandle } from './shared'

export function registerSyncHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { sync } = context
  const { handle } = ipc

  handle(IPC.syncStatus, (): SyncStatus => sync.status())

  handle(IPC.syncRun, async (): Promise<SyncRunResult> => {
    try {
      return await sync.run()
    } catch (error) {
      throw new Error(messageOf(error))
    }
  })

  handle(IPC.syncTest, async (): Promise<SyncTestResult> => {
    const started = Date.now()
    try {
      return await sync.test()
    } catch (error) {
      return { ok: false, message: messageOf(error), elapsedMs: Date.now() - started }
    }
  })

  handle(IPC.syncSaveCredential, (passwordArg): SyncStatus => {
    const password = requireString(passwordArg, 'password')
    return sync.savePassword(password)
  })

  handle(IPC.syncClearCredential, (): SyncStatus => sync.clearPassword())
}
