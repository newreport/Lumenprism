/**
 * B6-T50：本地词典 IPC。只做目录选择与查询转发，查词完全离线。
 */

import { dialog } from 'electron'
import type { DictionaryLookupResult } from '../../shared/ipc'
import { IPC } from '../../shared/ipc'
import { t } from '../../shared/i18n'
import type { IpcContext, IpcHandle } from './shared'
import { requireString } from './shared'

export function registerDictionaryHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handle } = ipc

  handle(IPC.dictionaryStatus, () => context.dictionary.status())

  handle(IPC.dictionaryChooseDir, async () => {
    const result = await dialog.showOpenDialog({
      title: t('dialog.choose-dictionary-dir'),
      buttonLabel: t('dialog.use-this-folder'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    return picked === undefined || picked.length === 0 ? null : picked
  })

  handle(IPC.dictionaryRefresh, () => context.dictionary.refresh())

  handle(IPC.dictionaryLookup, async (queryArg, limitArg): Promise<DictionaryLookupResult> => {
    const query = requireString(queryArg, 'query')
    const limit =
      typeof limitArg === 'number' && Number.isFinite(limitArg)
        ? Math.max(1, Math.min(30, Math.trunc(limitArg)))
        : 12
    return context.dictionary.lookup(query, limit)
  })
}
