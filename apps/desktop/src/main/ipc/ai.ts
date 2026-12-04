/**
 * B6：AI IPC。key 只进不出，complete 的请求体由渲染层在用户确认后准备。
 */

import type { IpcContext, IpcHandle } from './shared'
import { requireString } from './shared'
import { IPC } from '../../shared/ipc'

export function registerAiHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handle } = ipc

  handle(IPC.aiStatus, () => context.ai.status())

  handle(IPC.aiSetKey, (keyArg) => {
    const key = requireString(keyArg, 'key').trim()
    if (key.length > 500) throw new Error('API key 过长')
    const saved = context.credentials.setAiApiKey(key)
    if (!saved) {
      throw new Error('系统安全存储不可用，key 没有保存（不会降级为明文）')
    }
    return context.ai.status()
  })

  handle(IPC.aiClearKey, () => {
    context.credentials.clearAiApiKey()
    return context.ai.status()
  })

  handle(IPC.aiComplete, (request) => context.ai.complete(request))

  handle(IPC.aiCancel, (requestIdArg) => {
    const requestId = requireString(requestIdArg, 'requestId')
    return context.ai.cancel(requestId)
  })
}
