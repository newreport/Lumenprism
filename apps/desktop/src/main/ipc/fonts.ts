/**
 * B14-T88：自定义字体 IPC。导入走系统文件选择框，路径不下发渲染层。
 */

import type { IpcContext, IpcHandle } from './shared'
import { requireString } from './shared'
import { IPC } from '../../shared/ipc'

export function registerFontHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handle } = ipc
  handle(IPC.fontsList, () => context.fonts.list())
  handle(IPC.fontsImport, () => context.fonts.import())
  handle(IPC.fontsRemove, (idArg) => context.fonts.remove(requireString(idArg, 'id')))
}
