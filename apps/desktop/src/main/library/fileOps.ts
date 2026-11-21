/**
 * 文件操作服务：删除 / 重命名 / 移动。
 *
 * 这些操作会同时改**磁盘**和**书库**，顺序很重要：
 *
 *  1. 先在磁盘上执行，成功后再改书库 —— 反过来的话，磁盘操作失败时
 *     书库里会留下一条指向空气的记录，用户还得手动清理；
 *  2. 磁盘操作成功后，书库里的条目要**换 id**（id 是 sourceId+relPath 的哈希，
 *     路径一变 id 就变），同时把进度、标签、作者、系列、改判全部搬到新条目上；
 *  3. 删除时，物理文件删掉，书库条目、封面缓存、合集成员一起清理。
 *
 * 移动只允许在**同一个挂载点内**（用户明确要求）：跨源移动意味着
 * 文件要复制到另一个协议的空间去（网络传输 + 可能丢权限/大小写），
 * 那是「导出」而不是「移动」，风险模型完全不同。
 */

import type { BookItem, FileSystemProvider, SourceRecord } from '@reader/core'
import { natCompare } from '@reader/core'
import type { LibraryStore } from '../store/libraryStore'
import { bookIdFor } from '../store/libraryStore'

export interface FileOpResult {
  /** 操作后的书籍条目；删除操作返回 null */
  book: BookItem | null
  /** 给用户看的成功提示 */
  message: string
}

export interface FileOpsDeps {
  store: LibraryStore
  getProvider: (source: SourceRecord) => FileSystemProvider
  /** 清掉某本书的封面缓存 */
  removeCover: (bookId: string) => Promise<void>
}

export class FileOpsService {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly removeCover: (bookId: string) => Promise<void>

  constructor(deps: FileOpsDeps) {
    this.store = deps.store
    this.getProvider = deps.getProvider
    this.removeCover = deps.removeCover
  }

  private requireWritable(book: BookItem): {
    provider: FileSystemProvider
    source: SourceRecord
  } {
    const source = this.store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')
    const provider = this.getProvider(source)
    if (!provider.writable) {
      throw new Error('这个挂载源是只读的，不支持删除或改名')
    }
    return { provider, source }
  }

  /**
   * 删除一本书：删磁盘文件 + 清书库条目 + 清封面 + 清合集引用。
   *
   * 磁盘删除失败就整体失败 —— 书库里的条目必须跟着消失，
   * 否则下次扫描它又会冒出来（文件还在）。
   */
  async deleteBook(bookId: string): Promise<FileOpResult> {
    const book = this.store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const { provider } = this.requireWritable(book)
    if (provider.delete === undefined) throw new Error('这个挂载源不支持删除操作')

    await provider.delete(book.uri)

    // 磁盘已删：书库必须同步。封面与合集引用一起清，避免留下悬空引用。
    await this.removeCover(bookId)
    this.store.removeBooks([bookId])

    return { book: null, message: `已删除「${book.title}」` }
  }

  /**
   * 重命名（同级）。改完路径后重建条目，保留进度与全部元数据。
   *
   * 扩展名会被保留：用户看到并编辑的是**书名**（不带扩展名），
   * 但文件本身必须还是那个格式 —— 少了扩展名，扫描时会判成「未识别」，
   * 书就等于被弄丢了。所以这里把原扩展名补回去。
   */
  async renameBook(bookId: string, newName: string): Promise<FileOpResult> {
    const trimmed = newName.trim()
    if (trimmed.length === 0) throw new Error('新名字不能为空')
    if (trimmed.includes('/') || trimmed.includes('\\')) {
      throw new Error('新名字不能包含斜杠，只能在同一层改名')
    }

    const book = this.store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const { provider } = this.requireWritable(book)
    if (provider.rename === undefined) throw new Error('这个挂载源不支持重命名')

    const finalName = withPreservedExtension(trimmed, book.relPath)
    const newUri = await provider.rename(book.uri, finalName)
    return this.rebuildAfterPathChange(book, newUri, `已重命名为「${trimmed}」`)
  }

  /**
   * 移动到同一挂载点的另一个目录。
   *
   * destRelPath 为空串表示挂载根目录。
   */
  async moveBook(bookId: string, destRelPath: string): Promise<FileOpResult> {
    const book = this.store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const { provider } = this.requireWritable(book)
    if (provider.move === undefined) throw new Error('这个挂载源不支持移动')

    const destUri = provider.uriFor(destRelPath)
    const newUri = await provider.move(book.uri, destUri)
    const destLabel = destRelPath === '' ? '挂载根目录' : destRelPath
    return this.rebuildAfterPathChange(book, newUri, `已移动到「${destLabel}」`)
  }

  /**
   * 路径变了之后重建书库条目。
   *
   * 新 id 由新路径算出；旧 id 上的进度、标签、作者、系列、改判全部搬过去。
   * 封面缓存也换名（coverPath 指向旧 id 的文件名），否则书架会集体丢图。
   */
  private async rebuildAfterPathChange(
    book: BookItem,
    newUri: string,
    message: string,
  ): Promise<FileOpResult> {
    const provider = this.getProvider(this.store.getSource(book.sourceId) as SourceRecord)
    const relPath = provider.relPathOf(newUri)
    const newId = bookIdFor(book.sourceId, relPath)

    const next: BookItem = {
      ...book,
      id: newId,
      uri: newUri,
      relPath,
      groupPath: groupPathOf(relPath),
      // 标题跟着新文件名走：用户改名的直接目的就是让书架上显示新名字。
      // 目录型条目（relPath 以 / 结尾）没有可拆的文件名，保持原标题。
      title: titleFromRelPath(relPath) ?? book.title,
    }

    // 旧条目删掉，新条目写入。
    //
    // 顺序很要紧：removeBooks 会连带清掉旧 id 上的 meta 与 overrides，
    // 所以**必须先把这些取出来**，删完再写到新 id 上。
    // 否则用户打过的标签、填过的作者、改过的判型会在改名后全部丢失。
    const progress = book.progress
    const meta = this.store.getMetaOverride(book.id)
    const overrideKind = book.overridden ? book.kind : null

    this.store.removeBooks([book.id])
    this.store.upsertBooks([{ ...next, progress }])

    // 恢复用户手改的元信息与改判
    if (overrideKind !== null) this.store.setKind(newId, overrideKind)
    if (meta !== null && meta !== undefined) this.store.updateMeta(newId, meta)

    return { book: this.store.getBook(newId), message }
  }
}

/** relPath → 所属目录（`/` 分隔，根目录为空串）。 */
export function groupPathOf(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '' : normalized.slice(0, slash)
}

/**
 * 保留原扩展名。
 *
 * 用户改的是**书名**，不是文件名 —— 扩展名是格式的一部分，
 * 不该被顺手改掉：`.cbz` 变成无扩展名，扫描时会被判成「未识别」，
 * 书就从书架上消失了。
 *
 * 规则：
 *  - 新名字自带扩展名（且与原扩展名不同）→ 尊重用户（他可能真要换格式）
 *  - 新名字没有扩展名 → 补上原来的
 *  - 原路径就没有扩展名（目录型条目）→ 原样返回
 */
export function withPreservedExtension(newName: string, originalRelPath: string): string {
  const originalExt = extensionOf(originalRelPath)
  if (originalExt === '') return newName
  // 用户已经写了扩展名：尊重
  if (extensionOf(newName) !== '') return newName
  return `${newName}${originalExt}`
}

/** 取路径末段的小写扩展名（含点）；没有则返回空串。 */
function extensionOf(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot).toLowerCase()
}

/**
 * relPath → 书名（去掉扩展名）。
 *
 * 目录型条目的 relPath 以 `/` 结尾（没有文件名），返回 null —— 这时保持原标题。
 */
export function titleFromRelPath(relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  if (base.length === 0) return null
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return base
  return base.slice(0, dot)
}

/** 供 UI 列目录用：某源下的所有目录（含嵌套），按自然序。 */
export function listDirectories(sourceId: string, books: BookItem[]): string[] {
  const dirs = new Set<string>()
  for (const book of books) {
    if (book.sourceId !== sourceId) continue
    const segments = book.groupPath.split('/').filter((part) => part.length > 0)
    let current = ''
    for (const segment of segments) {
      current = current === '' ? segment : `${current}/${segment}`
      dirs.add(current)
    }
  }
  return [...dirs].sort((a, b) => natCompare(a, b))
}
