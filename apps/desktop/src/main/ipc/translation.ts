/**
 * B13-T85：批量翻译译文仓库 IPC。参数只接受 bookId 与译文，不读原文。
 */

import type { IpcContext, IpcHandle } from './shared'
import { requireString } from './shared'
import { IPC } from '../../shared/ipc'

function requireNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`参数 ${name} 无效`)
  }
  return value
}

export function registerTranslationHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handle } = ipc

  handle(IPC.translationGet, (bookIdArg) =>
    context.translations.get(requireString(bookIdArg, 'bookId'))
  )

  handle(IPC.translationPutChapter, (bookIdArg, entryArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (typeof entryArg !== 'object' || entryArg === null) throw new Error('译文参数无效')
    const raw = entryArg as Record<string, unknown>
    const chapterKey = requireString(raw['chapterKey'], 'chapterKey')
    const title = typeof raw['title'] === 'string' ? raw['title'].slice(0, 300) : ''
    const text = requireString(raw['text'], 'text')
    if (text.length > 2_000_000) throw new Error('单章译文过长')
    const sourceChars = requireNumber(raw['sourceChars'], 'sourceChars')
    const model = typeof raw['model'] === 'string' ? raw['model'].slice(0, 200) : ''
    return context.translations.putChapter(bookId, {
      chapterKey,
      title,
      text,
      sourceChars,
      model
    })
  })

  handle(IPC.translationClear, (bookIdArg) =>
    context.translations.clear(requireString(bookIdArg, 'bookId'))
  )
}
