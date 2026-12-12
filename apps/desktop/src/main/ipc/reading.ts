/**
 * IPC 域：阅读链路（pages / novel / covers）。
 */

import { dialog } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { IpcContext, IpcHandle } from './shared'
import {
  TtlInflightCache,
  extensionForMediaType,
  requireBytes,
  requireIndex,
  requireString
} from './shared'
import type { ReadingAchievement, ReadingStatsResult } from '../store/libraryStore'
import { comicRevision, IPC } from '../../shared/ipc'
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
  const { store, reader, comicSizes, pdf, novel, covers, getProvider } = context
  const { handle, handleWithEvent } = ipc
  /** 进行中的小说搜索：key = webContents.id + requestId，取消与窗口销毁都要能停。 */
  const searches = new Map<string, AbortController>()

  /**
   * 统计页一次挂载并发 stats / goal / achievements / sessions 四个 IPC。
   * stats 与 achievements 共用短 TTL + in-flight 合并：achievements 内部不再
   * 重复跑 365 天聚合 + 全库遍历，而是复用同一次 stats 结果。
   *
   * 失效挂在真实写路径（store 内 bump）：阅读会话写入、进度保存、目标修改、
   * 同步进度/会话合并 → readingRevision；标注增删改与同步标注合并 →
   * annotationsRevision（成就含标注数）。TTL 仅兜底。
   */
  const statsCache = new TtlInflightCache<string, ReadingStatsResult>({
    ttlMs: 500,
    revision: () => store.getReadingRevision()
  })
  const achievementsCache = new TtlInflightCache<string, ReadingAchievement[]>({
    ttlMs: 500,
    revision: () => `${store.getReadingRevision()}:${store.getAnnotationsRevision()}`
  })

  // ── pages ─────────────────────────────────────────────────────────────

  handle(IPC.pagesOpen, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const open = await reader.open(bookId)
    // 打开即后台懒算：先当前进度前后十几页，再全书补齐，不阻塞渲染层。
    // 用刚打开的页数生成文件身份，避免再 open 一次拿同一个结果。
    if (open.kind === 'comic' && open.pageCount > 0) {
      comicSizes.prefetch(bookId, reader.revisionOf(bookId) ?? comicRevision(0, 0, open.pageCount))
    }
    return open
  })

  handle(IPC.pagesGet, (bookIdArg, indexArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.getPage(bookId, requireIndex(indexArg))
  })

  handle(IPC.pagesSizes, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return comicSizes.read(bookId)
  })

  handle(IPC.pagesFile, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.getFile(bookId)
  })

  // ── PDF 专项：标注 / 编排副本 ──────────────────────────────────────────

  handle(IPC.pdfMarksLoad, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return pdf.loadMarks(bookId)
  })

  handle(IPC.pdfMarksSave, (bookIdArg, marksArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (!Array.isArray(marksArg)) throw new Error('参数 marks 必须是数组')
    return pdf.saveMarks(bookId, marksArg as never)
  })

  handle(IPC.pdfExportOrganized, (bookIdArg, planArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (planArg === null || typeof planArg !== 'object' || !Array.isArray((planArg as { items?: unknown }).items)) {
      throw new Error('参数 plan 无效')
    }
    return pdf.exportOrganized(bookId, planArg as never)
  })

  handle(IPC.pdfExportAnnotated, (bookIdArg, marksArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (!Array.isArray(marksArg)) throw new Error('参数 marks 必须是数组')
    return pdf.exportAnnotated(bookId, marksArg as never)
  })

  handle(IPC.pdfExportMarkdown, (bookIdArg, pagesArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (pagesArg !== undefined && !Array.isArray(pagesArg)) throw new Error('参数 pages 必须是数组')
    const pages =
      pagesArg === undefined
        ? undefined
        : (pagesArg as unknown[]).map((value) => {
            if (!Number.isInteger(value) || (value as number) < 0) throw new Error('页索引无效')
            return value as number
          })
    return pdf.exportMarkdown(bookId, pages)
  })

  handle(IPC.pdfOptimize, (bookIdArg) => {
    return pdf.optimize(requireString(bookIdArg, 'bookId'))
  })

  handle(IPC.pdfImageBegin, (bookIdArg, formatArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (formatArg !== 'png' && formatArg !== 'jpg') throw new Error('图片格式只支持 PNG / JPG')
    return pdf.beginImageExport(bookId, formatArg)
  })

  handle(IPC.pdfImageWrite, (tokenArg, pageIndexArg, dataArg) => {
    const token = requireString(tokenArg, 'token')
    const pageIndex = requireIndex(pageIndexArg)
    if (typeof dataArg !== 'string' || dataArg.length === 0) throw new Error('图片数据为空')
    return pdf.writeImageExport(token, pageIndex, dataArg)
  })

  handle(IPC.pdfImageFinish, (tokenArg) => {
    return pdf.finishImageExport(requireString(tokenArg, 'token'))
  })

  handle(IPC.pdfImageAbort, (tokenArg) => {
    return pdf.abortImageExport(requireString(tokenArg, 'token'))
  })

  handle(IPC.pdfInsertPick, async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [
        {
          get name() {
            return t('pdf.insert.filter')
          },
          extensions: ['pdf', 'png', 'jpg', 'jpeg']
        }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return pdf.registerInsertFile(result.filePaths[0]!)
  })

  handle(IPC.pdfInsertApply, (bookIdArg, afterArg, tokenArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (!Number.isInteger(afterArg) || (afterArg as number) < -1) throw new Error('插入位置无效')
    return pdf.insertFile(bookId, afterArg as number, requireString(tokenArg, 'token'))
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

  handle(IPC.novelBookText, (bookIdArg, maxCharsArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const maxChars =
      typeof maxCharsArg === 'number' && Number.isFinite(maxCharsArg)
        ? Math.max(1_000, Math.min(160_000, Math.trunc(maxCharsArg)))
        : 120_000
    return novel.bookText(bookId, maxChars)
  })

  handle(IPC.novelResource, (bookIdArg, nameArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const name = requireString(nameArg, 'name')
    return novel.resource(bookId, name)
  })

  handleWithEvent(IPC.novelSearch, async (event, bookIdArg, queryArg, limitArg, requestIdArg, budgetArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const query = requireString(queryArg, 'query')
    const limit =
      typeof limitArg === 'number' && Number.isFinite(limitArg)
        ? Math.max(1, Math.min(500, Math.round(limitArg)))
        : 200
    const requestId =
      typeof requestIdArg === 'string' && requestIdArg.length > 0
        ? requestIdArg.slice(0, 80)
        : `search-${Date.now()}`
    const timeBudgetMs =
      typeof budgetArg === 'number' && Number.isFinite(budgetArg)
        ? Math.max(500, Math.min(30_000, Math.round(budgetArg)))
        : undefined
    const key = `${event.sender.id}:${requestId}`
    searches.get(key)?.abort()
    const controller = new AbortController()
    searches.set(key, controller)
    try {
      return await novel.search(bookId, query, limit, {
        signal: controller.signal,
        timeBudgetMs,
        onProgress: (progress) => {
          if (event.sender.isDestroyed()) return
          event.sender.send(IPC.novelSearchProgress, { requestId, ...progress })
        }
      })
    } finally {
      if (searches.get(key) === controller) searches.delete(key)
    }
  })

  handleWithEvent(IPC.novelSearchCancel, (event, requestIdArg) => {
    const requestId = requireString(requestIdArg, 'requestId').slice(0, 80)
    const controller = searches.get(`${event.sender.id}:${requestId}`)
    if (controller === undefined) return false
    controller.abort()
    searches.delete(`${event.sender.id}:${requestId}`)
    return true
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

  // ── 阅读统计（v7）──────────────────────────────────────────────────────

  handle(IPC.readingStats, () => {
    const now = Date.now()
    return statsCache.get('default', () => store.readingStats(now))
  })

  handle(IPC.readingBookTotals, () => {
    const totals: Record<string, { seconds: number; lastAt: number }> = {}
    for (const row of store.readingBookTotals()) {
      totals[row.bookId] = { seconds: row.seconds, lastAt: row.lastAt }
    }
    return totals
  })

  handle(IPC.readingSessions, (limitArg) => {
    const limit = Number(limitArg)
    return store.readingSessions(Number.isFinite(limit) ? Math.max(1, Math.min(2000, limit)) : 300)
  })

  handle(IPC.readingGoal, () => store.readingGoal())

  handle(IPC.readingSetGoal, (minutesArg) => {
    const minutes = Number(minutesArg)
    if (!Number.isFinite(minutes)) throw new Error('每日目标必须是数字（分钟）')
    return store.setReadingGoal(minutes)
  })

  handle(IPC.readingAchievements, () => {
    const now = Date.now()
    return achievementsCache.get('default', async () => {
      // 与 stats 共享同一次聚合：stats 正在计算时直接复用其 in-flight Promise。
      const stats = await statsCache.get('default', () => store.readingStats(now))
      return store.readingAchievements(now, stats)
    })
  })

  /**
   * 记录一次阅读会话。
   *
   * 渲染层在「打开阅读器 → 关闭 / 切后台」之间累计有效秒数，每 60 秒兜底上报一次，
   * 关闭时再补最后一段。主进程只做范围校验，时钟以渲染层给的起止为准
   * （跨设备统计要能对上用户实际读的那段时间）。
   */
  handle(IPC.readingRecordSession, (inputArg) => {
    if (typeof inputArg !== 'object' || inputArg === null) throw new Error('参数 input 无效')
    const input = inputArg as Record<string, unknown>
    const bookId = requireString(input['bookId'], 'bookId')
    const seconds = Number(input['seconds'])
    if (!Number.isFinite(seconds) || seconds <= 0) return false
    const now = Date.now()
    const startedAt = Number.isFinite(Number(input['startedAt']))
      ? Number(input['startedAt'])
      : now - Math.round(seconds) * 1000
    const endedAt = Number.isFinite(Number(input['endedAt'])) ? Number(input['endedAt']) : now
    const pagesRead = Number.isFinite(Number(input['pagesRead'])) ? Number(input['pagesRead']) : 0
    const recorded = store.recordReadingSession({
      bookId,
      startedAt,
      endedAt,
      seconds,
      pagesRead,
      deviceId: store.getDeviceId()
    })
    const goal = store.readingGoal()
    // 只查今天，不跑 readingStats() 的全量聚合
    const todaySeconds = store.todayReadingSeconds()
    return {
      recorded,
      goalMet: todaySeconds >= goal.dailyMinutes * 60,
      todaySeconds,
      dailyMinutes: goal.dailyMinutes
    }
  })
}
