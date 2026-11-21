/**
 * 扫描编排。
 *
 * 规则（与产品定义一致，不允许在这里自由发挥）：
 *  1. 目录内「除了图片什么都没有」（隐藏项/系统垃圾不算）→ 整个目录算「一本漫画」，不再深入；
 *     混装目录（图片 + txt/压缩包）视为章节夹，继续往下走，且其中的散图不单独成书。
 *     （挂载根除外：根目录通常是书库，贸然当成一本书会吞掉整个书架。）
 *  2. zip/cbz/pdf/epub/txt/md/单图 进分类器；其余「像书」的未知文件（>= 1KB、
 *     非 exe/dll/tmp 等系统垃圾）也生成 kind=unsupported 的条目，让用户看得见
 *     「这个文件不支持」，而不是静默消失。真正的垃圾文件仍然丢弃。
 *  3. 增量：uri + mtime + size 都没变且用户没改判过 → 复用上次判定与页数，
 *     只刷新 sourceId 关联。用户 overridden 的 kind 永远保留。
 *  4. 任何单本书的解析失败都只记 warning，绝不中断整轮扫描。
 *  5. 封面分两档：folder / image / epub 扫描时顺手抽；zip / cbz 留给书架懒抽
 *     （3569 个 zip 全量解包会把一次扫描拖成几分钟）。
 */

import type {
  BookItem,
  BookKind,
  Classification,
  FileSystemProvider,
  ProviderEntry,
  ScanProgress,
  ScanResult,
  SourceRecord,
} from '@reader/core'
import { classifyBook, isImageName, sortNatural } from '@reader/core'
import { bookIdFor, LibraryStore } from '../store/libraryStore'
import type { CoverService } from '../covers/coverService'

const MAX_DEPTH = 8
const MAX_FILES = 20000
const CONCURRENCY = 4
const PROGRESS_INTERVAL_MS = 120
const CONFIRM_THRESHOLD = 0.7
/**
 * 分类器版本。改动识别规则 / 修了解包 bug 时 +1：
 * 旧缓存里 mtime 与 size 都没变，但判定结论已经过期，
 * 没有这个版本号就只能让用户删库重扫。
 *
 * v3：图片型 EPUB 改判为漫画、目录要求「只有图片」、新增 groupPath/作者。
 * v4：EPUB 漫画判定加 spine 文字量抽样——「带插图的文本小说」
 *     （源氏物语 66图/73页这类）不再被数量判据误判成漫画。
 * v5：MOBI 从「不支持」改为可读（小说型走小说内核、漫画型走页源）。
 *     旧库里这些书是 unsupported，不升版本号就不会重判，用户升级后仍然打不开。
 * v6：AZW3（KF8）纳入可读范围，且 KF8 的 `kindle:embed:` 图片引用参与页序换算。
 *     旧库里 97 本 AZW3 都是 unsupported，必须升版本触发重扫。
 */
const CLASSIFIER_VERSION = 6

/**
 * 需要重扫的挂载源：分类器版本落后的那些。
 * 升级版本后用户不必手动点「重新扫描」——启动时后台自动补扫，
 * 否则新字段（分组 / 页数 / 作者 / 大小）在旧库里全是空值。
 */
export function staleSources(sources: SourceRecord[]): SourceRecord[] {
  return sources.filter((source) => (source.classifierVersion ?? 0) !== CLASSIFIER_VERSION)
}

const CONTAINER_EXTENSIONS = new Set(['zip', 'cbz', 'pdf', 'epub', 'mobi', 'azw', 'azw3'])
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown'])
const IMAGE_EXTENSION_SET = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'])

/** 扫描阶段就抽封面的格式：都是「顺序读一个文件」的成本 */
const EAGER_COVER_FORMATS = new Set(['folder', 'image', 'epub', 'mobi', 'azw3'])

/** 可执行文件 / 临时文件：永远不进书架，哪怕体积够大 */
const GARBAGE_EXTENSIONS = new Set(['exe', 'dll', 'sys', 'tmp', 'log', 'part', 'crdownload'])
/** 已知但不支持的容器：生成 unsupported 条目并给出明确文案（用户可自己转换/解压导入） */
const UNSUPPORTED_CONTAINER_EXTENSIONS = new Set(['rar', 'cbr', '7z', 'iso', 'azw3', 'azw'])
/** 比这还小的未知文件多半是 .nfo / .cue / 封面残留，不值得占书架 */
const MIN_UNSUPPORTED_FILE_SIZE = 1024
/** 提供商已过滤隐藏项，这里再兜一层系统垃圾文件名 */
const JUNK_FILE_NAMES = new Set(['thumbs.db', 'desktop.ini', '.ds_store'])

const UNSUPPORTED_EVIDENCE = '文件头与扩展名均无法识别'
const UNSUPPORTED_CONFIDENCE = 0.2

export interface ScannerOptions {
  store: LibraryStore
  getProvider: (source: SourceRecord) => FileSystemProvider
  coverService: CoverService
  /** 进度出口：由 IPC 层注入，扫描器不直接碰 BrowserWindow */
  emit: (progress: ScanProgress) => void
}

interface Candidate {
  entry: ProviderEntry
  /** 目录型漫画：直接子图列表（已按自然序排好） */
  images?: ProviderEntry[]
  /** 未知扩展名：跳过分类器，直接记为「不支持」，等用户确认或改判 */
  unknown?: boolean
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

/** 该文件名是否值得进入分类器；返回 false 的扩展名一律忽略。 */
function isCandidateFile(name: string): boolean {
  const ext = extensionOf(name)
  if (ext === '') return false
  if (CONTAINER_EXTENSIONS.has(ext)) return true
  if (TEXT_EXTENSIONS.has(ext)) return true
  return IMAGE_EXTENSION_SET.has(ext)
}

/**
 * 未知扩展名里，哪些值得作为「不支持」条目展示。
 * 只按扩展名与体积判断，不读文件头 —— 扫描几千个文件时不能为此变慢。
 */
function isUnsupportedCandidate(entry: ProviderEntry): boolean {
  const ext = extensionOf(entry.name)
  if (ext === '') return false
  if (GARBAGE_EXTENSIONS.has(ext)) return false
  if (entry.size < MIN_UNSUPPORTED_FILE_SIZE) return false
  const lower = entry.name.toLowerCase()
  if (lower.startsWith('.') || JUNK_FILE_NAMES.has(lower)) return false
  return true
}

/** unsupported 条目的判定依据：已知容器与完全未知文件给不同文案，方便用户处置。 */
function unsupportedEvidence(name: string): string {
  const ext = extensionOf(name)
  if (ext === 'azw3' || ext === 'azw') {
    return 'Kindle 私有格式（KF8），请用 Calibre 转为 EPUB'
  }
  if (ext === 'cbr') {
    return 'RAR 漫画包，请解压或改名为 .cbz 后重新扫描'
  }
  if (UNSUPPORTED_CONTAINER_EXTENSIONS.has(ext)) {
    return `暂不支持 .${ext} 容器，请解压后按目录导入`
  }
  return UNSUPPORTED_EVIDENCE
}

function titleOf(name: string, isDir: boolean): string {
  if (isDir) return name
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** 相对路径的目录部分（统一 `/` 分隔，根目录为空串）。 */
function groupPathOf(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '' : normalized.slice(0, slash)
}

/** 直接父目录名；挂在源根下的单本书没有系列。 */
function seriesOf(groupPath: string): string | null {
  if (groupPath === '') return null
  const segments = groupPath.split('/')
  const last = segments[segments.length - 1]
  return last !== undefined && last.length > 0 ? last : null
}

/** 隐藏项与系统垃圾：不参与「目录里是否只有图片」的判定，也不进书架。 */
function isJunkName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('.') || JUNK_FILE_NAMES.has(lower)
}

function emptyCounts(): ScanProgress['counts'] {
  return { comic: 0, novel: 0, unsupported: 0, pending: 0 }
}

export class Scanner {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly coverService: CoverService
  private readonly emit: (progress: ScanProgress) => void
  /** 单飞：同一挂载源同时只允许一轮扫描 */
  private readonly active = new Map<string, Promise<ScanResult>>()

  constructor(options: ScannerOptions) {
    this.store = options.store
    this.getProvider = options.getProvider
    this.coverService = options.coverService
    this.emit = options.emit
  }

  scan(sourceId: string): Promise<ScanResult> {
    const running = this.active.get(sourceId)
    if (running !== undefined) return running
    const task = this.run(sourceId).finally(() => {
      this.active.delete(sourceId)
    })
    this.active.set(sourceId, task)
    return task
  }

  isScanning(sourceId: string): boolean {
    return this.active.has(sourceId)
  }

  private async run(sourceId: string): Promise<ScanResult> {
    const startedAt = Date.now()
    const source = this.store.getSource(sourceId)
    if (source === null) throw new Error(`找不到挂载源（${sourceId}），请重新挂载`)

    const provider = this.getProvider(source)
    const warnings: string[] = []
    const candidates: Candidate[] = []
    let ignored = 0
    let truncated = false

    let lastEmitAt = 0
    const emitNow = (progress: ScanProgress, force = false): void => {
      const now = Date.now()
      if (!force && now - lastEmitAt < PROGRESS_INTERVAL_MS) return
      lastEmitAt = now
      try {
        this.emit(progress)
      } catch {
        // 窗口已关闭时 send 会抛，扫描必须继续
      }
    }

    let current: ScanProgress = {
      sourceId,
      phase: 'listing',
      scanned: 0,
      total: 0,
      currentPath: source.uri,
      counts: emptyCounts(),
    }

    // ── 阶段 1：遍历目录树 ─────────────────────────────────────────────
    let filesSeen = 0
    const rootEntry: ProviderEntry = {
      uri: provider.rootUri,
      relPath: '',
      name: source.label,
      size: 0,
      mtime: 0,
      isDir: true,
    }

    const walk = async (dir: ProviderEntry, depth: number): Promise<void> => {
      if (truncated) return
      let children: ProviderEntry[]
      try {
        children = await provider.list(dir.uri)
      } catch (error) {
        warnings.push(`无法读取目录「${dir.relPath === '' ? '/' : dir.relPath}」：${messageOf(error)}`)
        return
      }

      const meaningful = children.filter((child) => !isJunkName(child.name))
      const images = meaningful.filter((child) => !child.isDir && isImageName(child.name))
      const others = meaningful.filter((child) => !child.isDir && !isImageName(child.name))

      // 目录即一本书：必须「除图片外什么都没有」，混装目录视为章节夹继续往下走。
      // 根目录不参与，否则整个书库会被当成一本漫画。
      if (depth > 0 && images.length >= 1 && others.length === 0) {
        candidates.push({ entry: dir, images: sortNatural(images, (item) => item.name) })
        emitNow({ ...current, scanned: candidates.length, total: candidates.length, currentPath: dir.relPath })
        return
      }
      // 混装目录里的图片属于章节内容，不能一张图算一本书
      const mixedImageDir = images.length > 0

      for (const child of children) {
        if (truncated) return
        if (child.isDir) {
          // .verysync / .git / Archive 之类的隐藏目录一律不扫
          if (isJunkName(child.name)) {
            ignored += 1
            continue
          }
          if (depth + 1 > MAX_DEPTH) {
            warnings.push(`目录层级超过 ${MAX_DEPTH} 层，已跳过「${child.relPath}」`)
            continue
          }
          await walk(child, depth + 1)
          continue
        }

        if (isJunkName(child.name)) {
          ignored += 1
          continue
        }

        filesSeen += 1
        if (filesSeen > MAX_FILES) {
          truncated = true
          warnings.push(`文件数量超过 ${MAX_FILES}，已提前结束扫描（可挂载更具体的子目录）`)
          return
        }
        if (mixedImageDir && isImageName(child.name)) {
          ignored += 1
          continue
        }
        if (!isCandidateFile(child.name)) {
          if (isUnsupportedCandidate(child)) {
            candidates.push({ entry: child, unknown: true })
            emitNow({ ...current, scanned: candidates.length, total: candidates.length, currentPath: child.relPath })
          } else {
            ignored += 1
          }
          continue
        }
        candidates.push({ entry: child })
        emitNow({ ...current, scanned: candidates.length, total: candidates.length, currentPath: child.relPath })
      }
    }

    await walk(rootEntry, 0)

    // ── 阶段 2：并发判定 + 封面 ───────────────────────────────────────
    const total = candidates.length
    const existingByUri = new Map<string, BookItem>()
    for (const book of this.store.listBooksOfSource(sourceId)) existingByUri.set(book.uri, book)

    // 按候选索引落位：并发完成顺序不影响书架顺序
    const builtBooks: (BookItem | null)[] = new Array(total).fill(null)
    const counts = emptyCounts()

    current = { ...current, phase: 'probing', scanned: 0, total, counts: { ...counts }, currentPath: '' }
    emitNow(current, true)

    let cursor = 0
    let processed = 0

    const build = async (candidate: Candidate): Promise<BookItem> => {
      const entry = candidate.entry
      const bookId = bookIdFor(sourceId, entry.relPath)
      const existing = existingByUri.get(entry.uri)
      const override = this.store.getOverride(bookId)
      const groupPath = groupPathOf(entry.relPath)
      const metaOverride = this.store.getMetaOverride(bookId)
      const images = candidate.images

      // 未知扩展名：不读文件头、不解包、不生成封面，直接落成「不支持」待确认条目
      if (candidate.unknown === true) {
        return {
          id: bookId,
          sourceId,
          uri: entry.uri,
          relPath: entry.relPath,
          title: titleOf(entry.name, entry.isDir),
          format: 'unknown',
          kind: override ?? 'unsupported',
          confidence: UNSUPPORTED_CONFIDENCE,
          needsConfirm: override !== null ? false : true,
          evidence: [unsupportedEvidence(entry.name)],
          overridden: override !== null,
          autoKind: 'unsupported',
          sizeBytes: entry.size,
          mtime: entry.mtime,
          groupPath,
          tags: metaOverride?.tags ?? existing?.tags ?? [],
        tagIds: metaOverride?.tagIds ?? existing?.tagIds ?? [],
          author: metaOverride?.author ?? existing?.author ?? null,
          series:
            metaOverride !== null && 'series' in metaOverride
              ? (metaOverride.series ?? null)
              : (existing?.series ?? seriesOf(groupPath)),
          seriesIndex: metaOverride?.seriesIndex ?? existing?.seriesIndex ?? null,
          pageCount: null,
          coverPath: null,
          addedAt: existing?.addedAt ?? Date.now(),
          progress: existing?.progress ?? null,
        }
      }

      const sameStat =
        existing !== undefined &&
        (source.classifierVersion ?? 0) === CLASSIFIER_VERSION &&
        existing.mtime === entry.mtime &&
        (entry.isDir ? true : existing.sizeBytes === entry.size)

      let classification: Classification
      if (sameStat && existing !== undefined) {
        classification = {
          // 复用判定时 kind 最终会被 override 覆盖，这里给个安全值
          kind: existing.kind,
          format: existing.format,
          confidence: existing.confidence,
          evidence: [...existing.evidence],
          pageCount: existing.pageCount,
          author: existing.author,
        }
      } else {
        classification = await classifyBook({
          name: entry.name,
          size: entry.size,
          range: (offset, length) => provider.readRange(entry.uri, offset, length),
          isDirectory: images !== undefined,
          folderImageCount: images?.length,
          folderOtherCount: 0,
        })
      }

      const kind: BookKind = override ?? classification.kind
      const pageCount = images !== undefined ? images.length : classification.pageCount
      // 目录型漫画的体积 = 目录内图片之和（entry.size 对目录来说是 0）
      const sizeBytes =
        images !== undefined
          ? images.reduce((sum, image) => sum + Math.max(0, image.size), 0)
          : entry.size
      const seriesFromFolder = seriesOf(groupPath)

      // 已有封面文件继续复用（即使被改判成非漫画，也不白扔一份缓存）
      const reusedCover = await this.coverService.pathOf(bookId)

      const book: BookItem = {
        id: bookId,
        sourceId,
        uri: entry.uri,
        relPath: entry.relPath,
        title: titleOf(entry.name, entry.isDir),
        format: classification.format,
        kind,
        confidence: classification.confidence,
        needsConfirm: override !== null ? false : classification.confidence < CONFIRM_THRESHOLD,
        evidence: classification.evidence,
        overridden: override !== null,
        autoKind: classification.kind,
        sizeBytes,
        mtime: entry.mtime,
        groupPath,
        tags: metaOverride?.tags ?? existing?.tags ?? [],
        tagIds: metaOverride?.tagIds ?? existing?.tagIds ?? [],
        author: metaOverride?.author ?? classification.author ?? existing?.author ?? null,
        series:
          metaOverride !== null && 'series' in metaOverride
            ? (metaOverride.series ?? null)
            : (existing?.series ?? seriesFromFolder),
        seriesIndex: metaOverride?.seriesIndex ?? existing?.seriesIndex ?? null,
        pageCount,
        coverPath: reusedCover,
        addedAt: existing?.addedAt ?? Date.now(),
        progress: existing?.progress ?? null,
      }

      // folder / image / epub：扫描时顺手抽；zip / cbz 留给书架懒抽
      if (book.coverPath === null && EAGER_COVER_FORMATS.has(book.format)) {
        try {
          if (await this.coverService.ensure(book, provider)) {
            book.coverPath = await this.coverService.pathOf(bookId)
          }
        } catch (error) {
          // CoverService 内部已吞异常；这里再兜一层，绝不让封面拖垮扫描
          warnings.push(`封面生成失败「${entry.relPath}」：${messageOf(error)}`)
        }
      }

      return book
    }

    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor
        cursor += 1
        if (index >= total) return
        const candidate = candidates[index]
        if (candidate === undefined) continue

        let book: BookItem | null = null
        try {
          book = await build(candidate)
        } catch (error) {
          warnings.push(`无法识别「${candidate.entry.relPath}」：${messageOf(error)}`)
        }

        if (book !== null) {
          builtBooks[index] = book
          if (book.kind === 'comic') counts.comic += 1
          else if (book.kind === 'novel') counts.novel += 1
          else counts.unsupported += 1
          if (book.needsConfirm) counts.pending += 1
        }

        processed += 1
        current = {
          ...current,
          phase: 'probing',
          scanned: processed,
          total,
          currentPath: candidate.entry.relPath,
          counts: { ...counts },
        }
        emitNow(current)
        // 让出事件循环：避免 2 万次 stat/解析把窗口拖到无响应
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }

    const workerCount = Math.max(1, Math.min(CONCURRENCY, total))
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    // ── 阶段 3：落库 ──────────────────────────────────────────────────
    current = { ...current, phase: 'indexing', scanned: total, total, counts: { ...counts } }
    emitNow(current)

    const books = builtBooks.filter((book): book is BookItem => book !== null)

    this.store.upsertBooks(books)
    const finishedAt = Date.now()
    this.store.touchSource(sourceId, finishedAt, CLASSIFIER_VERSION)

    if (ignored > 0) {
      console.info(`[scan] ${source.id} 忽略 ${ignored} 个非书籍文件`)
    }

    const result: ScanResult = {
      sourceId,
      scanned: books.length,
      comic: counts.comic,
      novel: counts.novel,
      unsupported: counts.unsupported,
      pending: counts.pending,
      elapsedMs: finishedAt - startedAt,
      warnings,
    }

    emitNow(
      {
        sourceId,
        phase: 'done',
        scanned: total,
        total,
        currentPath: '',
        counts: { ...counts },
      },
      true,
    )

    return result
  }
}
