/**
 * B12 互操作 IPC：音轨 / TTS / OPDS 服务端 / 笔记导出。
 *
 * 所有凭据写入只接受字符串并交给 CredentialStore；返回值只给状态，不回读明文。
 */

import { dialog } from 'electron'
import { IPC } from '../../shared/ipc'
import type { IpcContext, IpcHandle } from './shared'
import { messageOf, requireString } from './shared'

function optionalBookId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return requireString(value, 'bookId')
}

function optionalIds(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error('参数 ids 无效')
  const ids = value.filter((item): item is string => typeof item === 'string' && item.length > 0)
  if (ids.length === 0) throw new Error('没有可导出的标注')
  return ids.slice(0, 20_000)
}

function requireSecret(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`参数 ${field} 无效`)
  if (value.length > 4096) throw new Error(`参数 ${field} 过长`)
  return value
}

export function registerInteropHandlers(context: IpcContext, ipc: IpcHandle): void {
  /* ── 本地音轨 ─────────────────────────────────────────── */
  ipc.handle(IPC.audioList, (bookId: unknown) => {
    return context.audioTracks.list(requireString(bookId, 'bookId'))
  })
  ipc.handle(IPC.audioAdd, async (bookId: unknown) => {
    const id = requireString(bookId, 'bookId')
    const chosen = await dialog.showOpenDialog({
      title: '选择要绑定到这本书的音频',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '音频', extensions: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus'] },
        { name: '全部文件', extensions: ['*'] },
      ],
    })
    if (chosen.canceled || chosen.filePaths.length === 0) return context.audioTracks.list(id)
    return context.audioTracks.add(id, chosen.filePaths)
  })
  ipc.handle(IPC.audioRemove, (bookId: unknown, trackId: unknown) => {
    return context.audioTracks.remove(requireString(bookId, 'bookId'), requireString(trackId, 'trackId'))
  })
  ipc.handle(IPC.audioUpdate, (bookId: unknown, trackId: unknown, patchValue: unknown) => {
    if (typeof patchValue !== 'object' || patchValue === null) throw new Error('参数 patch 无效')
    const raw = patchValue as Record<string, unknown>
    const patch: { duration?: number; name?: string } = {}
    if (raw['duration'] !== undefined) {
      if (typeof raw['duration'] !== 'number' || !Number.isFinite(raw['duration'])) {
        throw new Error('参数 duration 无效')
      }
      patch.duration = Math.max(0, raw['duration'])
    }
    if (raw['name'] !== undefined) patch.name = requireString(raw['name'], 'name')
    return context.audioTracks.update(
      requireString(bookId, 'bookId'),
      requireString(trackId, 'trackId'),
      patch,
    )
  })

  /* ── TTS ──────────────────────────────────────────────── */
  ipc.handle(IPC.ttsStatus, () => context.tts.status())
  ipc.handle(IPC.ttsSynthesize, (text: unknown, engine: unknown) => {
    if (typeof text !== 'string' || text.trim().length === 0) throw new Error('没有可朗读的文字')
    if (engine !== undefined && engine !== 'system' && engine !== 'edge' && engine !== 'openai') {
      throw new Error('TTS 引擎只能是 system / edge / openai')
    }
    return context.tts.synthesize(text, engine)
  })
  ipc.handle(IPC.ttsSetKey, (key: unknown) => {
    const value = requireSecret(key, 'key')
    if (!context.credentials.setTtsOpenAiKey(value)) throw new Error('保存 TTS key 失败')
    return context.tts.status()
  })
  ipc.handle(IPC.ttsClearKey, () => {
    context.credentials.clearTtsOpenAiKey()
    return context.tts.status()
  })

  /* ── OPDS 服务端 ──────────────────────────────────────── */
  ipc.handle(IPC.opdsServerStatus, () => context.opdsServer.status())
  ipc.handle(IPC.opdsServerStart, async () => {
    if (!context.settings.get().opdsServerEnabled) {
      context.settings.patch({ opdsServerEnabled: true })
    }
    return context.opdsServer.start()
  })
  ipc.handle(IPC.opdsServerStop, async () => {
    context.settings.patch({ opdsServerEnabled: false })
    return context.opdsServer.stop()
  })
  ipc.handle(IPC.opdsServerSetPassword, (password: unknown) => {
    const secret = requireSecret(password, 'password')
    if (secret.length === 0) throw new Error('OPDS 密码不能为空')
    if (!context.credentials.setOpdsPassword(secret)) throw new Error('保存 OPDS 密码失败')
    context.settings.patch({ opdsRequireAuth: true })
    return context.opdsServer.status()
  })
  ipc.handle(IPC.opdsServerClearPassword, () => {
    context.credentials.clearOpdsPassword()
    context.settings.patch({ opdsRequireAuth: false })
    return context.opdsServer.status()
  })

  /* ── 笔记导出 ─────────────────────────────────────────── */
  ipc.handle(IPC.notesChooseObsidianDir, async () => {
    const chosen = await dialog.showOpenDialog({
      title: '选择 Obsidian 库目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (chosen.canceled || chosen.filePaths.length === 0) return null
    const dir = chosen.filePaths[0] ?? null
    if (dir !== null) context.settings.patch({ notesObsidianDir: dir })
    return dir
  })
  ipc.handle(IPC.notesExportObsidian, (bookId: unknown, ids: unknown) => {
    return context.notes.exportObsidian(optionalBookId(bookId), optionalIds(ids))
  })
  ipc.handle(IPC.notesExportNotion, (bookId: unknown, ids: unknown) => {
    return context.notes.exportNotion(optionalBookId(bookId), optionalIds(ids))
  })
  ipc.handle(IPC.notesSetNotionToken, (token: unknown) => {
    const secret = requireSecret(token, 'token').trim()
    if (secret.length === 0) throw new Error('Notion token 不能为空')
    if (!context.credentials.setNotionToken(secret)) throw new Error('保存 Notion token 失败')
    return true
  })
  ipc.handle(IPC.notesClearNotionToken, () => {
    context.credentials.clearNotionToken()
    return true
  })
}
