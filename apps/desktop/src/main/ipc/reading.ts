/**
 * IPC 域：阅读链路（pages / novel / covers）。
 */

import type { IpcContext, IpcHandle } from './shared'
import { extensionForMediaType, requireBytes, requireIndex, requireString } from './shared'
import { IPC } from '../../shared/ipc'

const MAX_COVER_BYTES = 12 * 1024 * 1024

export function registerReadingHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { store, reader, novel, covers, getProvider } = context
  const { handle } = ipc

  // ── pages ─────────────────────────────────────────────────────────────

  handle(IPC.pagesOpen, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.open(bookId)
  })

  handle(IPC.pagesGet, (bookIdArg, indexArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.getPage(bookId, requireIndex(indexArg))
  })

  handle(IPC.pagesFile, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.getFile(bookId)
  })

  // ── novel ─────────────────────────────────────────────────────────────

  handle(IPC.novelOpen, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return novel.open(bookId)
  })

  handle(IPC.novelChapter, (bookIdArg, indexArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return novel.chapter(bookId, requireIndex(indexArg))
  })

  handle(IPC.novelResource, (bookIdArg, nameArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const name = requireString(nameArg, 'name')
    return novel.resource(bookId, name)
  })

  // ── covers ────────────────────────────────────────────────────────────

  handle(IPC.coverEnsure, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const book = store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const source = store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')

    const ok = await covers.ensure(book, getProvider(source))
    if (ok) {
      const coverPath = await covers.pathOf(bookId)
      if (coverPath !== null) store.updateBookCover(bookId, coverPath)
      // REQ-18：封面宽高比一并算出来落进库。
      //
      // 为什么在这里算而不是在 coverService 里直接写库：coverService 不该知道
      // 书库的存在（那是 store 的职责），一写就成循环依赖。这里是**唯一**同时
      // 持有两者的层，由它接线 —— coverService 只负责「算出比例」。
      //
      // 存量书（封面早就在盘上、这次只是被「看见」）也会在这里补算一次：
      // `covers.aspectOf` 会去读封面文件反推尺寸，所以不需要重扫整库。
      const aspect = await covers.aspectOf(bookId)
      if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
      return true
    }
    return false
  })

  handle(IPC.coverSave, async (bookIdArg, dataArg, mediaTypeArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (store.getBook(bookId) === null) throw new Error('书库中找不到这本书，请重新扫描')
    const data = requireBytes(dataArg, 'data')
    if (data.length === 0) throw new Error('封面数据为空')
    if (data.length > MAX_COVER_BYTES) throw new Error('封面数据超过 12MB，已拒绝保存')
    const mediaType = typeof mediaTypeArg === 'string' ? mediaTypeArg : 'image/jpeg'

    const saved = await covers.ingest(bookId, data, `cover.${extensionForMediaType(mediaType)}`)
    if (saved === null) throw new Error('封面保存失败：图片无法解析')
    store.updateBookCover(bookId, saved)
    // REQ-18：PDF 首页回存时同样记下宽高比
    const aspect = await covers.aspectOf(bookId)
    if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
  })
}
