/**
 * 书库持久化 —— SQLite（schema v7）。
 *
 * 生产数据只写 `lumenprism.db`，不再写 `library.json` / `progress.json`。
 * 内存里仍保留一份规范化快照：书架排序、自动合集、扫描增量都直接读它，
 * SQLite 只负责事务落盘。旧 JSON 只在启动时作为一次性的迁移来源，
 * 迁移成功后立即删除（临时 QA 沙箱除外，见 shouldMirrorDebugJson）。
 *
 * v7 起书库带跨设备身份：每本书有 `syncKey`（源逻辑名 + 相对路径），
 * 每条用户可编辑记录有 `userUpdatedAt`。它们只服务同步合并，不改变书架行为。
 *
 * 可靠性要点：
 *  - 书目与进度同一事务写入，掉电不会出现「书在、进度没了」的半套状态；
 *  - 150 ms / 400 ms 防抖合并高频写；
 *  - 封面路径落盘时写成「相对缓存根」的形式，数据目录一挪不会集体失效。
 */

import { createHash, randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type {
  Annotation,
  AnnotationColor,
  AnnotationDraft,
  AnnotationKind,
  AnnotationPatch,
  AnnotationRect,
  BookItem,
  BookKind,
  BookMetaPatch,
  BookProgress,
  Collection,
  CollectionRule,
  SourceRecord,
  TagNode,
  PageBookmark,
  BookmarkToggle,
  SyncAnnotation,
  SyncBookState,
  SyncPayload,
  SyncTombstone
} from '@reader/core'
import {
  bookSyncKey,
  bookmarkSyncKey,
  defaultSourceSyncKey,
  evaluateAchievements,
  natCompare,
  normalizeBookmarks,
  normalizeRating,
  normalizeReadingStatus,
  normalizeReview,
  sanitizeDailyGoalMinutes,
  toggleBookmark,
  type ReadingAchievementId
} from '@reader/core'
import { AppSqlite, shouldMirrorDebugJson, type DirtyLibraryWrite } from './sqliteStore'
import {
  MAX_AUTHOR_LENGTH,
  MAX_COLLECTION_DEPTH,
  MAX_COLLECTION_MEMBERS,
  MAX_COLLECTION_NAME_LENGTH,
  MAX_COLLECTIONS_TOTAL,
  MAX_SERIES_LENGTH,
  MAX_TAG_DEPTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOK,
  MAX_TAGS_TOTAL,
  clampPermille,
  cloneBook,
  compareForShelf,
  dayKeyOf,
  isPlainObject,
  normalizeOptionalText,
  normalizeRects,
  normalizeSeriesIndex,
  normalizeTags,
  sanitizeSnapshot,
  shiftLocalDays
} from './libraryNormalize'

const SNAPSHOT_VERSION = 9
const PROGRESS_VERSION = 1
const SAVE_DEBOUNCE_MS = 150
const PROGRESS_DEBOUNCE_MS = 400
const PROGRESS_FILE = 'progress.json'
const COVERS_DIR_NAME = 'covers'

export interface LibrarySnapshot {
  version: number
  sources: SourceRecord[]
  books: BookItem[]
  overrides: Record<string, BookKind>
  /** 用户手改的标签 / 作者 / 系列：与 overrides 同理，扫描器不得覆盖 */
  meta: Record<string, BookMetaPatch>
  /** 多级标签树：parentId 串成层级，null 为顶级 */
  tags: TagNode[]
  /** 合集：手动挑的书或按规则自动收集的书 */
  collections: Collection[]
}

interface ProgressFile {
  version: number
  entries: Record<string, BookProgress>
}

function emptySnapshot(): LibrarySnapshot {
  return {
    version: SNAPSHOT_VERSION,
    sources: [],
    books: [],
    overrides: {},
    meta: {},
    tags: [],
    collections: [],
  }
}

/** 书 id：sourceId + relPath 的稳定哈希。同一路径重复扫描必须得到同一 id。 */
export function bookIdFor(sourceId: string, relPath: string): string {
  return createHash('sha1').update(`${sourceId}:${relPath}`, 'utf8').digest('hex').slice(0, 16)
}

export function sourceIdFor(kind: string, absolutePath: string): string {
  // Windows 大小写不敏感：统一小写，避免同一目录挂两次
  const seed = `${kind}:${absolutePath.replace(/\\/g, '/').toLowerCase()}`
  return createHash('sha1').update(seed, 'utf8').digest('hex').slice(0, 12)
}


export interface ReadingStatsResult {
  totalSeconds: number
  totalSessions: number
  todaySeconds: number
  streakDays: number
  days: Array<{ date: string; seconds: number; sessions: number }>
  finishedBooks: number
  readingBooks: number
}

export interface ReadingAchievement {
  id: ReadingAchievementId
  target: number
  progress: number
  unlocked: boolean
  unlockedAt: number | null
}

export class LibraryStore {
  private readonly filePath: string
  private readonly tempPath: string
  private readonly progressPath: string
  private readonly progressTempPath: string
  private readonly dataDirPath: string
  /**
   * 封面路径的基准目录。
   *
   * 封面是**缓存**，归 cacheRoot 管，不跟数据根走 —— 用户可能把几千张
   * 缩略图放到 SSD 上，而书库留在机械盘。快照里存的仍是相对路径
   * （`covers/xxx.jpg`），只是解析基准从数据根换成了缓存根。
   */
  private readonly coverBaseDir: string
  /** 生产唯一数据源 */
  private readonly db: AppSqlite
  /** 仅测试沙箱回写 JSON 兼容快照；生产目录恒为 false */
  private readonly mirrorDebugJson: boolean
  private state: LibrarySnapshot = emptySnapshot()
  private saveTimer: NodeJS.Timeout | null = null
  private progressTimer: NodeJS.Timeout | null = null
  /** 启动期是否发生过损坏恢复，UI 可据此提示用户 */
  readonly recoveredFromCorrupt: boolean = false
  private corruptBackupPath: string | null = null
  /**
   * 自动合集的成员是否可能已过期。
   *
   * 设计要点：**写操作只置标志，读边界才重算**。
   *  - 扫描一次 4214 本会调一次 `upsertBooks`，一次性入库 → 只置一次标志；
   *  - 改名/移动在 fileOps 里连续两次写 → 两次置标志，但中间没有读 → 只算一次；
   *  - 重算成本 1.438 ms（4214 本 × 10 合集），与目录统计同量级，不需要再加缓存层。
   *
   * 为什么不让写操作直接重算：`upsertBooks` 在扫描循环里被反复调用，
   * 每批都重算就等于 N 次全库遍历 —— 这是架构 §4.15 明确否掉的做法。
   */
  private autoCollectionsDirty = false

  /**
   * `listBooks()` 的排序缓存。
   *
   * 4,132 本书每次 IPC 都 `map(cloneBook).sort()` 会产生两次全库遍历 + 一次
   * O(n log n) 排序；这里缓存**排好序的对象引用**，写入口只把缓存置空。
   * 返回数组按只读使用（调用方不得原地改书对象），单本修改走 `getBook()` 克隆。
   */
  private sortedBooksCache: BookItem[] | null = null

  /**
   * 自上次落盘以来进度真正变化的书 id。
   *
   * 心跳 / 翻页只写这一本书的 progress 行；空集合表示「没有增量」，
   * 落盘时走一次全量核对（启动迁移 / flush 这种场景）。
   */
  private dirtyProgress = new Set<string>()

  /*
   * ── 书库实体脏集合（增量写）────────────────────────────────────────────
   *
   * 所有书级写操作只把 id 记进对应集合，不再让 150ms 防抖触发全库重写。
   * 防抖到期后 saveDirtyNow() 把这些集合解析成当前内存实体，交给
   * AppSqlite.writeDirtyLibrary() 在**一个事务**里只写脏行。
   *
   * - dirty*：仍存在、需要 UPSERT 的实体 id；
   * - deleted*：已从内存删除、需要 DELETE 的 id（flush 时若又被重新加回，
   *   会被当作 UPSERT，删除集合里的残留 id 会在解析时剔除）；
   * - rekeyedOldBookIds：改名 / 移动的旧书 id，只删 books 行，sidecar 已迁移；
   * - fullWriteRequested：删源 / 改源这类「整源消失」的场景，下一次落盘
   *   仍走 writeLibrary 全量对账（见 saveScheduled）。
   *
   * 启动迁移、JSON→SQLite 搬迁、退出 flush、备份前 flush 仍直接走 saveNow()
   * 全量写；全量写成功后清空这些集合。
   */
  private dirtyBookIds = new Set<string>()
  private deletedBookIds = new Set<string>()
  private rekeyedOldBookIds = new Set<string>()
  private dirtyMetaIds = new Set<string>()
  private deletedMetaIds = new Set<string>()
  private dirtyOverrideIds = new Set<string>()
  private deletedOverrideIds = new Set<string>()
  private dirtyTagIds = new Set<string>()
  private deletedTagIds = new Set<string>()
  private dirtyCollectionIds = new Set<string>()
  private deletedCollectionIds = new Set<string>()
  private dirtySourceIds = new Set<string>()
  private fullWriteRequested = false

  /** sourceId → 跨设备逻辑名（同步键的源段）。load 与源增删改时刷新。 */
  private sourceSyncKeys = new Map<string, string>()

  constructor(dataDir: string, coverBaseDir?: string) {
    this.dataDirPath = path.resolve(dataDir)
    this.coverBaseDir = path.resolve(coverBaseDir ?? this.dataDirPath)
    this.filePath = path.join(this.dataDirPath, 'library.json')
    this.tempPath = `${this.filePath}.tmp`
    this.progressPath = path.join(this.dataDirPath, PROGRESS_FILE)
    this.progressTempPath = `${this.progressPath}.tmp`
    this.db = new AppSqlite(this.dataDirPath, this.coverBaseDir)
    this.mirrorDebugJson = shouldMirrorDebugJson(this.dataDirPath)
    this.recoveredFromCorrupt = this.load()
  }

  /** 重建 sourceId → 同步键映射。 */
  private refreshSourceSyncKeys(): void {
    this.sourceSyncKeys.clear()
    for (const source of this.state.sources) {
      this.sourceSyncKeys.set(
        source.id,
        source.syncKey?.trim() || defaultSourceSyncKey(source.kind, source.label)
      )
    }
  }

  /**
   * 给内存里的书补齐 syncKey。
   *
   * 旧库没有这一列（读出来是 null），新扫描进内存的书也没有 —— 两条路径都在这里收口。
   * 只改内存字段，不单独触发写盘：下一次正常落盘会一起写进去。
   */
  private ensureBookSyncKeys(books: readonly BookItem[] = this.state.books): string[] {
    const filled: string[] = []
    for (const book of books) {
      if (book.syncKey !== undefined && book.syncKey.length > 0) continue
      const sourceKey = this.sourceSyncKeys.get(book.sourceId) ?? book.sourceId
      book.syncKey = bookSyncKey(sourceKey, book.relPath)
      filled.push(book.id)
    }
    return filled
  }

  private nextUserUpdatedAt(previous: number | undefined): number {
    // 同一毫秒内连续改两次也要单调递增，否则第二次改动会被同步判成「没变」
    const now = Date.now()
    return Math.max(now, (previous ?? 0) + 1)
  }

  /** 数据根目录（library.json 就在这里） */
  get dataDir(): string {
    return this.dataDirPath
  }

  /** 当前快照版本；读入旧版本后会立即升级为 v3 */
  get schemaVersion(): number {
    return this.state.version
  }

  /** 绝对路径 → 快照里存的形式：缓存根内用相对路径，其余原样保留。 */
  private toStored(absolute: string): string {
    const resolved = path.resolve(absolute)
    const relative = path.relative(this.coverBaseDir, resolved)
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return resolved
    return relative.split(path.sep).join('/')
  }

  /** 快照里的形式 → 绝对路径。手工配置的外部绝对路径原样返回。 */
  private toRuntime(stored: string): string {
    if (path.isAbsolute(stored)) return stored
    return path.resolve(this.coverBaseDir, ...stored.split('/'))
  }

  /**
   * v1 快照里的封面是旧数据根的绝对路径。如果同名的封面已经随数据迁移到了
   * 新目录的 covers/ 下，就改指新位置，避免用户删掉旧目录后封面集体消失。
   */
  private remapMigratedCover(absolute: string): string {
    if (absolute.startsWith(this.coverBaseDir + path.sep)) return absolute
    const candidate = path.join(this.coverBaseDir, COVERS_DIR_NAME, path.basename(absolute))
    try {
      return fs.statSync(candidate).isFile() ? candidate : absolute
    } catch {
      return absolute
    }
  }

  /** 读 progress.json。损坏时返回空表并留档，绝不因此拖垮启动。 */
  private readProgressFile(): Map<string, BookProgress> {
    const out = new Map<string, BookProgress>()
    if (!fs.existsSync(this.progressPath)) return out
    try {
      const parsed = JSON.parse(fs.readFileSync(this.progressPath, 'utf8')) as unknown
      if (!isPlainObject(parsed)) return out
      const entries = parsed['entries']
      if (!isPlainObject(entries)) return out
      for (const [id, value] of Object.entries(entries)) {
        if (!isPlainObject(value)) continue
        const permille = clampPermille(Number(value['permille']))
        const pageIndex = Number.isFinite(Number(value['pageIndex']))
          ? Math.max(0, Math.trunc(Number(value['pageIndex'])))
          : 0
        const charOffset = Number.isFinite(Number(value['charOffset']))
          ? Math.max(0, Math.trunc(Number(value['charOffset'])))
          : 0
        const updatedAt = Number.isFinite(Number(value['updatedAt']))
          ? Number(value['updatedAt'])
          : 0
        out.set(id, { permille, pageIndex, charOffset, updatedAt })
      }
      return out
    } catch (error) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      try {
        fs.copyFileSync(this.progressPath, path.join(this.dataDirPath, `progress.corrupt-${stamp}.json`))
      } catch {
        // 备份失败不影响启动
      }
      console.error('[library] 进度文件损坏，已忽略：', error)
      return out
    }
  }

  private load(): boolean {
    /*
     * 1) SQLite 已经是唯一生产数据源。
     * 2) 只有 DB 里还没有 library_initialized 标记时，才把旧 JSON 当迁移来源；
     *    导入成功后立刻删掉 JSON，避免用户以为还在写两份数据。
     */
    try {
      const database = this.db.readLibrary()
      const databaseUsable =
        database !== null &&
        // 防御：曾经出现过「迁移事务报错但初始化标记留下」导致空库覆盖旧 JSON。
        // 只要 DB 里一本书都没有、而旧快照还在，就宁可把 JSON 再导一次。
        (database.books.length > 0 || !fs.existsSync(this.filePath))
      if (databaseUsable) {
        const snapshot = sanitizeSnapshot({
          version: database.version,
          sources: database.sources,
          books: database.books,
          overrides: database.overrides,
          meta: database.meta,
          tags: database.tags,
          collections: database.collections,
        })
        if (snapshot === null) throw new Error('SQLite 书库结构不合法')
        const fromVersion = snapshot.version
        this.state = { ...snapshot, version: SNAPSHOT_VERSION }
        this.refreshSourceSyncKeys()
        this.ensureBookSyncKeys()
        if (fromVersion < SNAPSHOT_VERSION) {
          console.info(`[library] schema ${fromVersion} → ${SNAPSHOT_VERSION}（SQLite）`)
          this.saveNow()
          this.saveProgressNow()
        }
        if (this.state.collections.some((collection) => collection.rule !== null)) {
          this.markAutoCollectionsDirty()
        }
        if (!this.mirrorDebugJson) this.deleteLegacyJson()
        return false
      }
    } catch (error) {
      console.error('[library] 读取 SQLite 书库失败：', error)
      this.state = emptySnapshot()
      return true
    }

    if (!fs.existsSync(this.filePath)) return false
    try {
      const text = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(text) as unknown
      const snapshot = sanitizeSnapshot(parsed)
      if (snapshot === null) throw new Error('快照结构不是合法对象')

      const fromVersion = snapshot.version
      for (const book of snapshot.books) {
        if (typeof book.coverPath !== 'string' || book.coverPath.length === 0) {
          book.coverPath = null
          continue
        }
        const runtime = this.toRuntime(book.coverPath)
        book.coverPath = fromVersion < 2 ? this.remapMigratedCover(runtime) : runtime
      }

      const progress = this.readProgressFile()
      for (const book of snapshot.books) {
        const sidecar = progress.get(book.id)
        if (sidecar !== undefined) book.progress = sidecar
      }

      this.state = { ...snapshot, version: SNAPSHOT_VERSION }
      this.refreshSourceSyncKeys()
      this.ensureBookSyncKeys()
      // 一次性搬迁：写 DB 并读回校验，确认没有丢书才删除旧 JSON
      this.saveNow()
      this.saveProgressNow()
      const persisted = this.db.readLibrary()
      if (
        persisted === null ||
        persisted.sources.length !== this.state.sources.length ||
        persisted.books.length !== this.state.books.length
      ) {
        throw new Error('JSON → SQLite 迁移校验失败，旧 JSON 已保留')
      }
      console.info(
        `[library] 已迁移到 SQLite：${persisted.books.length} 本 / ${persisted.sources.length} 个源（schema ${fromVersion} → ${SNAPSHOT_VERSION}）`
      )
      if (!this.mirrorDebugJson) this.deleteLegacyJson()
      if (this.state.collections.some((collection) => collection.rule !== null)) {
        this.markAutoCollectionsDirty()
      }
      return false
    } catch (error) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const backup = path.join(path.dirname(this.filePath), `library.corrupt-${stamp}.json`)
      try {
        fs.copyFileSync(this.filePath, backup)
        this.corruptBackupPath = backup
      } catch {
        // 备份失败也要继续启动，但绝不覆盖原文件之外的任何数据
      }
      this.state = emptySnapshot()
      console.error('[library] 书库快照损坏/迁移失败，已备份并空库启动：', error)
      return true
    }
  }

  /** 生产环境迁移完成后清掉旧 JSON；测试沙箱保留兼容快照。 */
  private deleteLegacyJson(): void {
    for (const file of [this.filePath, this.progressPath, this.tempPath, this.progressTempPath]) {
      try {
        fs.rmSync(file, { force: true })
      } catch {
        // 被别的进程占用不算致命；下次启动再清
      }
    }
  }

  /** 损坏备份文件的路径，供 UI 提示「旧数据已保全」 */
  get corruptBackup(): string | null {
    return this.corruptBackupPath
  }

  /**
   * id → 数组下标缓存（懒建）。
   *
   * `lpcomic://` 每页、阅读心跳、单本元信息编辑都按 id 找书；书库几千本时
   * 每次都线性 findIndex 是 O(n)。成员/顺序一变就随排序缓存一起置空。
   *
   * 注意：进度高频写（saveProgress）只替换**同一下标**的书对象、不触发
   * invalidate，因此读取时必须用下标重新解引用 `state.books[index]`，
   * 不能缓存书对象引用，否则会读到旧进度。
   */
  private bookIndexById: Map<string, number> | null = null

  /**
   * 书库数据版本：每次 `scheduleSave` 同步递增。
   *
   * scheduleSave 是所有书库写路径（新增 / 删除 / 更新 / 扫描合并 / 同步合并 /
   * 源增删改 / 批量操作）的共同收口，因此这里 bump 即覆盖这些真实写路径；
   * 只读 IPC 的短 TTL 缓存用它做主动失效，TTL 只作兜底。
   */
  private booksRevision = 0

  /** 标注数据版本：标注增删改、同步标注合并后递增。 */
  private annotationsRevision = 0

  /** 阅读数据版本：会话写入、进度保存、目标修改、同步进度/会话合并后递增。 */
  private readingRevision = 0

  getBooksRevision(): number {
    return this.booksRevision
  }

  getAnnotationsRevision(): number {
    return this.annotationsRevision
  }

  getReadingRevision(): number {
    return this.readingRevision
  }

  private bumpAnnotationsRevision(): void {
    this.annotationsRevision += 1
  }

  private bumpReadingRevision(): void {
    this.readingRevision += 1
  }

  private invalidateBookOrder(): void {
    this.sortedBooksCache = null
    this.bookIndexById = null
    this.booksRevision += 1
  }

  /** 按 id 取下标；找不到返回 -1。调用方必须保证没有并发写（主进程单线程）。 */
  private bookIndexOf(bookId: string): number {
    if (this.bookIndexById === null) {
      const map = new Map<string, number>()
      this.state.books.forEach((book, index) => map.set(book.id, index))
      this.bookIndexById = map
    }
    return this.bookIndexById.get(bookId) ?? -1
  }

  private scheduleSave(): void {
    this.invalidateBookOrder()
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveScheduled()
    }, SAVE_DEBOUNCE_MS)
    this.saveTimer.unref?.()
  }

  /**
   * 防抖到期后的落盘选择：
   *  - 删源 / 改源（整源书目与关联被移除）→ 全量 writeLibrary 对账；
   *  - 其余常规编辑 → 只写脏行（flushDirty）。
   */
  private saveScheduled(): void {
    if (this.fullWriteRequested) {
      // 不在调用前清标志：saveNow 失败时保留 fullWriteRequested，
      // 下一次防抖 / 退出 flush 仍走全量对账重试。
      this.saveNow()
      return
    }
    this.flushDirty()
  }

  /**
   * 只把脏实体写进 SQLite（单事务）。公开给验证脚本与需要立即落盘增量的调用方；
   * 常规防抖保存走 scheduleSave → saveScheduled → 这里。
   *
   * 脏集合为空时直接返回、不执行任何 SQL（连 app_meta 时间戳都不刷），
   * 这样「没有改动就零写入」可被 totalChanges 断言。
   *
   * 写失败时保留全部脏集合（事务已回滚，库里仍是上一次已提交状态），
   * 下一次 scheduleSave / flush 会重试；不在这里清空，避免丢改动。
   */
  flushDirty(): void {
    // 删源 / 改源这类「整源消失」的场景必须全量对账；若有外部调用方直接调
    // flushDirty，也在这里兜底转全量，避免漏掉源行与整源书的删除差集。
    if (this.fullWriteRequested) {
      this.saveNow()
      return
    }
    // 落盘前先保证自动合集是新鲜的：写进文件的快照不能带过期成员。
    // refreshAutoCollections 对变化的合集会标脏（见 markCollectionDirty）。
    this.ensureAutoCollectionsFresh()
    this.state.version = SNAPSHOT_VERSION
    if (!this.hasDirtyEntities()) return

    const payload = this.buildDirtyPayload()
    try {
      this.db.writeDirtyLibrary(payload, SNAPSHOT_VERSION)
    } catch (error) {
      console.error('[library] 增量写入 SQLite 失败，保留脏集合待重试：', error)
      return
    }
    this.clearDirtySets()
    if (this.mirrorDebugJson) this.writeDebugJson()
  }

  private hasDirtyEntities(): boolean {
    return (
      this.dirtyBookIds.size > 0 ||
      this.deletedBookIds.size > 0 ||
      this.rekeyedOldBookIds.size > 0 ||
      this.dirtyMetaIds.size > 0 ||
      this.deletedMetaIds.size > 0 ||
      this.dirtyOverrideIds.size > 0 ||
      this.deletedOverrideIds.size > 0 ||
      this.dirtyTagIds.size > 0 ||
      this.deletedTagIds.size > 0 ||
      this.dirtyCollectionIds.size > 0 ||
      this.deletedCollectionIds.size > 0 ||
      this.dirtySourceIds.size > 0
    )
  }

  private clearDirtySets(): void {
    this.dirtyBookIds.clear()
    this.deletedBookIds.clear()
    this.rekeyedOldBookIds.clear()
    this.dirtyMetaIds.clear()
    this.deletedMetaIds.clear()
    this.dirtyOverrideIds.clear()
    this.deletedOverrideIds.clear()
    this.dirtyTagIds.clear()
    this.deletedTagIds.clear()
    this.dirtyCollectionIds.clear()
    this.deletedCollectionIds.clear()
    this.dirtySourceIds.clear()
  }

  /**
   * 把脏 id 解析成当前内存实体。删除集合里若有 id 已被重新加回（同一防抖窗口内
   * 先删后建），就不再作为删除，而是走 UPSERT；反之 UPSERT 集合里已不存在的
   * id 直接跳过（删除集合会负责清理）。
   */
  private buildDirtyPayload(): DirtyLibraryWrite {
    const books: BookItem[] = []
    for (const id of this.dirtyBookIds) {
      const index = this.bookIndexOf(id)
      const book = index === -1 ? undefined : this.state.books[index]
      if (book !== undefined) books.push(book)
    }

    const deletedBookIds: string[] = []
    for (const id of this.deletedBookIds) {
      if (this.bookIndexOf(id) === -1) deletedBookIds.push(id)
    }
    const rekeyedOldBookIds: string[] = []
    for (const id of this.rekeyedOldBookIds) {
      if (this.bookIndexOf(id) === -1) rekeyedOldBookIds.push(id)
    }

    const sources = this.state.sources.filter((source) => this.dirtySourceIds.has(source.id))

    const overrides: Record<string, BookKind> = {}
    for (const id of this.dirtyOverrideIds) {
      const kind = this.state.overrides[id]
      if (kind !== undefined) overrides[id] = kind
    }
    const deletedOverrideIds: string[] = []
    for (const id of this.deletedOverrideIds) {
      if (this.state.overrides[id] === undefined) deletedOverrideIds.push(id)
    }

    const meta: Record<string, BookMetaPatch> = {}
    for (const id of this.dirtyMetaIds) {
      const patch = this.state.meta[id]
      if (patch !== undefined) meta[id] = patch
    }
    const deletedMetaIds: string[] = []
    for (const id of this.deletedMetaIds) {
      if (!(id in this.state.meta)) deletedMetaIds.push(id)
    }

    const tags = this.state.tags.filter((tag) => this.dirtyTagIds.has(tag.id))
    const deletedTagIds: string[] = []
    for (const id of this.deletedTagIds) {
      if (!this.state.tags.some((tag) => tag.id === id)) deletedTagIds.push(id)
    }

    const collections = this.state.collections.filter((collection) =>
      this.dirtyCollectionIds.has(collection.id)
    )
    const deletedCollectionIds: string[] = []
    for (const id of this.deletedCollectionIds) {
      if (!this.state.collections.some((collection) => collection.id === id)) {
        deletedCollectionIds.push(id)
      }
    }

    return {
      sources,
      books,
      deletedBookIds,
      rekeyedOldBookIds,
      overrides,
      deletedOverrideIds,
      meta,
      deletedMetaIds,
      tags,
      deletedTagIds,
      collections,
      deletedCollectionIds,
    }
  }

  // ── 脏标记小工具：书级写操作只调这些，不直接碰 DB ──────────────────────

  private markBookUpserted(bookId: string): void {
    // 同一窗口内「删了又加回」：以 UPSERT 为准，撤销删除 / 改名旧行标记。
    this.deletedBookIds.delete(bookId)
    this.rekeyedOldBookIds.delete(bookId)
    this.dirtyBookIds.add(bookId)
  }

  private markBookDeleted(bookId: string): void {
    this.dirtyBookIds.delete(bookId)
    this.rekeyedOldBookIds.delete(bookId)
    this.deletedBookIds.add(bookId)
  }

  private markMetaUpserted(bookId: string): void {
    this.deletedMetaIds.delete(bookId)
    this.dirtyMetaIds.add(bookId)
  }

  private markMetaDeleted(bookId: string): void {
    this.dirtyMetaIds.delete(bookId)
    this.deletedMetaIds.add(bookId)
  }

  private markOverrideUpserted(bookId: string): void {
    this.deletedOverrideIds.delete(bookId)
    this.dirtyOverrideIds.add(bookId)
  }

  private markOverrideDeleted(bookId: string): void {
    this.dirtyOverrideIds.delete(bookId)
    this.deletedOverrideIds.add(bookId)
  }

  private markTagUpserted(tagId: string): void {
    this.deletedTagIds.delete(tagId)
    this.dirtyTagIds.add(tagId)
  }

  private markTagDeleted(tagId: string): void {
    this.dirtyTagIds.delete(tagId)
    this.deletedTagIds.add(tagId)
  }

  private markCollectionUpserted(collectionId: string): void {
    this.deletedCollectionIds.delete(collectionId)
    this.dirtyCollectionIds.add(collectionId)
  }

  private markCollectionDeleted(collectionId: string): void {
    this.dirtyCollectionIds.delete(collectionId)
    this.deletedCollectionIds.add(collectionId)
  }

  private markSourceUpserted(sourceId: string): void {
    this.dirtySourceIds.add(sourceId)
  }

  private markCollectionsDirty(collectionIds: Iterable<string>): void {
    for (const id of collectionIds) this.markCollectionUpserted(id)
  }

  private saveNow(): void {
    // 落盘前先保证自动合集是新鲜的：写进文件的快照不能带过期成员，
    // 否则下一次启动读到的就是「上次算过、之后又改过书库」的陈旧结果。
    this.ensureAutoCollectionsFresh()
    this.state.version = SNAPSHOT_VERSION
    try {
      // 书目、标签、合集、进度同一事务落盘
      this.db.writeLibrary(
        {
          sources: this.state.sources,
          books: this.state.books,
          overrides: this.state.overrides,
          meta: this.state.meta,
          tags: this.state.tags,
          collections: this.state.collections,
        },
        SNAPSHOT_VERSION
      )
    } catch (error) {
      console.error('[library] 写入 SQLite 书库失败：', error)
      return
    }
    // 全量写已覆盖所有实体（含删除差集），脏集合与「需要全量」标志可以清空。
    this.fullWriteRequested = false
    this.clearDirtySets()
    if (this.mirrorDebugJson) this.writeDebugJson()
  }

  /** 只写进度（临时 QA 沙箱还要同步一份 progress.json）。 */
  private saveProgressNow(): void {
    /*
     * 有增量就只写发生的那些行：翻一页不再重写全库几千行进度。
     * 增量为空（启动迁移 / flush / 删源）时写全量并核对删除，
     * 保证「书没了、进度行还在」的孤儿不会留下来。
     */
    const dirty = this.dirtyProgress
    this.dirtyProgress = new Set()
    const books =
      dirty.size === 0 ? this.state.books : this.state.books.filter((book) => dirty.has(book.id))
    try {
      this.db.writeProgress(books, dirty.size === 0)
    } catch (error) {
      console.error('[library] 写入 SQLite 进度失败：', error)
      return
    }
    if (this.mirrorDebugJson) this.writeDebugProgressJson()
  }

  /** 仅测试沙箱：保留旧 JSON 形态，供老 QA 断言读取。生产永不调用。 */
  private writeDebugJson(): void {
    const booksOut = this.state.books.map((book) => {
      const record = { ...book } as Record<string, unknown>
      delete record['progress']
      record['coverPath'] = book.coverPath === null ? null : this.toStored(book.coverPath)
      return record
    })
    const snapshot = {
      version: SNAPSHOT_VERSION,
      sources: this.state.sources,
      books: booksOut,
      overrides: this.state.overrides,
      meta: this.state.meta,
      tags: this.state.tags,
      collections: this.state.collections,
    }
    const payload = JSON.stringify(snapshot)
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(this.tempPath, payload, 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
    } catch (error) {
      console.error('[library] 写入调试 JSON 失败：', error)
    }
  }

  private writeDebugProgressJson(): void {
    const entries: Record<string, BookProgress> = {}
    for (const book of this.state.books) {
      if (book.progress === null) continue
      entries[book.id] = book.progress
    }
    const payload = JSON.stringify({ version: PROGRESS_VERSION, entries } satisfies ProgressFile)
    try {
      fs.mkdirSync(path.dirname(this.progressPath), { recursive: true })
      fs.writeFileSync(this.progressTempPath, payload, 'utf8')
      fs.renameSync(this.progressTempPath, this.progressPath)
    } catch (error) {
      console.error('[library] 写入调试进度失败：', error)
    }
  }

  private scheduleProgressSave(): void {
    this.invalidateBookOrder()
    if (this.progressTimer !== null) clearTimeout(this.progressTimer)
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null
      this.saveProgressNow()
    }, PROGRESS_DEBOUNCE_MS)
    this.progressTimer.unref?.()
  }

  /** 退出前强制落盘（before-quit 调用，必须同步完成） */
  flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.progressTimer !== null) {
      clearTimeout(this.progressTimer)
      this.progressTimer = null
    }
    this.saveNow()
    this.saveProgressNow()
  }

  /** 关闭 SQLite 连接（退出或测试清理临时目录前调用） */
  close(): void {
    this.flush()
    this.db.close()
  }

  // ── sources ───────────────────────────────────────────────────────────

  listSources(): SourceRecord[] {
    return this.state.sources.map((source) => ({ ...source }))
  }

  getSource(sourceId: string): SourceRecord | null {
    const found = this.state.sources.find((source) => source.id === sourceId)
    return found === undefined ? null : { ...found }
  }

  addSource(source: SourceRecord): SourceRecord {
    const existingIndex = this.state.sources.findIndex((item) => item.id === source.id)
    if (existingIndex >= 0) {
      const existing = this.state.sources[existingIndex]
      if (existing !== undefined) {
        const merged: SourceRecord = { ...existing, ...source, createdAt: existing.createdAt }
        this.state.sources[existingIndex] = merged
        this.refreshSourceSyncKeys()
        // 源 syncKey 变化可能给缺键的书补出 syncKey，这些书要一起增量写。
        this.markBooksSyncKeysFilled(this.ensureBookSyncKeys())
        this.markSourceUpserted(merged.id)
        this.scheduleSave()
        return { ...merged }
      }
    }
    const record: SourceRecord = {
      ...source,
      syncKey: source.syncKey?.trim() || defaultSourceSyncKey(source.kind, source.label)
    }
    this.state.sources.push(record)
    this.refreshSourceSyncKeys()
    this.markSourceUpserted(record.id)
    this.scheduleSave()
    return { ...record }
  }

  /** ensureBookSyncKeys 补出的书 id 标脏（只在源增改后可能发生）。 */
  private markBooksSyncKeysFilled(filledIds: readonly string[]): void {
    for (const id of filledIds) this.markBookUpserted(id)
  }

  removeSource(sourceId: string): BookItem[] {
    this.state.sources = this.state.sources.filter((source) => source.id !== sourceId)
    this.refreshSourceSyncKeys()
    const removed = this.state.books.filter((book) => book.sourceId === sourceId)
    const removedIds = new Set(removed.map((book) => book.id))
    this.state.books = this.state.books.filter((book) => book.sourceId !== sourceId)
    for (const id of removedIds) {
      delete this.state.overrides[id]
      delete this.state.meta[id]
    }
    // 合集里的成员引用必须一起清：源没了，书也没了，合集里留着 id
    // 就是指向幽灵的悬空引用（合集面板会显示一个打不开的空位）。
    this.pruneCollectionMembers(removedIds)
    this.pruneBookmarks(removedIds)
    this.markAutoCollectionsDirty()
    // 整源消失：源行删除 + 大量书 / 进度 / 关联清理，走全量对账最稳。
    this.fullWriteRequested = true
    this.scheduleSave()
    return removed
  }

  touchSource(sourceId: string, when: number, classifierVersion?: number): void {
    const index = this.state.sources.findIndex((source) => source.id === sourceId)
    const existing = this.state.sources[index]
    if (existing === undefined) return
    this.state.sources[index] = {
      ...existing,
      lastScanAt: when,
      ...(classifierVersion === undefined ? {} : { classifierVersion }),
    }
    this.markSourceUpserted(sourceId)
    this.scheduleSave()
  }

  /**
   * 修改挂载源地址（例如 /benzi → /benzi/60）。
   *
   * 源 id 保持不变，便于侧栏与凭据继续对上；但挂载根变了之后旧 relPath 全部失效，
   * 必须清掉这个源下的书目并重新扫描，否则书架上会留下「路径已经不存在」的幽灵。
   * 磁盘文件不受影响。
   */
  updateSource(sourceId: string, patch: { uri: string; label?: string; syncKey?: string }): BookItem[] {
    const index = this.state.sources.findIndex((source) => source.id === sourceId)
    const existing = this.state.sources[index]
    if (existing === undefined) return []
    const removed = this.state.books.filter((book) => book.sourceId === sourceId)
    const removedIds = new Set(removed.map((book) => book.id))
    this.state.sources[index] = {
      ...existing,
      uri: patch.uri,
      label: patch.label ?? existing.label,
      syncKey:
        patch.syncKey !== undefined
          ? patch.syncKey.trim() || undefined
          : existing.syncKey,
      lastScanAt: undefined,
      classifierVersion: undefined,
    }
    this.refreshSourceSyncKeys()
    this.state.books = this.state.books.filter((book) => book.sourceId !== sourceId)
    for (const id of removedIds) {
      delete this.state.overrides[id]
      delete this.state.meta[id]
    }
    this.pruneCollectionMembers(removedIds)
    this.markAutoCollectionsDirty()
    // 改挂载根会先移除该源全部书（等重扫回来），按删源同口径走全量对账。
    this.fullWriteRequested = true
    this.scheduleSave()
    this.scheduleProgressSave()
    return removed.map(cloneBook)
  }

  // ── books ─────────────────────────────────────────────────────────────

  /**
   * 全库书目（按书架顺序）。
   *
   * 返回的是缓存数组，**只读**；需要单本可变副本用 `getBook()`。
   * 这样 IPC / OPDS / 搜索等高频读路径不再每次全库 clone + sort。
   */
  listBooks(): BookItem[] {
    if (this.sortedBooksCache === null) {
      this.sortedBooksCache = [...this.state.books].sort(compareForShelf)
    }
    return this.sortedBooksCache
  }

  listBooksOfSource(sourceId: string): BookItem[] {
    return this.state.books.filter((book) => book.sourceId === sourceId).map(cloneBook)
  }

  /**
   * 按 id 取一批整本（扫描增量刷新用）。
   *
   * 扫描提交只带变化的 bookId，渲染层拿这批 id 回主进程取投影行。
   * 走懒建的 id→下标索引，O(命中数) 而不是遍历全库；输出仍按 state.books
   * 的书架顺序（旧实现就是遍历 state.books 收集），重复 id 只返回一次。
   */
  getBooks(bookIds: readonly string[]): BookItem[] {
    return this.resolveBooks(bookIds).map((book) => cloneBook(book))
  }

  /**
   * 按 id 取一批书的**只读引用**（不 clone），供 IPC 投影层只做一次展开。
   *
   * 与 getBooks 同顺序、同去重；调用方不得原地修改返回对象——投影必须先
   * 浅拷贝再删字段（见 ipc/library.ts 的 projectBookRow）。
   */
  getBookRefs(bookIds: readonly string[]): BookItem[] {
    return this.resolveBooks(bookIds)
  }

  /**
   * 按下标索引解析一批 id：O(k)，保持 state.books 顺序，重复 id 去重。
   * 进度写只换同槽位对象，这里每次都重新解引用，不会读到旧进度。
   */
  private resolveBooks(bookIds: readonly string[]): BookItem[] {
    if (bookIds.length === 0) return []
    const matched: Array<{ index: number; book: BookItem }> = []
    const seen = new Set<string>()
    for (const bookId of bookIds) {
      if (seen.has(bookId)) continue
      seen.add(bookId)
      const index = this.bookIndexOf(bookId)
      if (index === -1) continue
      const book = this.state.books[index]
      if (book !== undefined) matched.push({ index, book })
    }
    matched.sort((left, right) => left.index - right.index)
    return matched.map((entry) => entry.book)
  }

  getBook(bookId: string): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const found = index === -1 ? undefined : this.state.books[index]
    return found === undefined ? null : cloneBook(found)
  }

  /**
   * O(1) 书名查询：标注列表 / 导出等只读路径不再为取书名遍历全库。
   * 书已删除（或下标尚未重建）时返回 null，由调用方回退到「已移除」文案。
   */
  titleOf(bookId: string): string | null {
    const index = this.bookIndexOf(bookId)
    if (index === -1) return null
    return this.state.books[index]?.title ?? null
  }

  getOverride(bookId: string): BookKind | null {
    return this.state.overrides[bookId] ?? null
  }

  /** 用户手改过的标签/作者/系列；扫描器据此避免覆盖 */
  getMetaOverride(bookId: string): BookMetaPatch | null {
    return this.state.meta[bookId] ?? null
  }

  /**
   * 编辑书目信息（多标签 / 作者 / 系列 / 卷号）。
   * 写进 meta 覆盖表：下次扫描不会把用户填的东西冲掉。
   */
  updateMeta(bookId: string, patch: BookMetaPatch): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null

    const applied: BookMetaPatch = { ...this.state.meta[bookId] }
    const next: BookItem = { ...existing }

    if (patch.tags !== undefined) {
      const tags = normalizeTags(patch.tags)
      applied.tags = tags
      next.tags = tags
    }
    if (patch.tagIds !== undefined) {
      const tagIds = [...new Set(patch.tagIds)].slice(0, MAX_TAGS_PER_BOOK)
      applied.tagIds = tagIds
      next.tagIds = tagIds
    }
    if (patch.author !== undefined) {
      const author = normalizeOptionalText(patch.author, MAX_AUTHOR_LENGTH)
      applied.author = author
      next.author = author
    }
    if (patch.series !== undefined) {
      const series = normalizeOptionalText(patch.series, MAX_SERIES_LENGTH)
      applied.series = series
      next.series = series
    }
    if (patch.seriesIndex !== undefined) {
      const seriesIndex = normalizeSeriesIndex(patch.seriesIndex)
      applied.seriesIndex = seriesIndex
      next.seriesIndex = seriesIndex
    }
    /*
     * B9：评分 / 书评 / 阅读状态是「书自身的个人字段」，不是 book_meta 覆盖补丁。
     * 只写进 books 表的列，不进 `applied` —— 否则扫描器会把它们当成
     * 「用户改过的作者/标签」一起读，语义就串了。
     */
    if (patch.rating !== undefined) {
      next.rating = normalizeRating(patch.rating)
    }
    if (patch.review !== undefined) {
      next.review = normalizeReview(patch.review)
    }
    if (patch.readingStatus !== undefined) {
      next.readingStatus = normalizeReadingStatus(patch.readingStatus) ?? undefined
    }

    this.state.meta[bookId] = applied
    const saved: BookItem = {
      ...next,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = saved
    this.markBookUpserted(bookId)
    this.markMetaUpserted(bookId)
    // 标签 / 系列可能命中 tag、series 规则 → 自动合集需要重算
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return cloneBook(saved)
  }

  /** 批量写入扫描结果：保留 addedAt / progress / 用户改判。 */
  upsertBooks(incoming: BookItem[]): void {
    if (incoming.length === 0) return
    const indexById = new Map<string, number>()
    this.state.books.forEach((book, index) => indexById.set(book.id, index))

    for (const next of incoming) {
      const existingIndex = indexById.get(next.id)
      const existing = existingIndex === undefined ? undefined : this.state.books[existingIndex]
      const override = this.state.overrides[next.id]
      const meta = this.state.meta[next.id]
      // meta 覆盖优先于扫描结果：用户写下的作者/系列/标签不能被重扫冲掉
      const merged: BookItem = {
        ...next,
        addedAt: existing?.addedAt ?? next.addedAt,
        progress: next.progress ?? existing?.progress ?? null,
        overridden: override !== undefined ? true : next.overridden,
        kind: override ?? next.kind,
        needsConfirm: override !== undefined ? false : next.needsConfirm,
        tags: meta?.tags !== undefined ? meta.tags : next.tags,
        tagIds: meta?.tagIds !== undefined ? meta.tagIds : next.tagIds,
        author: meta !== undefined && 'author' in meta ? (meta.author ?? null) : next.author,
        series: meta !== undefined && 'series' in meta ? (meta.series ?? null) : next.series,
        seriesIndex:
          meta !== undefined && 'seriesIndex' in meta
            ? (meta.seriesIndex ?? null)
            : next.seriesIndex,
        // REQ-18：封面宽高比**扫描器不知道**（它不解图片），必须保住旧值。
        // 不写这一行的话，重扫一次就会把已经算好的比例抹成 null，
        // 「按第一页大小」的模式会无声地退回 2:3。
        coverAspect:
          typeof next.coverAspect === 'number' && Number.isFinite(next.coverAspect)
            ? next.coverAspect
            : (existing?.coverAspect ?? null),
        // 用户数据（扫描器不知道它们）：收藏与自定义封面标记必须保住，
        // 否则重扫一次「收藏」就全灭了。
        favorite: existing?.favorite ?? next.favorite ?? false,
        coverCustom: existing?.coverCustom ?? next.coverCustom ?? null,
        // B9：归档 / 评分 / 书评 / 阅读状态 / 手动顺序都是用户数据，
        // 扫描器不认识它们 —— 必须沿用旧值，否则重扫一次就全清。
        archived: existing?.archived ?? next.archived ?? false,
        rating: existing?.rating ?? next.rating ?? null,
        review: existing?.review ?? next.review ?? null,
        readingStatus: existing?.readingStatus ?? next.readingStatus,
        manualOrder: existing?.manualOrder ?? next.manualOrder ?? null,
        // 用户编辑时间由用户操作写入，扫描只沿用旧值（新书为 0）
        userUpdatedAt: existing?.userUpdatedAt ?? next.userUpdatedAt ?? 0,
      }
      if (existingIndex === undefined) {
        indexById.set(merged.id, this.state.books.length)
        this.state.books.push(merged)
      } else {
        this.state.books[existingIndex] = merged
      }
      // 扫描新增 / 更新的书只写这一行；扫描分批 commit 时不再全库重写。
      this.markBookUpserted(merged.id)
    }
    this.markBooksSyncKeysFilled(this.ensureBookSyncKeys())
    // 一次扫描可能调本方法多次，但标志是幂等的 —— 无论调几次，
    // 到下一个读边界只重算一次。
    this.markAutoCollectionsDirty()
    this.scheduleSave()
  }

  /** 人工改判：写入覆盖表，此后自动判定不再覆盖该书的 kind。 */
  setKind(bookId: string, kind: BookKind): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    this.state.overrides[bookId] = kind
    const updated: BookItem = {
      ...existing,
      kind,
      overridden: true,
      needsConfirm: false,
      // 首次改判时把当时的自动结果记下来，供「恢复自动判定」还原
      autoKind: existing.overridden ? existing.autoKind : existing.kind,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.markOverrideUpserted(bookId)
    // kind 变更直接改变 kind 规则的命中集合
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return cloneBook(updated)
  }

  /**
   * 批量改判：一次遍历 + 一次落盘。
   *
   * 逐本 setKind 会在 5000 本时触发 5000 次 scheduleSave（每次都重置定时器并
   * 置空排序缓存），批量对话框会明显卡顿。
   */
  setKinds(bookIds: readonly string[], kind: BookKind): BookItem[] {
    const updated: BookItem[] = []
    for (const bookId of bookIds) {
      const index = this.bookIndexOf(bookId)
      const existing = this.state.books[index]
      if (existing === undefined) continue
      this.state.overrides[bookId] = kind
      const next: BookItem = {
        ...existing,
        kind,
        overridden: true,
        needsConfirm: false,
        autoKind: existing.overridden ? existing.autoKind : existing.kind,
        userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
      }
      this.state.books[index] = next
      this.markBookUpserted(bookId)
      this.markOverrideUpserted(bookId)
      updated.push(cloneBook(next))
    }
    if (updated.length === 0) return updated
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return updated
  }

  /** 撤销改判，回到自动判定结果（autoKind 缺失时维持现状，等下次扫描补齐）。 */
  clearKind(bookId: string): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    if (!(bookId in this.state.overrides)) return cloneBook(existing)
    delete this.state.overrides[bookId]
    const restored = existing.autoKind ?? existing.kind
    const updated: BookItem = {
      ...existing,
      kind: restored,
      overridden: false,
      // 与扫描器一致：置信度低于 0.7 才重新打「待确认」角标
      needsConfirm: existing.confidence < 0.7,
      autoKind: restored,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.markOverrideDeleted(bookId)
    // 撤销改判同样会改变 kind 规则的命中集合
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return cloneBook(updated)
  }

  /** 小说打开后拿到真实章节数，回写 pageCount（用于书架进度显示）。 */
  updatePageCount(bookId: string, pageCount: number): void {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return
    if (existing.pageCount === pageCount) return
    this.state.books[index] = { ...existing, pageCount }
    this.markBookUpserted(bookId)
    this.scheduleSave()
  }

  /** 封面落盘后回填路径；null 表示清除（封面文件被删）。 */  updateBookCover(bookId: string, absolutePath: string | null): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    const coverPath = absolutePath === null ? null : path.resolve(absolutePath)
    if (existing.coverPath === coverPath) return cloneBook(existing)
    const updated: BookItem = { ...existing, coverPath }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.scheduleSave()
    return cloneBook(updated)
  }

  /**
   * 回填封面宽高比（REQ-18）。
   *
   * 「按第一页大小」模式要用它决定卡片高度，所以它必须**落盘** ——
   * 只留在内存里的话，每次启动都要把 4000 本的封面重新读一遍算尺寸。
   *
   * 值不变时**直接返回、不触发落盘**：这个方法挂在「卡片进入视口」的路径上
   * （每张卡一次），无脑写盘会把 4 MiB 的 library.json 写穿。
   *
   * @param bookId 书 id
   * @param aspect 宽高比（宽 / 高）；null = 已知但拿不到
   */
  updateBookCoverAspect(bookId: string, aspect: number | null): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    const value = typeof aspect === 'number' && Number.isFinite(aspect) && aspect > 0 ? aspect : null
    if ((existing.coverAspect ?? null) === value) return cloneBook(existing)
    const updated: BookItem = { ...existing, coverAspect: value }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.scheduleSave()
    return cloneBook(updated)
  }

  stats(): { bookCount: number; sourceCount: number } {
    return { bookCount: this.state.books.length, sourceCount: this.state.sources.length }
  }

  // ── 标注（v8）────────────────────────────────────────────────────────

  listAnnotations(bookId: string): Annotation[] {
    return this.db.readAnnotations(bookId)
  }

  listAllAnnotations(): Annotation[] {
    return this.db.listAllAnnotations()
  }

  /** 创建标注。id / 时间戳 / deviceId 在这里补齐，渲染层只传锚点与内容。 */
  createAnnotation(draft: AnnotationDraft): Annotation {
    const book = this.getBook(draft.bookId)
    if (book === null) throw new Error('书库中找不到这本书，标注无法保存')
    if (draft.kind === 'page-note') {
      if (draft.pageIndex === undefined || draft.pageIndex === null || draft.pageIndex < 0) {
        throw new Error('页批注必须带页码')
      }
    } else if (
      draft.startOffset === undefined ||
      draft.startOffset === null ||
      draft.endOffset === undefined ||
      draft.endOffset === null ||
      draft.endOffset <= draft.startOffset
    ) {
      throw new Error('文本标注的范围无效')
    }
    const now = Date.now()
    const source = this.getSource(book.sourceId)
    const syncKey =
      book.syncKey ??
      bookSyncKey(
        source?.syncKey ?? defaultSourceSyncKey(source?.kind ?? 'local', source?.label ?? ''),
        book.relPath
      )
    const annotation: Annotation = {
      id: `ann-${randomUUID()}`,
      bookId: book.id,
      bookSyncKey: syncKey,
      kind: draft.kind,
      color: draft.color,
      pageIndex: draft.pageIndex ?? null,
      chapterId: draft.chapterId ?? null,
      chapterIndex: draft.chapterIndex ?? null,
      chapterTitle: (draft.chapterTitle ?? '').slice(0, 240),
      startOffset: draft.startOffset ?? null,
      endOffset: draft.endOffset ?? null,
      quote: (draft.quote ?? '').slice(0, 4000),
      note: (draft.note ?? '').slice(0, 20000),
      rects: normalizeRects(draft.rects ?? []),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: this.getDeviceId()
    }
    this.db.insertAnnotation(annotation)
    this.bumpAnnotationsRevision()
    return annotation
  }

  updateAnnotation(id: string, patch: AnnotationPatch): Annotation {
    const existing = this.db.readAnnotation(id)
    if (existing === null || existing.deletedAt !== null) throw new Error('这条标注不存在或已被删除')
    const next: Annotation = {
      ...existing,
      color: patch.color ?? existing.color,
      kind: patch.kind ?? existing.kind,
      note: patch.note === undefined ? existing.note : patch.note.slice(0, 20000),
      updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
      deviceId: this.getDeviceId()
    }
    this.db.insertAnnotation(next)
    this.bumpAnnotationsRevision()
    return next
  }

  deleteAnnotation(id: string): void {
    const existing = this.db.readAnnotation(id)
    if (existing === null || existing.deletedAt !== null) return
    const deletedAt = Math.max(Date.now(), existing.updatedAt + 1)
    this.db.insertAnnotation({
      ...existing,
      deletedAt,
      updatedAt: deletedAt,
      deviceId: this.getDeviceId()
    })
    this.db.addTombstone('annotation', id, deletedAt, this.getDeviceId())
    this.bumpAnnotationsRevision()
  }

  /** 同步导出：只导未删除的标注；删除靠 tombstones 表达。 */
  exportAnnotations(): SyncAnnotation[] {
    return this.db
      .listAllAnnotations()
      .filter((item) => item.deletedAt === null)
      .map((item) => ({
        id: item.id,
        key: item.bookSyncKey,
        kind: item.kind,
        color: item.color,
        pageIndex: item.pageIndex,
        chapterId: item.chapterId,
        chapterIndex: item.chapterIndex,
        chapterTitle: item.chapterTitle,
        startOffset: item.startOffset,
        endOffset: item.endOffset,
        quote: item.quote,
        note: item.note,
        rects: item.rects,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        deviceId: item.deviceId
      }))
  }

  // ── 跨设备同步（v7，v8 增加标注）─────────────────────────────────────

  /** 本机稳定设备 id：首次生成后写进 sync_state，随数据库一起搬运也不变。 */
  getDeviceId(): string {
    const existing = this.db.readSyncState()['device_id']
    if (existing !== undefined && existing.length > 0) return existing
    const created = `dev-${randomUUID()}`
    this.db.writeSyncState('device_id', created)
    return created
  }

  readSyncState(): Record<string, string> {
    return this.db.readSyncState()
  }

  writeSyncState(key: string, value: string): void {
    this.db.writeSyncState(key, value)
  }

  /**
   * 同步面板用的行数快照（COUNT(*)，不导出内容）。
   *
   * 心跳每分钟都会问一次「有多少条」，导出五个集合再取 length 等于
   * 每分钟把整库克隆五遍。
   */
  countSyncRows(): {
    books: number
    progress: number
    bookmarks: number
    annotations: number
    sessions: number
  } {
    return this.db.countSyncRows()
  }

  listSyncTombstones(): SyncTombstone[] {
    return this.db.listTombstones().map((item) => ({
      entity: item.entity as SyncTombstone['entity'],
      key: item.key,
      deletedAt: item.deletedAt,
      deviceId: item.deviceId
    }))
  }

  /** 书键 → 本机书 id；同步应用时用它把远端记录落回本地。 */
  private bookIdBySyncKey(): Map<string, string> {
    const out = new Map<string, string>()
    for (const book of this.state.books) {
      if (book.syncKey !== undefined) out.set(book.syncKey, book.id)
    }
    return out
  }

  /**
   * 导出「用户产生的状态」。
   *
   * 只导出 userUpdatedAt > 0 的书：扫描出来的默认值不是用户数据，
   * 把 7000 本默认状态全塞进同步包既浪费流量，也会让「谁更新」失去意义。
   */
  exportBookStates(deviceId: string): SyncBookState[] {
    const out: SyncBookState[] = []
    for (const book of this.state.books) {
      if (book.syncKey === undefined) continue
      const updatedAt = book.userUpdatedAt ?? 0
      if (updatedAt <= 0) continue
      const meta = this.state.meta[book.id]
      const override = this.state.overrides[book.id]
      out.push({
        key: book.syncKey,
        title: book.title,
        author: book.author,
        series: book.series,
        status: book.status ?? null,
        tags: [...book.tags],
        tagIds: [...book.tagIds],
        favorite: book.favorite === true,
        kind: override ?? null,
        meta: meta === undefined ? null : { ...meta },
        archived: book.archived === true,
        rating: book.rating ?? null,
        review: book.review ?? null,
        readingStatus: book.readingStatus,
        manualOrder: book.manualOrder ?? null,
        updatedAt,
        deviceId
      })
    }
    return out
  }

  exportProgress(deviceId: string): Array<{
    key: string
    permille: number
    pageIndex: number
    charOffset: number
    updatedAt: number
    deviceId: string
  }> {
    const out: Array<{
      key: string
      permille: number
      pageIndex: number
      charOffset: number
      updatedAt: number
      deviceId: string
    }> = []
    for (const book of this.state.books) {
      if (book.syncKey === undefined || book.progress === null) continue
      out.push({
        key: book.syncKey,
        permille: book.progress.permille,
        pageIndex: book.progress.pageIndex,
        charOffset: book.progress.charOffset,
        updatedAt: book.progress.updatedAt,
        deviceId
      })
    }
    return out
  }

  exportBookmarks(): Array<{ key: string; pageIndex: number; title: string; createdAt: number }> {
    const out: Array<{ key: string; pageIndex: number; title: string; createdAt: number }> = []
    const byId = new Map(this.state.books.map((book) => [book.id, book]))
    for (const mark of this.db.listAllBookmarks()) {
      const book = byId.get(mark.bookId)
      if (book?.syncKey === undefined) continue
      out.push({
        key: book.syncKey,
        pageIndex: mark.pageIndex,
        title: mark.title,
        createdAt: mark.createdAt
      })
    }
    return out
  }

  listReadingSessions(since: number): ReturnType<AppSqlite['listReadingSessions']> {
    return this.db.listReadingSessions(since)
  }

  /** 续读页按书聚合：累计秒数 + 最后会话时间，一次查询拿全库。 */
  readingBookTotals(): Array<{ bookId: string; seconds: number; lastAt: number }> {
    return this.db.readingBookTotals()
  }

  /** P1 统计「记录」视图：最近会话带上书名与类型，缺失的书不回滚会话。 */
  readingSessions(limit = 300): Array<{
    id: string
    bookId: string | null
    bookTitle: string | null
    bookKind: BookKind | null
    startedAt: number
    endedAt: number
    seconds: number
    pagesRead: number
  }> {
    const byId = new Map(this.state.books.map((book) => [book.id, book]))
    return this.db.listReadingSessions(Date.now() - 400 * 24 * 60 * 60 * 1000, Math.max(1, Math.min(2000, limit))).map((row) => {
      const book = row.bookId === null ? undefined : byId.get(row.bookId)
      return {
        id: row.id,
        bookId: row.bookId,
        bookTitle: book?.title ?? null,
        bookKind: book?.kind ?? null,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        seconds: row.seconds,
        pagesRead: row.pagesRead
      }
    })
  }

  /**
   * 应用合并后的远端状态。
   *
   * 只做「比本地新才写」：合并函数已经判过胜负，这里再判一次是为了防止
   * 本机在合并与落库之间又翻了一页（进度时间更大）被远端旧值盖回去。
   */
  applySyncPayload(payload: SyncPayload): {
    booksChanged: number
    progressChanged: number
    bookmarksChanged: number
    annotationsChanged: number
    sessionsAdded: number
  } {
    const byKey = this.bookIdBySyncKey()
    // 一次建 id → 下标，别在每条远端记录里 findIndex（那是 O(书库×载荷条数)）
    const indexById = new Map(this.state.books.map((book, index) => [book.id, index]))
    let booksChanged = 0
    let progressChanged = 0
    let bookmarksChanged = 0
    let annotationsChanged = 0

    for (const entry of payload.books) {
      const bookId = byKey.get(entry.key)
      if (bookId === undefined) continue
      const index = indexById.get(bookId)
      const existing = index === undefined ? undefined : this.state.books[index]
      if (index === undefined || existing === undefined) continue
      if (entry.updatedAt <= (existing.userUpdatedAt ?? 0)) continue

      const next: BookItem = {
        ...existing,
        userUpdatedAt: entry.updatedAt
      }
      if (entry.title !== undefined) next.title = entry.title
      if (entry.author !== undefined) next.author = entry.author
      if (entry.series !== undefined) next.series = entry.series
      if (entry.status !== undefined) next.status = entry.status
      if (entry.tags !== undefined) next.tags = [...entry.tags]
      if (entry.tagIds !== undefined) next.tagIds = [...entry.tagIds]
      if (entry.favorite !== undefined) next.favorite = entry.favorite
      if (entry.archived !== undefined) next.archived = entry.archived
      if (entry.rating !== undefined) next.rating = normalizeRating(entry.rating)
      if (entry.review !== undefined) next.review = normalizeReview(entry.review)
      if (entry.readingStatus !== undefined) {
        next.readingStatus = normalizeReadingStatus(entry.readingStatus) ?? undefined
      }
      if (entry.manualOrder !== undefined) next.manualOrder = entry.manualOrder

      if (entry.kind !== undefined) {
        if (entry.kind === null) {
          delete this.state.overrides[bookId]
          this.markOverrideDeleted(bookId)
          const restored = existing.autoKind ?? existing.kind
          next.kind = restored
          next.overridden = false
          next.needsConfirm = existing.confidence < 0.7
          next.autoKind = restored
        } else {
          this.state.overrides[bookId] = entry.kind
          this.markOverrideUpserted(bookId)
          if (existing.overridden !== true) next.autoKind = existing.kind
          next.kind = entry.kind
          next.overridden = true
          next.needsConfirm = false
        }
      }

      if (entry.meta !== undefined) {
        if (entry.meta === null) {
          delete this.state.meta[bookId]
          this.markMetaDeleted(bookId)
        } else {
          this.state.meta[bookId] = { ...entry.meta }
          this.markMetaUpserted(bookId)
        }
      }

      this.state.books[index] = next
      this.markBookUpserted(bookId)
      booksChanged += 1
    }

    for (const entry of payload.progress) {
      const bookId = byKey.get(entry.key)
      if (bookId === undefined) continue
      const index = indexById.get(bookId)
      const existing = index === undefined ? undefined : this.state.books[index]
      if (index === undefined || existing === undefined) continue
      if (existing.progress !== null && existing.progress.updatedAt >= entry.updatedAt) continue
      this.state.books[index] = {
        ...existing,
        progress: {
          permille: entry.permille,
          pageIndex: entry.pageIndex,
          charOffset: entry.charOffset,
          updatedAt: entry.updatedAt
        }
      }
      this.dirtyProgress.add(bookId)
      progressChanged += 1
    }

    // 先把墓碑落掉：远端删掉的页书签，本机也必须删，否则下一轮又会被当成「本地新增」
    const dirtyBooks = new Set<string>()
    for (const tomb of payload.tombstones) {
      const separator = tomb.key.lastIndexOf('#')
      if (separator <= 0) continue
      const bookKey = tomb.key.slice(0, separator)
      const pageIndex = Number(tomb.key.slice(separator + 1))
      if (!Number.isInteger(pageIndex) || pageIndex < 0) continue
      const bookId = byKey.get(bookKey)
      if (bookId === undefined) continue
      const current = normalizeBookmarks(this.db.readBookmarks(bookId))
      const filtered = current.filter((mark) => mark.pageIndex !== pageIndex)
      if (filtered.length !== current.length) {
        this.db.writeBookmarks(bookId, filtered)
        dirtyBooks.add(bookId)
        bookmarksChanged += 1
      }
    }

    const bookmarksByBook = new Map<string, Array<{ pageIndex: number; title: string; createdAt: number }>>()
    for (const entry of payload.bookmarks) {
      const bookId = byKey.get(entry.key)
      if (bookId === undefined) continue
      const list = bookmarksByBook.get(bookId) ?? []
      list.push({ pageIndex: entry.pageIndex, title: entry.title, createdAt: entry.createdAt })
      bookmarksByBook.set(bookId, list)
    }
    for (const [bookId, incoming] of bookmarksByBook) {
      const current = normalizeBookmarks(this.db.readBookmarks(bookId))
      const merged = new Map(current.map((mark) => [mark.pageIndex, mark]))
      let changed = false
      for (const mark of incoming) {
        const existing = merged.get(mark.pageIndex)
        if (existing === undefined || existing.createdAt < mark.createdAt) {
          merged.set(mark.pageIndex, { ...mark })
          changed = true
        }
      }
      if (!changed) continue
      this.db.writeBookmarks(
        bookId,
        [...merged.values()].sort((left, right) => left.pageIndex - right.pageIndex)
      )
      bookmarksChanged += 1
    }

    // 标注墓碑按 annotation id 定位；远端删掉的，本机也不能再留着。
    for (const tomb of payload.tombstones) {
      if (tomb.entity !== 'annotation') continue
      const existing = this.db.readAnnotation(tomb.key)
      if (existing === null) continue
      if (existing.updatedAt <= tomb.deletedAt) {
        this.db.purgeAnnotation(tomb.key)
        annotationsChanged += 1
      }
    }
    const incomingAnnotations: Annotation[] = []
    for (const entry of payload.annotations) {
      const bookId = byKey.get(entry.key)
      if (bookId === undefined) continue
      incomingAnnotations.push({
        id: entry.id,
        bookId,
        bookSyncKey: entry.key,
        kind: entry.kind,
        color: entry.color,
        pageIndex: entry.pageIndex,
        chapterId: entry.chapterId,
        chapterIndex: entry.chapterIndex,
        chapterTitle: entry.chapterTitle,
        startOffset: entry.startOffset,
        endOffset: entry.endOffset,
        quote: entry.quote,
        note: entry.note,
        rects: entry.rects,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        deletedAt: null,
        deviceId: entry.deviceId
      })
    }
    annotationsChanged += this.db.applyAnnotationRows(incomingAnnotations)

    const sessionsAdded = this.db.insertReadingSessions(
      payload.sessions.map((session) => ({
        id: session.id,
        bookSyncKey: session.key,
        bookId: byKey.get(session.key) ?? null,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        seconds: session.seconds,
        pagesRead: session.pagesRead,
        deviceId: session.deviceId
      }))
    )

    if (booksChanged > 0) {
      this.markAutoCollectionsDirty()
      this.scheduleSave()
    }
    if (progressChanged > 0) this.scheduleProgressSave()
    if (bookmarksChanged > 0) {
      // 书签直接写库，不经过书库快照；这里只留日志便于排查
      console.info(`[sync] 书签变更 ${bookmarksChanged} 处`)
    }
    if (annotationsChanged > 0) {
      console.info(`[sync] 标注变更 ${annotationsChanged} 条`)
      this.bumpAnnotationsRevision()
    }
    if (progressChanged > 0 || sessionsAdded > 0) this.bumpReadingRevision()
    return { booksChanged, progressChanged, bookmarksChanged, annotationsChanged, sessionsAdded }
  }

  // ── 阅读统计（v7）───────────────────────────────────────────────────────

  /** 记录一次阅读会话；不足 1 秒的忽略。 */
  recordReadingSession(input: {
    bookId: string
    startedAt: number
    endedAt: number
    seconds: number
    pagesRead?: number
    deviceId: string
  }): boolean {
    const book = this.state.books.find((item) => item.id === input.bookId)
    if (book?.syncKey === undefined) return false
    const seconds = Math.round(input.seconds)
    if (!Number.isFinite(seconds) || seconds < 1) return false
    const startedAt = Number.isFinite(input.startedAt) ? Math.trunc(input.startedAt) : Date.now()
    const endedAt = Number.isFinite(input.endedAt) ? Math.trunc(input.endedAt) : startedAt + seconds * 1000
    const added = this.db.insertReadingSessions([
      {
        id: `${input.deviceId}:${startedAt}:${randomUUID().slice(0, 8)}`,
        bookSyncKey: book.syncKey,
        bookId: book.id,
        startedAt,
        endedAt,
        seconds: Math.min(seconds, 6 * 3600),
        pagesRead: Math.max(0, Math.min(100000, Math.round(input.pagesRead ?? 0))),
        deviceId: input.deviceId
      }
    ])
    if (added > 0) this.bumpReadingRevision()
    return added > 0
  }

  /**
   * 阅读统计：总时长、今日、连续天数、最近 365 天分日聚合。
   *
   * 日期按**本机时区**切（用户看到的热力图必须和自己的生活对得上）。
   */
  readingStats(now = Date.now()): ReadingStatsResult {
    const since = now - 365 * 24 * 3600 * 1000
    const totals = this.db.readingTotals()
    const daily = this.db.readingDailyTotals(since)
    const byDay = new Map<string, { seconds: number; sessions: number }>()
    for (const row of daily) {
      byDay.set(row.date, { seconds: row.seconds, sessions: row.sessions })
    }
    const days: Array<{ date: string; seconds: number; sessions: number }> = []
    // 按日历天回退，不用「减 86400000」：跨夏令时的地区减固定毫秒会跳天/重天
    for (let offset = 364; offset >= 0; offset -= 1) {
      const date = dayKeyOf(shiftLocalDays(now, -offset))
      const bucket = byDay.get(date) ?? { seconds: 0, sessions: 0 }
      days.push({ date, seconds: bucket.seconds, sessions: bucket.sessions })
    }
    const today = dayKeyOf(now)
    const todaySeconds = byDay.get(today)?.seconds ?? 0

    let streakDays = 0
    let cursor = now
    if (todaySeconds === 0) cursor = shiftLocalDays(now, -1) // 今天还没读，从昨天开始算连续
    for (;;) {
      const key = dayKeyOf(cursor)
      if ((byDay.get(key)?.seconds ?? 0) <= 0) break
      streakDays += 1
      cursor = shiftLocalDays(cursor, -1)
      if (streakDays > 3660) break
    }

    let finishedBooks = 0
    let readingBooks = 0
    for (const book of this.state.books) {
      const permille = book.progress?.permille ?? 0
      if (permille >= 995) finishedBooks += 1
      else if (permille > 0) readingBooks += 1
    }

    return {
      totalSeconds: totals.seconds,
      totalSessions: totals.sessions,
      todaySeconds,
      streakDays,
      days,
      finishedBooks,
      readingBooks
    }
  }

  /** 今日已读秒数（心跳用；不要为此跑 365 天聚合 + 全库遍历）。 */
  todayReadingSeconds(now = Date.now()): number {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    return this.db.readingSecondsSince(start.getTime())
  }

  /** 每日阅读目标（分钟）；未设置时返回默认 30 分钟，不落库。 */
  readingGoal(): { dailyMinutes: number; updatedAt: number | null } {
    const row = this.db.readReadingGoal()
    if (row === null) return { dailyMinutes: 30, updatedAt: null }
    return { dailyMinutes: sanitizeDailyGoalMinutes(row.dailyMinutes), updatedAt: row.updatedAt }
  }

  setReadingGoal(dailyMinutes: number): { dailyMinutes: number; updatedAt: number } {
    const minutes = sanitizeDailyGoalMinutes(dailyMinutes)
    const at = Date.now()
    this.db.writeReadingGoal(minutes, at)
    this.bumpReadingRevision()
    return { dailyMinutes: minutes, updatedAt: at }
  }

  /**
   * 成就列表：进度按当前数据实时算，解锁时间取首次达成时间。
   *
   * 返回的 `unlocked` 是「曾经达成或现在达成」，与 core 的纯函数语义区分开：
   * core 只回答“当前数据是否达标”，持久化层负责不让成就回退。
   */
  readingAchievements(
    now: number = Date.now(),
    /**
     * 可选的已算好统计：统计页并发 stats / achievements 时由 IPC 层算一次传入，
     * 避免 achievements 内部再跑一遍 365 天聚合 + 全库遍历。
     * 不传时保持原行为（内部自行计算）。
     */
    precomputedStats?: ReadingStatsResult
  ): ReadingAchievement[] {
    const stats = precomputedStats ?? this.readingStats(now)
    const evaluated = evaluateAchievements({
      finishedBooks: stats.finishedBooks,
      streakDays: stats.streakDays,
      totalSeconds: stats.totalSeconds,
      annotationCount: this.db.countAnnotations()
    })
    const persisted = new Map(this.db.readAchievements().map((row) => [row.id, row]))
    return evaluated.map((item) => {
      const saved = persisted.get(item.id)
      if (item.unlocked && saved === undefined) {
        this.db.unlockAchievement(item.id, item.progress, now)
        return {
          id: item.id,
          target: item.target,
          progress: item.progress,
          unlocked: true,
          unlockedAt: now
        }
      }
      const progress = Math.max(item.progress, saved?.progress ?? 0)
      return {
        id: item.id,
        target: item.target,
        progress,
        unlocked: saved !== undefined || item.unlocked,
        unlockedAt: saved?.unlockedAt ?? null
      }
    })
  }

  /** 备份用：生成一致性 SQLite 快照（调用前强制 flush 防抖写）。 */
  backupDatabaseTo(filePath: string): void {
    this.flush()
    this.db.vacuumInto(filePath)
  }

  backupCounts(): { books: number; sources: number; annotations: number } {
    return {
      books: this.state.books.length,
      sources: this.state.sources.length,
      annotations: this.db.countAnnotations()
    }
  }


  /* ── 页书签（按书持久化，一页最多一条） ───────────────────────────────── */

  /** 某本书的全部页书签（按页升序）；书不存在返回 null。 */
  listBookmarks(bookId: string): PageBookmark[] {
    if (this.state.books.some((book) => book.id === bookId) === false) return []
    return normalizeBookmarks(this.db.readBookmarks(bookId))
  }

  /**
   * 切换某一页的书签。返回 `{ list, added }`；书不存在返回 null。
   *
   * `added === null` 表示到了单本上限没加上，调用方据此给提示。
   */
  toggleBookmark(bookId: string, pageIndex: number, title = ''): BookmarkToggle | null {
    const book = this.state.books.find((item) => item.id === bookId)
    if (book === undefined) return null
    const current = normalizeBookmarks(this.db.readBookmarks(bookId))
    const result = toggleBookmark(current, pageIndex, Date.now(), title)
    if (result.added !== null) this.db.writeBookmarks(bookId, result.list)
    if (result.added === false && book.syncKey !== undefined) {
      // 删除必须留墓碑：否则另一台设备会把它当成「本地还有」再同步回来
      this.db.addTombstone(
        'bookmark',
        bookmarkSyncKey(book.syncKey, pageIndex),
        Date.now(),
        this.getDeviceId()
      )
    }
    return result
  }

  /** 丢弃一批书的书签（书真的没了才调；`updateSource` 那种「扫完还会回来」的不算）。 */
  private pruneBookmarks(removing: Set<string>): void {
    if (removing.size === 0) return
    this.db.deleteBookmarks([...removing])
    this.db.deletePageSizes([...removing])
    this.db.deleteAnnotationsForBooks([...removing])
  }

  /** 漫画页尺寸缓存（宽高只用于排版，不参与同步）。 */
  readPageSizes(bookId: string): {
    revision: string | null
    sizes: Array<{ pageIndex: number; width: number; height: number }>
  } {
    return this.db.readPageSizes(bookId)
  }

  writePageSizes(
    bookId: string,
    revision: string,
    sizes: ReadonlyArray<{ pageIndex: number; width: number; height: number }>
  ): void {
    this.db.writePageSizes(bookId, revision, sizes)
  }

  /** 文件被替换 / 书被移除时清理尺寸缓存；下次打开重新按新文件算。 */
  deletePageSizes(bookIds: readonly string[]): void {
    this.db.deletePageSizes(bookIds)
  }

  /** 收藏 / 取消收藏；返回更新后的书，不存在返回 null。 */
  setFavorite(bookId: string, favorite: boolean): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    const next = favorite === true
    if ((existing.favorite === true) === next) return cloneBook(existing)
    const updated: BookItem = {
      ...existing,
      favorite: next,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.scheduleSave()
    return cloneBook(updated)
  }

  /** 批量收藏 / 取消收藏；返回实际变更的书（已是目标状态的跳过）。 */
  setFavorites(bookIds: readonly string[], favorite: boolean): BookItem[] {
    const next = favorite === true
    const changed: BookItem[] = []
    const seen = new Set<string>()
    for (const bookId of bookIds) {
      if (seen.has(bookId)) continue
      seen.add(bookId)
      // 已是目标状态的跳过：setFavorite 对「无变化」也返回克隆，不能拿它判变更
      const current = this.state.books.find((book) => book.id === bookId)
      if (current === undefined || (current.favorite === true) === next) continue
      const updated = this.setFavorite(bookId, next)
      if (updated !== null) changed.push(updated)
    }
    return changed
  }

  /** B9：归档 / 取消归档（只改标记，不动文件与进度）。 */
  setArchived(bookId: string, archived: boolean): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    const next = archived === true
    if ((existing.archived === true) === next) return cloneBook(existing)
    const updated: BookItem = {
      ...existing,
      archived: next,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.scheduleSave()
    return cloneBook(updated)
  }

  setArchivedMany(bookIds: readonly string[], archived: boolean): BookItem[] {
    const changed: BookItem[] = []
    const next = archived === true
    const seen = new Set<string>()
    for (const bookId of bookIds) {
      if (seen.has(bookId)) continue
      seen.add(bookId)
      const current = this.state.books.find((book) => book.id === bookId)
      if (current === undefined || (current.archived === true) === next) continue
      const updated = this.setArchived(bookId, next)
      if (updated !== null) changed.push(updated)
    }
    return changed
  }

  /**
   * B9：批量加 / 减一个多级标签。
   *
   * 走一次内存批量 + 一次落盘，不逐本调 `updateMeta`（那会把 500 本变成 500 次写盘）。
   * 返回实际变更的书。
   */
  setTagOnBooks(bookIds: readonly string[], tagId: string, add: boolean): BookItem[] {
    const tag = this.state.tags.find((item) => item.id === tagId)
    if (tag === undefined) throw new Error('标签不存在')
    const changed: BookItem[] = []
    const seen = new Set<string>()
    const now = Date.now()
    for (const bookId of bookIds) {
      if (seen.has(bookId)) continue
      seen.add(bookId)
      const index = this.bookIndexOf(bookId)
      const existing = this.state.books[index]
      if (existing === undefined) continue
      const has = existing.tagIds.includes(tagId)
      if (add === has) continue
      const tagIds = add
        ? [...existing.tagIds, tagId].slice(0, MAX_TAGS_PER_BOOK)
        : existing.tagIds.filter((id) => id !== tagId)
      const tags = add
        ? normalizeTags([...existing.tags, tag.name]).slice(0, MAX_TAGS_PER_BOOK)
        : existing.tags
      const updated: BookItem = {
        ...existing,
        tagIds,
        tags,
        userUpdatedAt: Math.max(now, (existing.userUpdatedAt ?? 0) + 1)
      }
      this.state.books[index] = updated
      // meta 覆盖表同步保一份，重扫时不会被冲掉
      this.state.meta[bookId] = {
        ...this.state.meta[bookId],
        tagIds,
        tags
      }
      this.markBookUpserted(bookId)
      this.markMetaUpserted(bookId)
      changed.push(cloneBook(updated))
    }
    if (changed.length > 0) {
      this.markAutoCollectionsDirty()
      this.scheduleSave()
    }
    return changed
  }

  /**
   * B9：把 source 标签合并进 target。
   *
   * 语义：
   *  - 所有挂 source 的书改挂 target（去重）；
   *  - source 的直接子标签改挂到 target 下，层级不丢；
   *  - 删除 source。
   * 禁止把父标签合并进自己的后代（会形成环）。返回影响面，供 UI 提示。
   */
  mergeTags(sourceId: string, targetId: string): { books: number; children: number } {
    if (sourceId === targetId) throw new Error('不能把标签合并到自己')
    const source = this.state.tags.find((item) => item.id === sourceId)
    const target = this.state.tags.find((item) => item.id === targetId)
    if (source === undefined || target === undefined) throw new Error('标签不存在')
    // target 是 source 的后代 → 合并后成环
    let parentId = target.parentId
    const guard = new Set<string>()
    while (parentId !== null) {
      if (parentId === sourceId) throw new Error('不能把标签合并进它的子标签')
      if (guard.has(parentId)) break
      guard.add(parentId)
      const parent = this.state.tags.find((item) => item.id === parentId)
      if (parent === undefined) break
      parentId = parent.parentId
    }
    const now = Date.now()
    let books = 0
    let children = 0
    const tagName = target.name
    for (const book of this.state.books) {
      if (!book.tagIds.includes(sourceId)) continue
      const tagIds = [...new Set(book.tagIds.map((id) => (id === sourceId ? targetId : id)))]
      const tags = normalizeTags([...book.tags, tagName]).slice(0, MAX_TAGS_PER_BOOK)
      book.tagIds = tagIds
      book.tags = tags
      book.userUpdatedAt = Math.max(now, (book.userUpdatedAt ?? 0) + 1)
      this.state.meta[book.id] = { ...this.state.meta[book.id], tagIds, tags }
      this.markBookUpserted(book.id)
      this.markMetaUpserted(book.id)
      books += 1
    }
    for (const tag of this.state.tags) {
      if (tag.parentId !== sourceId) continue
      tag.parentId = targetId
      this.markTagUpserted(tag.id)
      children += 1
    }
    this.state.tags = this.state.tags.filter((tag) => tag.id !== sourceId)
    this.markTagDeleted(sourceId)
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return { books, children }
  }

  /**
   * B9：按给定顺序写 `manualOrder`（0..n-1）。
   *
   * 只改传入的书；没传的书保留原序号 —— 在某个分组里拖动，
   * 不应把其它分组的排列一起重排。
   */
  reorderBooks(orderedIds: readonly string[]): BookItem[] {
    const changed: BookItem[] = []
    const seen = new Set<string>()
    const now = Date.now()
    orderedIds.forEach((bookId, index) => {
      if (seen.has(bookId)) return
      seen.add(bookId)
      const bookIndex = this.bookIndexOf(bookId)
      const existing = this.state.books[bookIndex]
      if (existing === undefined) return
      if (existing.manualOrder === index) return
      const updated: BookItem = {
        ...existing,
        manualOrder: index,
        userUpdatedAt: Math.max(now, (existing.userUpdatedAt ?? 0) + 1)
      }
      this.state.books[bookIndex] = updated
      this.markBookUpserted(bookId)
      changed.push(cloneBook(updated))
    })
    if (changed.length > 0) this.scheduleSave()
    return changed
  }

  /**
   * 记录自定义封面的设置时间；null = 已恢复原封面。
   * 只改标记，不动文件 —— 文件由 coverService 负责。
   */
  setCoverCustom(bookId: string, setAt: number | null): BookItem | null {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) return null
    const value = setAt === null ? null : Math.trunc(setAt)
    if ((existing.coverCustom ?? null) === value) return cloneBook(existing)
    const updated: BookItem = {
      ...existing,
      coverCustom: value,
      userUpdatedAt: this.nextUserUpdatedAt(existing.userUpdatedAt)
    }
    this.state.books[index] = updated
    this.markBookUpserted(bookId)
    this.scheduleSave()
    return cloneBook(updated)
  }

  saveProgress(bookId: string, progress: Omit<BookProgress, 'updatedAt'>): void {
    const index = this.bookIndexOf(bookId)
    const existing = this.state.books[index]
    if (existing === undefined) throw new Error(`书库中找不到这本书（${bookId}）`)
    const pageIndex = Number.isFinite(progress.pageIndex) ? Math.max(0, Math.trunc(progress.pageIndex)) : 0
    const charOffset = Number.isFinite(progress.charOffset) ? Math.max(0, Math.trunc(progress.charOffset)) : 0
    const record: BookProgress = {
      permille: clampPermille(progress.permille),
      pageIndex,
      charOffset,
      updatedAt: Date.now(),
    }
    this.state.books[index] = { ...existing, progress: record }
    // 只记这一本的增量：落盘时不再重写整张 progress 表
    this.dirtyProgress.add(bookId)
    this.scheduleProgressSave()
    // 读完/在读计数依赖 progress.permille，统计缓存必须失效
    this.bumpReadingRevision()
  }

  /** 去掉已不存在于磁盘的书籍（供将来「清理失效条目」使用） */
  removeBooks(bookIds: string[]): void {
    if (bookIds.length === 0) return
    const removing = new Set(bookIds)
    this.state.books = this.state.books.filter((book) => !removing.has(book.id))
    for (const id of removing) {
      delete this.state.overrides[id]
      delete this.state.meta[id]
      this.markBookDeleted(id)
      this.markOverrideDeleted(id)
      this.markMetaDeleted(id)
    }
    // 合集成员在内存里摘掉并标脏；collection_books 旧行由增量事务级联删除。
    this.pruneCollectionMembers(removing)
    // 书签 / 页尺寸 / 标注不再在这里分事务立即删：统一进 flushDirty 的单事务
    // 级联清理（writeDirtyLibrary 的 deletedBookIds 分支），避免「书行删除
    // 失败、sidecar 已提交删除」的半写。删源 / 改源仍走全量路径并立即清理。
    this.markAutoCollectionsDirty()
    this.scheduleSave()
  }

  /**
   * 改名 / 移动后换书 id：书本身、meta / 改判覆盖、合集成员，以及挂在
   * `book_id` 上的页书签 / 页尺寸 / 标注 / 阅读会话一起改挂到新 id。
   *
   * 不能走「先 removeBooks 再 upsertBooks」——`removeBooks` 会调
   * `pruneBookmarks`，把这三类 sidecar 当成「书真的没了」直接删除，
   * 用户改名后标注与页书签就永久消失了。
   */
  rekeyBook(oldId: string, next: BookItem): BookItem | null {
    const index = this.bookIndexOf(oldId)
    if (index === -1) {
      this.upsertBooks([next])
      return this.getBook(next.id)
    }
    const existing = this.state.books[index] as BookItem
    // relPath 变了 → 同步身份也要跟着重算；沿用旧 syncKey 会让改名后的书
    // 继续以旧路径的身份同步，与另一台设备的同一本书对不上。
    const moved: BookItem = {
      ...next,
      syncKey: undefined,
      addedAt: next.addedAt ?? existing.addedAt
    }
    this.state.books[index] = moved
    this.markBooksSyncKeysFilled(this.ensureBookSyncKeys([moved]))
    this.markBookUpserted(next.id)
    // 旧 books 行要删，但它不是「删书」：书签 / 页尺寸 / 标注 / 进度已由
    // rekeyBookSidecars 改挂，不能走 deletedBookIds 的级联清理。
    this.markBookRekeyed(oldId)

    const meta = this.state.meta[oldId]
    if (meta !== undefined) {
      this.state.meta[next.id] = meta
      delete this.state.meta[oldId]
      this.markMetaUpserted(next.id)
      this.markMetaDeleted(oldId)
    }
    const override = this.state.overrides[oldId]
    if (override !== undefined) {
      this.state.overrides[next.id] = override
      delete this.state.overrides[oldId]
      this.markOverrideUpserted(next.id)
      this.markOverrideDeleted(oldId)
    }
    // 合集成员换 id，不能当成「书被删了」从合集里摘掉
    for (const collection of this.state.collections) {
      if (!collection.bookIds.includes(oldId)) continue
      collection.bookIds = [...new Set(collection.bookIds.map((id) => (id === oldId ? next.id : id)))]
      this.markCollectionUpserted(collection.id)
    }

    if (moved.syncKey !== undefined) {
      this.db.rekeyBookSidecars(oldId, next.id, moved.syncKey)
    }
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return cloneBook(moved)
  }

  /** 改名 / 移动：旧书 id 只删 books 行（sidecar 已迁移），不触发级联删除。 */
  private markBookRekeyed(oldId: string): void {
    this.dirtyBookIds.delete(oldId)
    this.deletedBookIds.delete(oldId)
    this.rekeyedOldBookIds.add(oldId)
  }

  /**
   * 把已消失的书 id 从所有合集的成员里摘掉（手动 + 自动都包括）。
   *
   * 抽成一个方法而不是各处复制：`removeBooks` 与 `removeSource`
   * 都必须做这件事，漏一处就会在合集里留下指向幽灵的悬空 id
   * （面板上表现为一个点不开的空位，且计数虚高）。
   */
  private pruneCollectionMembers(removing: Set<string>): void {
    if (removing.size === 0) return
    for (const collection of this.state.collections) {
      if (!collection.bookIds.some((id) => removing.has(id))) continue
      collection.bookIds = collection.bookIds.filter((id) => !removing.has(id))
      // 成员变了：增量写要整组重写该合集的 collection_books。
      this.markCollectionUpserted(collection.id)
    }
  }

  // ── tags（多级标签树）───────────────────────────────────────────────────

  listTags(): TagNode[] {
    return this.state.tags.map((tag) => ({ ...tag }))
  }

  /** 标签的完整路径：顶级是「A」，子级是「A / B」。用于展示与去重。 */
  tagPath(tagId: string): string {
    const byId = new Map(this.state.tags.map((tag) => [tag.id, tag]))
    const parts: string[] = []
    let current = byId.get(tagId)
    const guard = new Set<string>()
    while (current !== undefined && !guard.has(current.id)) {
      guard.add(current.id)
      parts.unshift(current.name)
      current = current.parentId === null ? undefined : byId.get(current.parentId)
    }
    return parts.join(' / ')
  }

  /**
   * 建标签。parentId 传 null 建顶级，传父节点 id 建子级。
   *
   * 深度上限 4 层：再深就没法在侧栏里看了，而且路径会溢出卡片。
   */
  createTag(name: string, parentId: string | null): TagNode | null {
    const trimmed = name.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_TAG_LENGTH)
    if (trimmed.length === 0) return null
    if (this.state.tags.length >= MAX_TAGS_TOTAL) return null

    let parent: TagNode | null = null
    if (parentId !== null) {
      parent = this.state.tags.find((tag) => tag.id === parentId) ?? null
      if (parent === null) return null
      // 父节点自身要存在且不在环里
      if (this.depthOf(parent.id) >= MAX_TAG_DEPTH) return null
    }

    // 同一父下不允许重名：标签是筛选维度，重名会让筛选结果含义不明。
    //
    // 但这里**返回已有的同名节点**而不是 null —— 幂等语义。
    // 用户在书的编辑框里输入「热血」，如果这个标签已存在，
    // 最自然的期望是「挂上它」，而不是「报错：标签已存在，请去别处找」。
    // null 留给真正的失败：空名、超深度上限、超总数上限。
    const sibling = this.state.tags.find(
      (tag) => tag.parentId === parentId && tag.name.toLowerCase() === trimmed.toLowerCase(),
    )
    if (sibling !== undefined) return { ...sibling }

    const node: TagNode = {
      id: createHash('sha1').update(`${parentId ?? 'root'}:${trimmed}:${Date.now()}`).digest('hex').slice(0, 12),
      name: trimmed,
      parentId,
      createdAt: Date.now(),
    }
    this.state.tags.push(node)
    this.markTagUpserted(node.id)
    this.scheduleSave()
    return { ...node }
  }

  /** 标签的层级深度（顶级 = 1）。 */
  private depthOf(tagId: string): number {
    const byId = new Map(this.state.tags.map((tag) => [tag.id, tag]))
    let depth = 0
    let current = byId.get(tagId)
    const guard = new Set<string>()
    while (current !== undefined && !guard.has(current.id)) {
      guard.add(current.id)
      depth += 1
      current = current.parentId === null ? undefined : byId.get(current.parentId)
    }
    return depth
  }

  /** 改名。parentId 不传表示不动层级。 */
  renameTag(tagId: string, name: string, parentId?: string | null): TagNode | null {
    const index = this.state.tags.findIndex((tag) => tag.id === tagId)
    const existing = this.state.tags[index]
    if (existing === undefined) return null
    const trimmed = name.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_TAG_LENGTH)
    if (trimmed.length === 0) return null

    let nextParent = existing.parentId
    if (parentId !== undefined) {
      if (parentId === null) {
        nextParent = null
      } else {
        // 不能挂到自己或自己的后代下面（会造成环，渲染时死循环）
        if (parentId === tagId) return null
        const descendants = this.descendantIds(tagId)
        if (descendants.has(parentId)) return null
        if (this.state.tags.find((tag) => tag.id === parentId) === undefined) return null
        if (this.depthOf(parentId) >= MAX_TAG_DEPTH) return null
        nextParent = parentId
      }
    }

    const duplicated = this.state.tags.find(
      (tag) =>
        tag.id !== tagId &&
        tag.parentId === nextParent &&
        tag.name.toLowerCase() === trimmed.toLowerCase(),
    )
    if (duplicated !== undefined) return null

    const updated: TagNode = { ...existing, name: trimmed, parentId: nextParent }
    this.state.tags[index] = updated
    this.markTagUpserted(updated.id)
    this.scheduleSave()
    return { ...updated }
  }

  /** 某标签的所有后代 id（含自己）。 */
  descendantIds(tagId: string): Set<string> {
    const children = new Map<string, string[]>()
    for (const tag of this.state.tags) {
      if (tag.parentId === null) continue
      const list = children.get(tag.parentId) ?? []
      list.push(tag.id)
      children.set(tag.parentId, list)
    }
    const out = new Set<string>([tagId])
    const stack = [tagId]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) break
      for (const child of children.get(current) ?? []) {
        if (out.has(child)) continue
        out.add(child)
        stack.push(child)
      }
    }
    return out
  }

  /**
   * 删标签。子标签会被提升到被删标签的父级（不连带删除），
   * 书上的关联也会清掉 —— 标签没了，书上的引用必须同步。
   */
  deleteTag(tagId: string): boolean {
    const target = this.state.tags.find((tag) => tag.id === tagId)
    if (target === undefined) return false

    const descendants = this.descendantIds(tagId)
    for (const tag of this.state.tags) {
      if (tag.parentId !== tagId) continue
      tag.parentId = target.parentId
      this.markTagUpserted(tag.id)
    }
    this.state.tags = this.state.tags.filter((tag) => tag.id !== tagId)
    this.markTagDeleted(tagId)

    for (const book of this.state.books) {
      if (!book.tagIds.some((id) => descendants.has(id))) continue
      book.tagIds = book.tagIds.filter((id) => !descendants.has(id))
      this.markBookUpserted(book.id)
    }
    for (const [bookId, patch] of Object.entries(this.state.meta)) {
      if (patch.tagIds === undefined) continue
      if (!patch.tagIds.some((id) => descendants.has(id))) continue
      this.state.meta[bookId] = {
        ...patch,
        tagIds: patch.tagIds.filter((id) => !descendants.has(id)),
      }
      this.markMetaUpserted(bookId)
    }
    // 标签没了 → tag 规则的自动合集命中集合变了
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return true
  }

  // ── collections（合集）──────────────────────────────────────────────────

  listCollections(): Collection[] {
    this.ensureAutoCollectionsFresh()
    return this.state.collections.map((collection) => ({
      ...collection,
      bookIds: [...collection.bookIds],
    }))
  }

  getCollection(collectionId: string): Collection | null {
    this.ensureAutoCollectionsFresh()
    const found = this.state.collections.find((item) => item.id === collectionId)
    if (found === undefined) return null
    return { ...found, bookIds: [...found.bookIds] }
  }

  /**
   * 建合集。bookIds 是手动挑选的成员（可跨挂载源、漫画小说混搭）；
   * rule 非空则为自动合集，成员由 refreshAutoCollections 展开。
   */
  createCollection(
    name: string,
    bookIds: string[],
    rule: CollectionRule | null = null,
    description: string | null = null,
    parentId: string | null = null,
  ): Collection | null {
    const trimmed = name.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_COLLECTION_NAME_LENGTH)
    if (trimmed.length === 0) return null
    if (this.state.collections.length >= MAX_COLLECTIONS_TOTAL) return null
    // 父合集必须存在，且层级有限（防环 / 防无限深）
    const parent = parentId !== null ? this.state.collections.find((item) => item.id === parentId) : undefined
    if (parentId !== null && parent === undefined) return null
    if (parent !== undefined && this.collectionDepthOf(parent.id) >= MAX_COLLECTION_DEPTH) return null

    const members = [...new Set(bookIds)].slice(0, MAX_COLLECTION_MEMBERS)
    const now = Date.now()
    const collection: Collection = {
      id: createHash('sha1').update(`${trimmed}:${now}:${Math.random()}`).digest('hex').slice(0, 12),
      name: trimmed,
      description:
        description === null || description.trim().length === 0
          ? null
          : description.trim().slice(0, MAX_COLLECTION_NAME_LENGTH * 3),
      bookIds: members,
      rule,
      parentId: parent?.id ?? null,
      createdAt: now,
      updatedAt: now,
    }
    this.state.collections.push(collection)
    this.markCollectionUpserted(collection.id)
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    // 返回前先展开：渲染层（CollectionPanel）拿返回值做乐观 UI，
    // 只给空数组的话，自动合集新建出来会先闪一下「0 本」再跳成 N 本。
    return { ...collection, bookIds: this.freshMembersFor(collection) }
  }

  updateCollection(
    collectionId: string,
    patch: {
      name?: string
      description?: string | null
      bookIds?: string[]
      rule?: CollectionRule | null
      parentId?: string | null
    },
  ): Collection | null {
    const index = this.state.collections.findIndex((item) => item.id === collectionId)
    const existing = this.state.collections[index]
    if (existing === undefined) return null

    const updated: Collection = { ...existing }
    if (patch.name !== undefined) {
      const trimmed = patch.name.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_COLLECTION_NAME_LENGTH)
      if (trimmed.length === 0) return null
      updated.name = trimmed
    }
    if (patch.description !== undefined) {
      updated.description =
        patch.description === null || patch.description.trim().length === 0
          ? null
          : patch.description.trim().slice(0, MAX_COLLECTION_NAME_LENGTH * 3)
    }
    if (patch.bookIds !== undefined) {
      updated.bookIds = [...new Set(patch.bookIds)].slice(0, MAX_COLLECTION_MEMBERS)
    }
    if (patch.rule !== undefined) {
      updated.rule = patch.rule
    }
    if (patch.parentId !== undefined) {
      const nextParent = patch.parentId
      if (nextParent !== null) {
        // 不能挂到自己 / 自己的后代下（成环），也不能超过层级上限
        if (nextParent === collectionId) return null
        if (this.collectionDescendantIds(collectionId).has(nextParent)) return null
        if (this.state.collections.find((item) => item.id === nextParent) === undefined) return null
        // 新深度 = 父深度 + 1； deepest 节点 = 父深度 + 自身子树高度，不能**超过**层级上限
        if (this.collectionDepthOf(nextParent) + this.collectionHeightOf(collectionId) > MAX_COLLECTION_DEPTH) {
          return null
        }
      }
      updated.parentId = nextParent
    }
    updated.updatedAt = Date.now()

    this.state.collections[index] = updated
    this.markCollectionUpserted(updated.id)
    // 规则或手动成员变了：自动合集需要重算（改规则尤其关键）
    this.markAutoCollectionsDirty()
    this.scheduleSave()
    return { ...updated, bookIds: this.freshMembersFor(updated) }
  }

  /** 合集自身的深度：顶级 = 1。 */
  private collectionDepthOf(collectionId: string): number {
    const byId = new Map(this.state.collections.map((item) => [item.id, item] as const))
    let depth = 0
    let current = byId.get(collectionId)
    const guard = new Set<string>()
    while (current !== undefined && !guard.has(current.id)) {
      guard.add(current.id)
      depth += 1
      current = current.parentId === null ? undefined : byId.get(current.parentId)
    }
    return depth
  }

  /** 以某合集为根的子树高度：叶子 = 1。 */
  private collectionHeightOf(collectionId: string): number {
    const children = this.state.collections.filter((item) => item.parentId === collectionId)
    if (children.length === 0) return 1
    return 1 + Math.max(...children.map((child) => this.collectionHeightOf(child.id)))
  }

  /** 某合集的全部后代 id（不含自己）。 */
  collectionDescendantIds(collectionId: string): Set<string> {
    const out = new Set<string>()
    const queue = [collectionId]
    while (queue.length > 0) {
      const current = queue.pop() as string
      for (const item of this.state.collections) {
        if (item.parentId === current && !out.has(item.id)) {
          out.add(item.id)
          queue.push(item.id)
        }
      }
    }
    out.delete(collectionId)
    return out
  }

  /**
   * 删合集。子合集**提升到被删合集的父级**，不跟着消失 ——
   * 与删标签的口径一致：用户删的是一个抽屉，不是抽屉里的东西。
   */
  deleteCollection(collectionId: string): boolean {
    const target = this.state.collections.find((item) => item.id === collectionId)
    if (target === undefined) return false
    const reparented: string[] = []
    this.state.collections = this.state.collections
      .filter((item) => item.id !== collectionId)
      .map((item) => {
        if (item.parentId !== collectionId) return item
        reparented.push(item.id)
        return { ...item, parentId: target.parentId, updatedAt: Date.now() }
      })
    this.markCollectionDeleted(collectionId)
    // 子合集被提升到父级，parent_id 变了，要一起增量写。
    this.markCollectionsDirty(reparented)
    this.scheduleSave()
    return true
  }

  /**
   * 书库变了 → 自动合集可能已过期。**只置标志，不立即算。**
   *
   * 九个写入口各调一次：`upsertBooks`（扫描）、`setKind` / `clearKind`（改判）、
   * `removeBooks`（删书）、`updateMeta`（标签/作者/系列）、`deleteTag`（删标签）、
   * `removeSource`（移除源）、`createCollection` / `updateCollection`（规则变更）。
   */
  private markAutoCollectionsDirty(): void {
    this.autoCollectionsDirty = true
  }

  /**
   * 读边界的统一重算点。**全系统只有这一处真正调用 refreshAutoCollections()。**
   *
   * 先清标志再算（顺序不能反）：重算过程中若又有写操作置脏，
   * 反过来的顺序会把它误清掉，导致那次改动永远不生效。
   */
  private ensureAutoCollectionsFresh(): void {
    if (!this.autoCollectionsDirty) return
    this.autoCollectionsDirty = false
    this.refreshAutoCollections()
  }

  /**
   * 取某个合集的**当前**成员（先保证自动合集新鲜）。
   *
   * 给 `createCollection` / `updateCollection` 用：这两个方法把返回值直接交给
   * 渲染层做乐观 UI，只置脏就返回的话，渲染层拿到的是未展开的旧成员
   * （新建时就是空数组）。
   */
  private freshMembersFor(collection: Collection): string[] {
    this.ensureAutoCollectionsFresh()
    const found = this.state.collections.find((item) => item.id === collection.id)
    return found === undefined ? [] : [...found.bookIds]
  }

  /**
   * 按规则刷新自动合集的成员。
   *
   * 自动合集与手动合集的根本区别：手动合集的成员是用户挑的快照，
   * 自动合集的成员是每次扫描后按规则重算的结果 —— 规则改了、书加了，
   * 合集内容自动跟上，不需要用户手动维护。
   *
   * ★签名**刻意不接收 books**：历史版本接收「要参与匹配的书列表」，
   * 而调用方传的是「本次扫描那一个源的书」，内部又是整体替换而非并集，
   * 于是其它源的成员被整个抹掉（实测 4 本 → 2 本）。
   * 现在内部永远取 `this.state.books`，从根上杜绝传错子集。
   *
   * @returns 本次是否真的改动了成员（false = 无变化，不落盘）
   */
  refreshAutoCollections(): boolean {
    let changed = false
    for (const collection of this.state.collections) {
      if (collection.rule === null) continue
      const next = this.booksMatchingRule(collection.rule)
      // 成员没变就完全不动：保持幂等，也让「连续两次读只算一次」成立
      const same =
        next.length === collection.bookIds.length &&
        next.every((id, index) => collection.bookIds[index] === id)
      if (same) continue
      collection.bookIds = next
      collection.updatedAt = Date.now()
      this.markCollectionUpserted(collection.id)
      changed = true
    }
    if (changed) this.scheduleSave()
    return changed
  }

  private booksMatchingRule(rule: CollectionRule): string[] {
    const matched = this.state.books.filter((book) => {
      switch (rule.kind) {
        case 'kind':
          return book.kind === rule.value
        case 'tag':
          return book.tagIds.includes(rule.value) || book.tags.includes(rule.value)
        case 'source':
          return book.sourceId === rule.value
        case 'series':
          return book.series === rule.value
        case 'author':
          return book.author !== null && book.author === rule.value
        case 'reading': {
          const status =
            book.readingStatus ??
            (book.progress !== null && (book.progress.permille > 0 || book.progress.pageIndex > 0)
              ? 'reading'
              : 'unread')
          return status === rule.value
        }
        case 'rating':
          return (book.rating ?? 0) >= rule.value
        default:
          return false
      }
    })
    return matched.map((book) => book.id).sort()
  }
}
