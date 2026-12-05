/**
 * 小说全文搜索（T16 / T19）独立复核：进度、取消、时间预算、截断。
 *
 * 不打开 GUI、不碰真实书库：把 NovelService 的 openEntry 换成一本书的内存章节，
 * 这样 64 章的扫描/让出主线程/中止路径都能被确定性触发。
 */

import { NovelService } from '../apps/desktop/src/main/library/novelService'
import type { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const CHAPTER_COUNT = 64
const chapters = Array.from({ length: CHAPTER_COUNT }, (_, index) => {
  const text = `第${index + 1}章 棱光穿过书页，风从窗缝里进来。`.repeat(3)
  return {
    index,
    id: `chapter-${index}`,
    title: `第${index + 1}章`,
    text,
    lower: text.toLowerCase()
  }
})

const entry = {
  bookId: 'qa-book',
  sourceId: 'qa-source',
  mtime: 1,
  size: 1,
  source: {
    meta: {
      title: 'QA 搜索书',
      author: '',
      charCount: chapters.reduce((sum, item) => sum + item.text.length, 0),
      encoding: 'utf-8',
      chapters: chapters.map(({ index, id, title, text }) => ({
        index,
        id,
        title,
        charCount: text.length
      }))
    },
    readChapter: async (index: number) => {
      const chapter = chapters[index]
      if (chapter === undefined) throw new Error(`no chapter ${index}`)
      return {
        index,
        title: chapter.title,
        blocks: [{ type: 'paragraph' as const, text: chapter.text }],
        charCount: chapter.text.length
      }
    }
  },
  searchChapters: chapters,
  searchCacheComplete: true,
  searchCacheChars: chapters.reduce((sum, item) => sum + item.text.length, 0),
  searchCacheTruncated: false
}

function makeService(target: typeof entry = entry): NovelService {
  const service = new NovelService(null as unknown as LibraryStore, () => {
    throw new Error('unused provider')
  })
  const internal = service as unknown as { openEntry(bookId: string): Promise<unknown> }
  internal.openEntry = async () => target
  return service
}

async function main(): Promise<void> {
  const service = makeService()

  const progress: Array<{ scanned: number; total: number; hits: number }> = []
  const full = await service.search('qa-book', '棱光', 500, {
    onProgress: (item) => progress.push(item)
  })
  check(
    'E1 全书搜索扫完 64 章并返回命中',
    full.totalChapters === CHAPTER_COUNT &&
      full.scannedChapters === CHAPTER_COUNT &&
      full.hits.length === CHAPTER_COUNT * 3 &&
      full.timedOut === false &&
      full.truncated === false,
    JSON.stringify({
      total: full.totalChapters,
      scanned: full.scannedChapters,
      hits: full.hits.length,
      timedOut: full.timedOut,
      truncated: full.truncated
    })
  )
  check(
    'E2 每 16 章回调一次进度，末次 total/scanned 对齐',
    progress.length >= 4 &&
      progress.every((item) => item.total === CHAPTER_COUNT) &&
      progress[progress.length - 1]?.scanned === CHAPTER_COUNT,
    JSON.stringify(progress.map((item) => `${item.scanned}/${item.total}:${item.hits}`))
  )
  check(
    'E3 命中按章节升序、偏移递增',
    full.hits.every((hit, index) => {
      if (index === 0) return true
      const previous = full.hits[index - 1]
      return (
        previous !== undefined &&
        (hit.chapterIndex > previous.chapterIndex ||
          (hit.chapterIndex === previous.chapterIndex && hit.offset > previous.offset))
      )
    })
  )
  check('E4 片段包含命中词且已压平空白', full.hits.every((hit) => hit.snippet.includes('棱光') && !hit.snippet.includes('\n')))

  const limited = await service.search('qa-book', '棱光', 5)
  check(
    'E5 达到 limit 立即截断',
    limited.hits.length === 5 && limited.truncated === true && limited.scannedChapters < CHAPTER_COUNT,
    JSON.stringify({ hits: limited.hits.length, truncated: limited.truncated, scanned: limited.scannedChapters })
  )

  const alreadyAborted = new AbortController()
  alreadyAborted.abort()
  const preAbort = await service
    .search('qa-book', '棱光', 500, { signal: alreadyAborted.signal })
    .then(() => null)
    .catch((error: unknown) => (error instanceof Error ? error.name : String(error)))
  check('E6 已取消的信号直接抛 AbortError', preAbort === 'AbortError', String(preAbort))

  const midFlight = new AbortController()
  let abortedAt = 0
  const midResult = await service
    .search('qa-book', '棱光', 500, {
      signal: midFlight.signal,
      onProgress: (item) => {
        // 第 16 章后的让出点是确定的取消时机：不用 setTimeout(0) 和 setImmediate 抢跑。
        if (abortedAt === 0 && item.scanned >= 16) {
          abortedAt = item.scanned
          midFlight.abort()
        }
      }
    })
    .then(() => null)
    .catch((error: unknown) => (error instanceof Error ? error.name : String(error)))
  check(
    'E7 扫描中取消：在确定的让出点立即中止',
    midResult === 'AbortError' && abortedAt === 16,
    JSON.stringify({ result: midResult, abortedAt })
  )

  const realNow = Date.now
  let clock = 0
  Date.now = () => {
    clock += 200
    return clock
  }
  let timedOut: Awaited<ReturnType<NovelService['search']>> | null = null
  try {
    timedOut = await service.search('qa-book', '棱光', 500, { timeBudgetMs: 500 })
  } finally {
    Date.now = realNow
  }
  check(
    'E8 时间预算到点：返回部分结果并标记 timedOut',
    timedOut !== null &&
      timedOut.timedOut === true &&
      timedOut.scannedChapters < CHAPTER_COUNT &&
      timedOut.scannedChapters > 0 &&
      timedOut.hits.length > 0,
    timedOut === null
      ? '(null)'
      : JSON.stringify({
          timedOut: timedOut.timedOut,
          scanned: timedOut.scannedChapters,
          hits: timedOut.hits.length
        })
  )

  const partialEntry = {
    ...entry,
    searchChapters: [] as typeof chapters,
    searchCacheComplete: false,
    searchCacheChars: 0,
    searchCacheTruncated: false
  }
  const partialService = makeService(partialEntry)
  const restoreAgain = Date.now
  clock = 0
  Date.now = () => {
    clock += 200
    return clock
  }
  let buildLimited: Awaited<ReturnType<NovelService['search']>> | null = null
  try {
    buildLimited = await partialService.search('qa-book', '棱光', 500, { timeBudgetMs: 500 })
  } finally {
    Date.now = restoreAgain
  }
  check(
    'E11 缓存构建也受时间预算：先返回已缓存前缀的部分结果',
    buildLimited !== null &&
      buildLimited.timedOut === true &&
      buildLimited.hits.length > 0 &&
      buildLimited.scannedChapters === partialEntry.searchChapters.length &&
      buildLimited.scannedChapters < CHAPTER_COUNT &&
      partialEntry.searchCacheComplete === false,
    buildLimited === null
      ? '(null)'
      : JSON.stringify({
          timedOut: buildLimited.timedOut,
          scanned: buildLimited.scannedChapters,
          cached: partialEntry.searchChapters.length,
          complete: partialEntry.searchCacheComplete,
          hits: buildLimited.hits.length
        })
  )
  const resumed = await partialService.search('qa-book', '棱光', 500)
  check(
    'E12 下次搜索续建缓存并扫完全书',
    resumed.scannedChapters === CHAPTER_COUNT &&
      resumed.hits.length === CHAPTER_COUNT * 3 &&
      resumed.timedOut === false &&
      partialEntry.searchCacheComplete === true &&
      partialEntry.searchChapters.length === CHAPTER_COUNT,
    JSON.stringify({
      scanned: resumed.scannedChapters,
      hits: resumed.hits.length,
      timedOut: resumed.timedOut,
      complete: partialEntry.searchCacheComplete,
      cached: partialEntry.searchChapters.length
    })
  )

  const empty = await service
    .search('qa-book', '   ', 500)
    .then(() => null)
    .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  check('E9 空查询被拒绝', empty !== null && empty.includes('搜索词不能为空'), String(empty))

  const tooLong = await service
    .search('qa-book', 'x'.repeat(81), 500)
    .then(() => null)
    .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  check('E10 超长查询被拒绝', tooLong !== null && tooLong.includes('80'), String(tooLong))

  console.log(process.exitCode === 1 ? '\n═══ 有失败 ═══' : '\n═══ verify:novel-search 全部通过 ═══')
}

void main().catch((error: unknown) => {
  console.log(`FAIL verify:novel-search :: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
