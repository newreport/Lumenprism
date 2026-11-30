/**
 * IPC 域：阅读链路（pages / novel / covers）。
 */

import { dialog } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { IpcContext, IpcHandle } from './shared'
import { extensionForMediaType, requireBytes, requireIndex, requireString } from './shared'
import { IPC } from '../../shared/ipc'
import { BOOKMARK_TITLE_MAX } from '@reader/core'
import { t } from '../../shared/i18n'

const MAX_COVER_BYTES = 12 * 1024 * 1024

/** 系统图片选择器允许的格式；与 coverService 的 COVER_EXTENSIONS 对齐（去掉 jxl，系统对话框基本不认） */
const CUSTOM_COVER_FILTERS = [
  {
    get name() {
      return t('dialog.image-filter')
    },
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif']
  }
]

/** 读一个本地图片文件为字节；超过上限返回 null。 */
async function readImageFile(file: string): Promise<Uint8Array | null> {
  const stats = await fsp.stat(file).catch(() => null)
  if (stats === null || !stats.isFile()) return null
  if (stats.size === 0 || stats.size > MAX_COVER_BYTES) return null
  return new Uint8Array(await fsp.readFile(file))
}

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

  // ── bookmarks（页书签，按书持久化） ────────────────────────────────────

  handle(IPC.bookmarksList, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (store.getBook(bookId) === null) throw new Error('书库中找不到这本书，请重新扫描')
    return store.listBookmarks(bookId)
  })

  handle(IPC.bookmarksToggle, (bookIdArg, pageIndexArg, titleArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const pageIndex = requireIndex(pageIndexArg)
    if (pageIndex < 0) throw new Error('页码无效：不能是负数')
    const title = typeof titleArg === 'string' ? titleArg.slice(0, BOOKMARK_TITLE_MAX) : ''
    const result = store.toggleBookmark(bookId, pageIndex, title)
    if (result === null) throw new Error('书库中找不到这本书，请重新扫描')
    return result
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

  /**
   * 选一张本地图片当封面。
   *
   * 文件落到 `<coversDir>/<id>.custom.<ext>`，与原封面并存；协议层优先返回自定义那份。
   * **不修改原书文件**（HomuraReader 口径）。用户取消返回 null，不报错。
   */
  handle(IPC.coverPickCustom, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const book = store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const picked = await dialog.showOpenDialog({
      title: t('dialog.choose-cover'),
      buttonLabel: t('dialog.set-as-cover'),
      properties: ['openFile'],
      filters: CUSTOM_COVER_FILTERS
    })
    if (picked.canceled) return null
    const file = picked.filePaths[0]
    if (file === undefined || file.length === 0) return null

    const bytes = await readImageFile(file)
    if (bytes === null) throw new Error('图片读取失败：文件为空或超过 12MB')

    const setAt = Date.now()
    const saved = await covers.setCustom(bookId, bytes, path.basename(file))
    if (saved === null) throw new Error('封面设置失败：图片无法解析')

    // 自定义封面生效后，封面路径与宽高比都要按新图重算（REQ-18 的「按第一页大小」靠它）
    const aspect = await covers.aspectOf(bookId)
    const updated = store.setCoverCustom(bookId, setAt)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
    return store.getBook(bookId)
  })

  /** 恢复原封面：删自定义文件 + 清标记，不碰挂载源。 */
  handle(IPC.coverResetCustom, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const book = store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')
    if ((book.coverCustom ?? null) === null) return book

    await covers.clearCustom(bookId)
    store.setCoverCustom(bookId, null)
    // 宽高比回到原封面的（aspectCache 已被 clearCustom 清掉，这里会读原文件重算）
    const aspect = await covers.aspectOf(bookId)
    if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
    return store.getBook(bookId)
  })
}
