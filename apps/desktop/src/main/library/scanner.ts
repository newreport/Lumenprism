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
  FolderNameInfo,
  ProviderEntry,
  ScanProgress,
  ScanResult,
  ScanCommitInfo,
  SourceRecord,
} from '@reader/core'
import { classifyBook, isImageName, parseFolderName, sortNatural } from '@reader/core'
import { bookIdFor, LibraryStore } from '../store/libraryStore'
import type { CoverService } from '../covers/coverService'

const MAX_DEPTH = 8
const MAX_FILES = 20000
const CONCURRENCY = 4
const PROGRESS_INTERVAL_MS = 120
const CONFIRM_THRESHOLD = 0.7
/**
 * 扫描过程中**分批落库**的节奏。
 *
 * 为什么必须分批：100GB 级的远程共享扫完要几十分钟，如果只在最后 upsert 一次，
 * 这期间用户书架一直是空的、暂停下来也无书可看 —— 而产品要求正是
 * 「暂停后直接用当前扫描到的状态看书」。分批落库让已识别书目立刻可见。
 * 批大了界面更新慢，批小了写盘次数多；20 本 / 1.5 秒是折中。
 */
const COMMIT_EVERY = 20
const COMMIT_INTERVAL_MS = 1500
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
 * v7：修复 SMB `readRange` 把成功回调的 `null` 当失败 —— 旧库里远程源的书
 *     全被记成 format=unknown / confidence 0.1。不升版本会按「mtime + size 未变」
 *     复用旧判定，用户即便更新了程序，书架上的远程书仍然是「无法解析」。
 * v8：远程 0 字节占位文件直接标「尚未同步」；目录一次都没列出来时不再推进版本，
 *     让失败的重扫下次启动还能自动重试。
 * v9：EPUB OPF 的 series / series_index 与 ComicInfo.xml 的 Title / Series / Number /
 *     Writer 参与书名、作者、系列；旧库必须重扫才能拿到这些字段。
 * v10：B4 新增 FB2 / DOCX / HTML / Markdown / RAR / CBR / 7z；旧库里的 RAR/CBR/7z
 *     原本是 unsupported，必须重判才能打开。
 * v11：B11 新增 TAR/CBT、PPT/PPTX、RTF、MHTML、UMD、CHM、DjVu；旧库必须重扫。
 */
const CLASSIFIER_VERSION = 11

/**
 * 需要重扫的挂载源：分类器版本落后的那些。
 * 升级版本后用户不必手动点「重新扫描」——启动时后台自动补扫，
 * 否则新字段（分组 / 页数 / 作者 / 大小）在旧库里全是空值。
 */
export function staleSources(sources: SourceRecord[]): SourceRecord[] {
  return sources.filter((source) => (source.classifierVersion ?? 0) !== CLASSIFIER_VERSION)
}

const CONTAINER_EXTENSIONS = new Set([
  'zip',
  'cbz',
  'cbr',
  'rar',
  '7z',
  'pdf',
  'epub',
  'mobi',
  'azw',
  'azw3',
  'docx',
  'fb2',
  'tar',
  'cbt',
  'pptx',
  'pptm',
  'ppt',
  'rtf',
  'mhtml',
  'mht',
  'umd',
  'chm',
  'djvu',
  'djv'
])
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'mdown', 'mkd', 'html', 'htm', 'xhtml'])
const IMAGE_EXTENSION_SET = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'])

/** 扫描阶段就抽封面的格式：都是「顺序读一个文件」的成本 */
const EAGER_COVER_FORMATS = new Set(['folder', 'image', 'epub', 'mobi', 'azw3'])

/** 可执行文件 / 临时文件：永远不进书架，哪怕体积够大 */
const GARBAGE_EXTENSIONS = new Set(['exe', 'dll', 'sys', 'tmp', 'log', 'part', 'crdownload'])
/** 已知但不支持的容器：生成 unsupported 条目并给出明确文案（用户可自己转换/解压导入） */
const UNSUPPORTED_CONTAINER_EXTENSIONS = new Set(['iso'])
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
  /**
   * 取当前的「目录名正则」（settings 的 `folderNamePattern`）。
   *
   * 注入而不是直接读 SettingsStore：
   *  - 扫描器在 `tools/verify-*.ts` 里能纯 node 跑（不需要构造设置文件）；
   *  - 用户改了规则后下一次扫描立即生效，不用重启应用。
   */
  getFolderNamePattern?: () => string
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
  if (ext === 'iso') {
    return '光盘镜像不能直接当书阅读，请挂载或解压后导入'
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

/**
 * 合并「书名 regex」与「父目录 regex」的结果。
 *
 * 两处都可能命中：文件自己叫 `[完结][作者]书名.txt`，它所在的目录也可能叫
 * `[完结][作者]合集名`。规则是**主结果优先，空字段回退**：
 *  - 主结果（`primary`）通常是文件名解析，保留它给出的书名 / 卷号；
 *  - 父目录解析补上它没有的作者 / 状态；
 *  - 合集名优先用父目录的（`preferSeriesFromFallback`），因为「合集」描述的是目录。
 */
function mergeFolderInfo(
  primary: FolderNameInfo | null,
  fallback: FolderNameInfo | null,
  preferSeriesFromFallback: boolean,
): FolderNameInfo | null {
  if (primary === null) return fallback
  if (fallback === null) return primary
  return {
    status: primary.status ?? fallback.status,
    authors: primary.authors.length > 0 ? primary.authors : fallback.authors,
    title: primary.title ?? fallback.title,
    series: preferSeriesFromFallback
      ? (fallback.series ?? primary.series)
      : (primary.series ?? fallback.series),
    seriesIndex: primary.seriesIndex ?? fallback.seriesIndex,
  }
}

/** 隐藏项与系统垃圾：不参与「目录里是否只有图片」的判定，也不进书架。 */
function isJunkName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('.') || JUNK_FILE_NAMES.has(lower)
}

function emptyCounts(): ScanProgress['counts'] {
  return { comic: 0, novel: 0, unsupported: 0, pending: 0 }
}

/**
 * 一轮扫描的可控状态。
 *
 * 暂停不是「中断」：扫描协程在 `gate()` 处等一个 promise，位置、已识别的书目
 * 全部保留；恢复时原地继续，不用重新遍历目录树（远程源重新 walk 一次很贵）。
 */
interface ScanControl {
  paused: boolean
  cancelled: boolean
  waiters: Array<() => void>
  /** 把「已识别但还没落库」的书目立刻写进去（暂停 / 取消时用） */
  flush: () => void
}

export class Scanner {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly coverService: CoverService
  private readonly emit: (progress: ScanProgress) => void
  /** 目录名正则的取值入口（见 ScannerOptions 的注释） */
  private readonly getFolderNamePattern: () => string
  /** 单飞：同一挂载源同时只允许一轮扫描 */
  private readonly active = new Map<string, Promise<ScanResult>>()
  /** 每轮扫描的暂停 / 取消控制（暂停后仍留在表里，恢复后才释放） */
  private readonly controls = new Map<string, ScanControl>()

  constructor(options: ScannerOptions) {
    this.store = options.store
    this.getProvider = options.getProvider
    this.coverService = options.coverService
    this.emit = options.emit
    this.getFolderNamePattern = options.getFolderNamePattern ?? ((): string => '')
  }

  scan(sourceId: string): Promise<ScanResult> {
    const running = this.active.get(sourceId)
    if (running !== undefined) return running
    const control: ScanControl = {
      paused: false,
      cancelled: false,
      waiters: [],
      flush: () => undefined
    }
    this.controls.set(sourceId, control)
    const task = this.run(sourceId, control).finally(() => {
      // 只清理自己这一轮：暂停→恢复期间可能已经有新一轮注册进来
      if (this.active.get(sourceId) === task) this.active.delete(sourceId)
      if (this.controls.get(sourceId) === control) this.controls.delete(sourceId)
    })
    this.active.set(sourceId, task)
    return task
  }

  isScanning(sourceId: string): boolean {
    return this.active.has(sourceId)
  }

  /** 暂停：已识别的书目立刻落库，之后 worker 停在 gate 上，不再发网络请求。 */
  pause(sourceId: string): boolean {
    const control = this.controls.get(sourceId)
    if (control === undefined) return false
    if (control.paused) return true
    control.paused = true
    control.flush()
    return true
  }

  /** 恢复：放开 gate，扫描从暂停处继续（不重新遍历目录树）。 */
  resume(sourceId: string): boolean {
    const control = this.controls.get(sourceId)
    if (control === undefined) return false
    if (!control.paused) return true
    control.paused = false
    const waiters = control.waiters.splice(0)
    for (const wake of waiters) wake()
    return true
  }

  isPaused(sourceId: string): boolean {
    return this.controls.get(sourceId)?.paused === true
  }

  /**
   * 放弃一轮扫描（移除源时调用）。
   *
   * 必须同时置 cancelled 并唤醒 gate —— 否则暂停中的扫描会永远卡在 gate 上，
   * promise 不结束、`active` 不清空，之后重新挂载同一个地址会直接复用这轮死任务。
   */
  abandon(sourceId: string): void {
    const control = this.controls.get(sourceId)
    if (control === undefined) return
    control.cancelled = true
    control.paused = false
    const waiters = control.waiters.splice(0)
    for (const wake of waiters) wake()
  }

  private async run(sourceId: string, control: ScanControl): Promise<ScanResult> {
    const startedAt = Date.now()
    const source = this.store.getSource(sourceId)
    if (source === null) throw new Error(`找不到挂载源（${sourceId}），请重新挂载`)

    const provider = this.getProvider(source)
    const warnings: string[] = []
    const candidates: Candidate[] = []
    let ignored = 0
    let truncated = false
    /**
     * 是否至少成功列过一个目录。
     *
     * 不能因为「扫描函数跑完了」就推进 classifierVersion：连接被 NAS 掐断时
     * 根目录一次都没列出来，函数照样返回 warnings。旧实现这时会把版本写到最新，
     * 下次启动 `staleSources` 认为已经重扫过，永远不再尝试 —— 书架就卡在坏判定上。
     */
    let listedAny = false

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
    // 立刻发一条 listing：挂载后对话框已经关了，界面要马上看到「正在读取目录」，
    // 否则大共享的头几秒是一片空白，用户会以为挂载没动静。
    emitNow(current, true)

    /**
     * 暂停闸门。
     *
     * 返回 false = 这轮扫描已被放弃（源被移除），调用方必须立刻收工。
     * 每次进出一层目录、每个候选书之前都要过这道闸：否则「暂停」之后
     * 还在飞的一批请求会继续压 NAS，用户以为停了其实没停。
     */
    const gate = async (): Promise<boolean> => {
      while (control.paused && !control.cancelled) {
        await new Promise<void>((resolve) => control.waiters.push(resolve))
      }
      return !control.cancelled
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
      if (!(await gate())) return
      // 读目录也可能很慢（远程源一次 readdir 要往返）：把「正在读哪一层」推出去
      emitNow({ ...current, phase: 'listing', currentPath: dir.relPath === '' ? '/' : dir.relPath })
      let children: ProviderEntry[]
      try {
        children = await provider.list(dir.uri)
        listedAny = true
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
        if (!(await gate())) return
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
    /**
     * 每个目录下有多少个候选书。
     *
     * 目录名解析出的书名要落到 `title` 上，但**只在该目录只有一本书**时才敢替换：
     * 一个目录里十本小说，把十本都改成同一个合集名，书架会变成十张同名卡。
     */
    const candidatesPerGroup = new Map<string, number>()
    for (const candidate of candidates) {
      const key = groupPathOf(candidate.entry.relPath)
      candidatesPerGroup.set(key, (candidatesPerGroup.get(key) ?? 0) + 1)
    }
    const folderNamePattern = this.getFolderNamePattern()
    const existingByUri = new Map<string, BookItem>()
    for (const book of this.store.listBooksOfSource(sourceId)) existingByUri.set(book.uri, book)

    // 按候选索引落位：并发完成顺序不影响书架顺序
    const builtBooks: (BookItem | null)[] = new Array(total).fill(null)
    const counts = emptyCounts()
    /** 已落库的候选下标：分批落库不能把同一本反复写 */
    const committed = new Set<number>()
    /** 每个下标是否已经判定完（无论成败）：用于找出「连续完成」的前缀 */
    const doneFlags: boolean[] = new Array(total).fill(false)
    /** 连续完成的前缀长度：commit 只需要扫到这里，不再从 0 遍历整个 builtBooks */
    let lowestPending = 0
    let commitCursor = 0
    let lastCommitAt = Date.now()
    let lastCommitInfoAt: number | null = null
    const commit = (): ScanCommitInfo | null => {
      // 源在扫描途中被移除：绝不把结果写回去（见阶段 3 的同一道判断）
      if (this.store.getSource(sourceId) === null) return null
      const batch: BookItem[] = []
      const changedFiles: string[] = []
      for (let index = commitCursor; index < lowestPending; index += 1) {
        const book = builtBooks[index]
        if (book === null || book === undefined || committed.has(index)) continue
        committed.add(index)
        batch.push(book)
        /*
         * 同一路径换了文件：book_id 不变，但页尺寸缓存属于旧文件，必须整本清掉。
         * 只比体积 / mtime / 页数，不碰用户数据；清完下次打开按新文件头像重算。
         */
        const previous = existingByUri.get(book.uri)
        if (
          previous !== undefined &&
          (previous.sizeBytes !== book.sizeBytes ||
            previous.mtime !== book.mtime ||
            (previous.pageCount ?? 0) !== (book.pageCount ?? 0))
        ) {
          changedFiles.push(book.id)
        }
      }
      // 这一段已经全部检查过（有书的已入 committed），下次从这里继续
      commitCursor = lowestPending
      if (batch.length === 0) return null
      if (changedFiles.length > 0) this.store.deletePageSizes(changedFiles)
      const startedAt = process.hrtime.bigint()
      this.store.upsertBooks(batch)
      const now = Date.now()
      const info: ScanCommitInfo = {
        batchSize: batch.length,
        changedIds: batch.map((book) => book.id),
        durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
        sincePreviousMs: lastCommitInfoAt === null ? null : now - lastCommitInfoAt,
        at: now,
      }
      lastCommitInfoAt = now
      lastCommitAt = now
      return info
    }
    // 暂停 / 取消时要能立刻把「已识别未落库」的书目交出去
    control.flush = () => {
      const info = commit()
      // 暂停前最后一批也要把变化的 id 推给渲染层，否则书架会漏掉这一批
      if (info !== null) emitNow({ ...current, commit: info }, true)
    }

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

      /*
       * 目录名解析（settings.folderNamePattern）。
       *
       * 两处都试：
       *  - 书自己的名字（目录型漫画就是目录名；TXT 则是去掉扩展名的文件名）；
       *  - 父目录名（「xs/[完结][作者]书名/001.txt」这种合集式布局）。
       * 文件名结果作为主结果，父目录补作者 / 状态；合集名优先取父目录的。
       */
      const ownName = titleOf(entry.name, entry.isDir)
      const parentName = entry.isDir ? null : seriesOf(groupPath)
      const parsedOwn =
        folderNamePattern === '' ? null : parseFolderName(ownName, folderNamePattern)
      const parsedParent =
        folderNamePattern === '' || parentName === null
          ? null
          : parseFolderName(parentName, folderNamePattern)
      const parsed = mergeFolderInfo(parsedOwn, parsedParent, parsedOwn !== null && parsedParent !== null)
      const siblings = Math.max(1, candidatesPerGroup.get(groupPath) ?? 1)
      /*
       * 什么时候用解析出的书名覆盖 title：
       *  1. 书自己那个名字就能解析出书名（文件名 / 目录名本身就是元数据）；
       *  2. 目录型漫画（目录名就是它的书名）；
       *  3. 这个目录里只有这一本书（父目录名可以安全地代表它）。
       * 多条目录共用一个父目录时，各自保留文件名，只共享合集名。
       */
      const ownParsedTitle = parsedOwn?.title ?? null
      const titleFromFolder =
        (ownParsedTitle ?? parsed?.title ?? null) !== null &&
        (ownParsedTitle !== null || entry.isDir || siblings === 1)
      const parsedAuthor = parsed?.authors.length ? parsed.authors.join(' / ') : null
      const parsedSeries = parsed?.series ?? null
      const parsedSeriesIndex = parsed?.seriesIndex ?? null
      const parsedStatus = parsed?.status ?? null

      // 未知扩展名：不读文件头、不解包、不生成封面，直接落成「不支持」待确认条目
      if (candidate.unknown === true) {
        return {
          id: bookId,
          sourceId,
          uri: entry.uri,
          relPath: entry.relPath,
          title: titleFromFolder && parsed?.title !== null && parsed?.title !== undefined
            ? parsed.title
            : titleOf(entry.name, entry.isDir),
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
          author: metaOverride?.author ?? parsedAuthor ?? existing?.author ?? null,
          series:
            metaOverride !== null && 'series' in metaOverride
              ? (metaOverride.series ?? null)
              : (parsedSeries ?? existing?.series ?? seriesOf(groupPath)),
          status: parsedStatus ?? existing?.status ?? null,
          folderNameParsed: parsed !== null,
          seriesIndex:
            metaOverride?.seriesIndex ?? parsedSeriesIndex ?? existing?.seriesIndex ?? null,
          pageCount: null,
          coverPath: null,
          // 用户数据：扫描器不知道它们，从既有记录保住
          coverCustom: existing?.coverCustom ?? null,
          favorite: existing?.favorite ?? false,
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
          // 增量复用必须把已落库书名带回来：v9 之后书名可能来自 OPF / ComicInfo，
          // 不传的话下一轮会把「星海纪事 3」又退回文件名。
          title: existing.title,
          series: existing.series,
          seriesIndex: existing.seriesIndex,
        }
      } else {
        /*
         * 远程共享（尤其手机/网盘类）常把未同步的文件暴露成 0 字节占位。
         * 这种条目去读中央目录只会得到「文件损坏」，既不准确也白耗一次网络往返；
         * 直接标成未同步，让用户在书架上看到真实原因。
         */
        classification =
          !entry.isDir && entry.size === 0
            ? {
                kind: 'unsupported',
                format: 'unknown',
                confidence: 0.1,
                evidence: ['文件大小为 0 字节：可能尚未同步完成或只是占位，当前没有任何内容可读'],
                pageCount: null,
                author: null
              }
            : await classifyBook({
                name: entry.name,
                size: entry.size,
                range: (offset, length) => provider.readRange(entry.uri, offset, length),
                isDirectory: images !== undefined,
                folderImageCount: images?.length,
                folderOtherCount: 0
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
        title: titleFromFolder && parsed?.title !== null && parsed?.title !== undefined
          ? parsed.title
          : (classification.title ?? titleOf(entry.name, entry.isDir)),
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
        author:
          metaOverride?.author ?? parsedAuthor ?? classification.author ?? existing?.author ?? null,
        series:
          metaOverride !== null && 'series' in metaOverride
            ? (metaOverride.series ?? null)
            : (parsedSeries ?? classification.series ?? existing?.series ?? seriesFromFolder),
        status: parsedStatus ?? existing?.status ?? null,
        folderNameParsed: parsed !== null,
        seriesIndex:
          metaOverride?.seriesIndex ??
          parsedSeriesIndex ??
          classification.seriesIndex ??
          existing?.seriesIndex ??
          null,
        pageCount,
        coverPath: reusedCover,
        // 用户数据：扫描器不知道它们，从既有记录保住
        coverCustom: existing?.coverCustom ?? null,
        favorite: existing?.favorite ?? false,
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
        // 暂停 / 取消：停在闸门前，不再发任何网络请求
        if (!(await gate())) return
        const index = cursor
        cursor += 1
        if (index >= total) return
        const candidate = candidates[index]
        if (candidate === undefined) {
          doneFlags[index] = true
          while (lowestPending < total && doneFlags[lowestPending]) lowestPending += 1
          continue
        }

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
        doneFlags[index] = true
        while (lowestPending < total && doneFlags[lowestPending]) lowestPending += 1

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
        // 分批落库：暂停 / 断网 / 关窗口之前识别出的书也要能用
        if (processed % COMMIT_EVERY === 0 || Date.now() - lastCommitAt >= COMMIT_INTERVAL_MS) {
          const info = commit()
          if (info !== null) emitNow({ ...current, commit: info }, true)
        }
        // 让出事件循环：避免 2 万次 stat/解析把窗口拖到无响应
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }

    const workerCount = Math.max(1, Math.min(CONCURRENCY, total))
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    // ── 阶段 3：落库 ──────────────────────────────────────────────────
    // 被放弃（移除源）或源已不在：不写库，也不发 done 让界面误以为扫完了
    if (control.cancelled || this.store.getSource(sourceId) === null) {
      const finishedAt = Date.now()
      const result: ScanResult = {
        sourceId,
        scanned: 0,
        comic: 0,
        novel: 0,
        unsupported: 0,
        pending: 0,
        elapsedMs: finishedAt - startedAt,
        warnings: [
          ...warnings,
          this.store.getSource(sourceId) === null
            ? '挂载源已不在书库，本次结果未写入'
            : '扫描已取消'
        ],
      }
      return result
    }

    current = { ...current, phase: 'indexing', scanned: total, total, counts: { ...counts } }
    emitNow(current)

    const books = builtBooks.filter((book): book is BookItem => book !== null)

    // 全量补一次：分批落库按「已识别」写，这里保证最终集合一致（upsert 幂等）
    const rest = builtBooks.filter(
      (book, index): book is BookItem => book !== null && !committed.has(index)
    )
    const finalStartedAt = process.hrtime.bigint()
    // 已分批提交过的书不再 upsert 一遍：只有最后不足一批的余数需要补写
    if (rest.length > 0) this.store.upsertBooks(rest)
    const finalAt = Date.now()
    if (rest.length > 0) {
      // 不足一个 commit 批次（<20 本源 / 最后余数）也要推变化 id，扫描结束书架才不会停在旧列表
      emitNow(
        {
          ...current,
          commit: {
            batchSize: rest.length,
            changedIds: rest.map((book) => book.id),
            durationMs: Number(process.hrtime.bigint() - finalStartedAt) / 1e6,
            sincePreviousMs: lastCommitInfoAt === null ? null : finalAt - lastCommitInfoAt,
            at: finalAt,
          },
        },
        true
      )
    }
    control.flush = () => undefined
    const finishedAt = Date.now()
    if (listedAny) {
      this.store.touchSource(sourceId, finishedAt, CLASSIFIER_VERSION)
    } else {
      // 一次目录都没列出来：别把 classifierVersion 推到最新，否则自动补扫再也不会触发。
      warnings.push('没有成功读取任何目录，本次不更新分类器版本（下次启动会重试）')
    }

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
