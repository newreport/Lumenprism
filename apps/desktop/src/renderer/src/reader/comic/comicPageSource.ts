import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import type { PluginErrorCode } from '../../../../shared/pluginApi'
import { comicPageUrl } from '../../../../shared/ipc'
import type { ComicPageSize } from '../../../../shared/ipc'
import { FALLBACK_ASPECT } from '../shared/types'
import { detectComicMedia } from '@reader/core'
import { t } from '../../../../shared/i18n'

/** 一页图片的加载结果。 */
export interface PageEntry {
  /**
   * 页面内有效的图片地址。
   *
   * 原图走 `lpcomic://`（主进程按 bookId + 页号取字节，渲染层不持有字节），
   * 增强图走插件宿主提供的 `lpplugin://`。两者都是一拿到就能塞进 `<img src>`
   * 的东西，调用方不需要区分，也没有需要 revoke 的 blob。
   */
  url: string
  /** 宽高比（宽 / 高），用于换算排版尺寸 */
  aspect: number
  /**
   * 原始媒体类型。关闭增强时原图只经由 `<img>` 加载，没有字节可嗅探，
   * 这里用 `image/*` 占位；开启增强后拿到字节会回填精确类型。
   */
  mediaType: string
  /** GIF / 动态 WebP / APNG：交给 `<img>` 原生播放；未取字节时无法判定 */
  animated: boolean
}

/**
 * 一次增强请求的容忍上限（毫秒）。
 *
 * 必须超时：`invoke` 走插件沙箱，插件里任何一处死循环都会让 Promise 永远不 settle。
 * 没有超时，那一页就永远停在原图上（现在不会白屏，但会「永远不增强」，
 * 而且队列会被这一个任务卡住不动 —— 后面的页全部排队排到天荒地老）。
 *
 * ⚠️ 通常情况下这个值**不会先触发**：宿主对单次 `invoke` 有自己的沙箱超时（5s），
 * 超了返回 `{ ok: false, code: 'timeout' }`（不是抛异常）—— 那条走 `ok === false` 分支。
 * 这里的 15s 只是**最后兜底**：防的是「IPC 一直不 settle」这种宿主级故障（有 bug 时才会发生）。
 * 换句话说：正常超时在 5 秒内就会有结论，不会让处理槽被占满 15 秒。
 */
const ENHANCE_TIMEOUT_MS = 15000

/**
 * 后台增强队列的容量（页数）。
 *
 * 实测（算法版，宿主侧一次处理一页）：`scale=1` 约 100ms；`scale=2` 在 8.64M 输出像素
 * （1200×1800 的 2x）约 0.45–0.49s，12M 压线约 0.62–0.65s。用户快速划过 20 页时，
 * 若把这 20 页全排进队列，12 页的算力会花在**已经划走的页**上 —— 算完也没人看，
 * 还把主进程占住（这期间所有 IPC 都在排队）。
 * 所以只保留「最近被请求的 N 页」（6 页 ≈ 2.7–3s），每次取时间戳最新的一页算（见 `drain`）。
 */
const ENHANCE_QUEUE_LIMIT = 6

/**
 * 原图字节的缓存上限（页数）。
 *
 * 只有增强开启时才会从 `lpcomic://` 抓字节；抓到后留最近若干页，
 * 用户划回来时原图已经命中 URL 缓存、不会再产生协议请求，没有字节就无法补排增强。
 * 上限 12 页 ≈ 十几 MB，比「整本书的原始字节」小两个量级。
 */
const BYTES_CACHE_LIMIT = 12

/**
 * 原图缓存上限（页数）。
 *
 * 这是本轮卡顿的关键：2400×3390 的扫描页解码后约 32MB 位图，一本 25 页就是 800MB。
 * 原来 `original` 只增不减，滚几次之后 Chromium 就在 GC / 换页时停住主线程。
 * 8 页足够覆盖可见窗口 + 前后预取，超过后按最久未使用的顺序释放。
 */
const ORIGINAL_CACHE_LIMIT = 8

/**
 * 增强请求的串行链（模块级）。
 *
 * 一次只跑一个：主进程算图是同步的 CPU 密集处理，并发只会排队 + 加重阻塞。
 * 这条链是**全局**的 —— 两条渲染路径（纵向 / 横向）共用同一个处理槽，
 * 换渲染路径时不会出现「两边各跑一个」。
 */
let enhanceChain: Promise<unknown> = Promise.resolve()

/**
 * 增强结果的「代际」。参数变更 / 换书时 +1。
 *
 * 在飞的任务回来时若代际已经变了，结果直接丢弃：否则旧参数算出来的图会盖到
 * 新参数上（表现是「改成 2x 了，但这一页还是 1x 的图，而且永远不会纠正」）。
 * 这与 REQ-23 预读用的「代际丢弃」是同一招 —— 异步结果只认发起时的那一代。
 */
let enhanceGeneration = 0

/** 「增强失败」的告警按书去重：一本 200 页的漫画在插件坏掉时会失败 200 次。 */
let warnedBookId: string | null = null

/** 增强命令的返回形状（`waifu2x.process` 的 result）。 */
interface EnhanceResult {
  url: string
  width: number
  height: number
  backend: 'algorithm' | 'ai'
  cached: boolean
  /** 插件表示「这张图太大，实际按 1x 处理了」—— 画面仍是增强结果，只是没放大 */
  degraded?: boolean
}

/** 把任务排到串行链尾部；任务本身抛错也不影响后续任务。 */
function enqueueEnhance<T>(task: () => Promise<T>): Promise<T> {
  const run = enhanceChain.then(task, task)
  // 链尾吞掉错误，避免一次失败让整条链进入 rejected 状态（后续任务会被跳过）
  enhanceChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

/** 给 promise 加超时；超时后拒绝（调用方把该页标记成「增强失败」）。 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(t('enhance.timeout', { round: Math.round(ms / 1000) })))
    }, ms)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        window.clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/** 把 unknown 收窄成 EnhanceResult；形状不对（没有 url）返回 null。 */
function readEnhanceResult(result: unknown): EnhanceResult | null {
  if (result === null || typeof result !== 'object') return null
  const record = result as Record<string, unknown>
  if (typeof record.url !== 'string' || record.url.length === 0) return null
  return {
    url: record.url,
    width: typeof record.width === 'number' ? record.width : 0,
    height: typeof record.height === 'number' ? record.height : 0,
    backend: record.backend === 'ai' ? 'ai' : 'algorithm',
    cached: record.cached === true,
    degraded: record.degraded === true
  }
}

/** 失败告警：每本书只打一条。 */
function warnOnce(bookId: string, detail: unknown): void {
  if (warnedBookId === bookId) return
  warnedBookId = bookId
  console.warn('[comicPageSource] 图像增强不可用，已回落原图：', detail)
}

/** 增强结果的键：`bookId::revision#index`。 */
function readyKeyOf(cacheKey: string, index: number): string {
  return `${cacheKey}#${index}`
}

/**
 * 一页增强的结局。
 *
 * 为什么不是一个 `null`：失败的**可恢复性**不一样，而这个区别直接决定「要不要
 * 把这一页钉死成原图」。插件名写错 / 被停用 / 权限被拒，用户去设置页点两下就能修好，
 * 钉死之后他就得重启阅读器；而超时 / 插件抛错 / 数据无效，是这一页（或这一版插件）
 * 本身处理不了，重试只是每页白等一次。
 */
type EnhanceOutcome =
  | { ok: true; value: EnhanceResult }
  | { ok: false; code: PluginErrorCode; error: string }

/**
 * 「重排还有意义」的错误码：插件被停用、权限被拒、插件不存在 —— 本质都是
 * **用户去设置页点两下就能改变的状态**，所以不能把页面钉死。
 *
 * ★ 刻意不写成「哪些码要钉死」的白名单，而是反过来写「哪些码可重试」：
 *   现行六个码是 `not-found / disabled / permission / timeout / threw / invalid`
 *   （types.ts 的类型 + manager.ts 的 invoke 收口，异常一律归 `threw`），
 *   但码集合以后仍可能扩。正向白名单漏一个新码 → 它默认「可重试」，
 *   于是每页每滚一次都白跑一遍 CPU 密集处理；反向写漏一个新码 → 默认「钉死」，
 *   最坏结果是用户重启一次阅读器。**未知错误按不可重试处理**是这里的安全侧。
 *   （这不是为了应对某个具体的改名传闻 —— 现行码值已经核对过源码。）
 */
const RETRYABLE_ENHANCE_CODES: readonly PluginErrorCode[] = [
  'not-found',
  'disabled',
  'permission'
]

/**
 * 把一页原始字节送去 waifu2x 增强。
 *
 * 不抛异常：所有失败都收成 `{ ok: false, code }`，由调用方决定「钉死」还是「留机会」。
 * 增强是**锦上添花**，绝不允许它影响「把这一页显示出来」这条主路径。
 */
async function enhancePage(
  bookId: string,
  data: Uint8Array,
  scale: 1 | 2,
  denoise: 0 | 1 | 2
): Promise<EnhanceOutcome> {
  try {
    const response = await enqueueEnhance(() =>
      withTimeout(
        window.reader.plugins.invoke('waifu2x', 'waifu2x.process', { data, scale, denoise }),
        ENHANCE_TIMEOUT_MS
      )
    )
    if (!response.ok) {
      // 宿主 5s 沙箱超时走的就是这里（`code: 'timeout'`，不是抛异常），必须吃掉
      warnOnce(bookId, `${response.code}: ${response.error}`)
      return { ok: false, code: response.code, error: response.error }
    }
    const parsed = readEnhanceResult(response.result)
    if (parsed === null) {
      warnOnce(bookId, t('enhance.missing-url'))
      return { ok: false, code: 'invalid', error: t('enhance.missing-url') }
    }
    return { ok: true, value: parsed }
  } catch (error) {
    // 只有「IPC 一直不 settle」或插件系统整个不可用才会到这儿（正常超时在 ok:false 里）
    warnOnce(bookId, error)
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, code: 'timeout', error: message }
  }
}

/** 解码一张图拿宽高比（失败回落到兜底比例）。 */
async function decodeAspect(url: string): Promise<number> {
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    // 解码失败也把 URL 交出去，由 <img> 的 onError 兜底展示重试
  }
  return image.naturalWidth > 0 && image.naturalHeight > 0
    ? image.naturalWidth / image.naturalHeight
    : FALLBACK_ASPECT
}

/**
 * 只在增强真正需要字节时，从协议 URL 取一次原图。
 *
 * 页面显示本身完全由 `<img src="lpcomic://...">` 负责；这里取到的字节只用于
 * 「送 waifu2x」和嗅探动图，取完按 BYTES_CACHE_LIMIT 留下少量，供划回来补排增强。
 */
async function fetchPageBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`${t('image.load-failed')}（HTTP ${response.status}）`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

/**
 * 漫画页的加载与缓存（纵向滚动、横向翻页两种渲染路径共用）。
 *
 * ── 两层结构：原图先出，增强后到，到位再换 ──────────────────────────────
 *
 * `load()` 是**同步快路径**：生成 `lpcomic://page/{bookId}/{index}` → 解码拿比例 →
 * 立刻返回原图。增强需要的字节只在开关打开时后台 fetch，不挡显示。
 * 增强在后台排队跑（一张 2x 图约 1 秒），算完写进「增强层」并让 `version` +1，
 * 消费者重新调 `load()` 时就会拿到增强图替换上去。用户永远不为增强等待 ——
 * 若改成「await 增强结果再返回」，每一页都会空等 1 秒，滚动时是一片片空白，
 * 比不增强还难受。
 *
 * 三层缓存各司其职：
 *  - `original`：原图 entry（`lpcomic://`，渲染层只存 URL，不持有字节）；
 *  - `enhanced`：增强 entry（`lpplugin://`）；
 *  - `bytes`：增强用原图字节（仅增强开启时抓，见 BYTES_CACHE_LIMIT）。
 *
 * ── 换图机制为什么不会死循环 ────────────────────────────────────────────
 *
 * 「落地 → `version` +1 → 消费者重取 → `load` 再被调用」本身是一个可能的自激环路：
 * 如果重取时又给同一页排一次增强，就会「算 → +1 → 再算 → 再 +1」无限转。三道闸：
 *  1. `enhanced` / `failed` 都用「`bookId::revision#index`」作键：同一页在本世代
 *     已经算过（成功或失败）就**永不再排**，`load` 也直接查表返回；
 *  2. `bumpReady()` 把同一批落地的多次 `setVersion` **合并成一次**（微/宏任务内去重），
 *     否则一次滚动里连续落地 N 页会触发 N 次整屏重取；
 *  3. 落地时复核 `generation` 与 `cacheKey`：换书 / 改参数后旧结果**丢弃**且**不 bump**。
 *
 * @param bookId 当前书 id —— 换书时两层缓存与整个队列都必须作废
 */
/**
 * 整本书的页尺寸（可空项）。打开时主进程会后台补算，这里只读当前快照。
 *
 * 首次打开时数组里大部分是 null，渲染层仍按 `<img>` 解码；第二次打开时
 * SQLite 已存好，滚动条首屏就能用真实宽高比。网络/数据库失败回落到空数组，
 * 行为与没有这份缓存完全一致。
 */
export function useComicPageSizes(
  bookId: string,
  fileRevision: string
): Array<ComicPageSize | null> | null {
  const [sizes, setSizes] = useState<Array<ComicPageSize | null> | null>(null)
  useEffect(() => {
    let alive = true
    setSizes(null)
    window.reader.pages
      .sizes(bookId)
      .then((next) => {
        if (alive) setSizes(next)
      })
      .catch(() => {
        if (alive) setSizes([])
      })
    return () => {
      alive = false
    }
  }, [bookId, fileRevision])
  return sizes
}

/**
 * 一页一条的取图 / 增强缓存。`pageSizes` 来自 `useComicPageSizes`：
 * 有尺寸就直接算宽高比，不再为了比例把整页解码一遍。
 *
 * @param bookId 当前书 id —— 换书时两层缓存与整个队列都必须作废
 * @param pageSizes 整本书的已知尺寸；null 表示还在查库，空数组表示没有缓存
 * @param fileRevision 书文件身份；文件替换后原图缓存与页尺寸一起换代
 */
export function useComicPageSource(
  bookId: string,
  pageSizes: ReadonlyArray<ComicPageSize | null> | null = null,
  fileRevision = ''
): (index: number) => Promise<PageEntry> {
  const original = useRef(new Map<number, PageEntry>())
  const inflight = useRef(new Map<number, Promise<PageEntry>>())
  /** 增强层：键是 `bookId::revision#index`（见 readyKeyOf / 上面的防环说明） */
  const enhanced = useRef(new Map<string, PageEntry>())
  /** 本世代里增强失败的页：不再重试（参数变了才重新有机会）。键同 enhanced。 */
  const failed = useRef(new Set<string>())
  /** 原图字节：只为补排增强，容量受限 */
  const bytes = useRef(new Map<number, Uint8Array>())
  /** 正在后台抓的增强字节：同一页只发一个 fetch */
  const bytesInflight = useRef(new Map<number, Promise<Uint8Array | null>>())
  /** 待增强队列：index → { 字节, 最后一次被请求的时间戳 } */
  const queue = useRef(new Map<number, { bytes: Uint8Array; at: number }>())
  const draining = useRef(false)
  /** 合并「换图」通知用的定时器（见 bumpReady） */
  const bumpTimer = useRef<number | null>(null)
  /**
   * 当前缓存属于哪一世代（`bookId::revision`）。
   *
   * ★ 用**同步比较**而不是 `useEffect` 里清缓存：子组件的 effect 先于父组件运行，
   * 用 effect 清的话，子组件拿到新 `load` 时读到的仍是上一世代的缓存 —— 参数改了，
   * 画面却还是旧图（而且永远不会自己纠正）。
   */
  const cacheKey = useRef('')
  const mounted = useRef(true)

  /**
   * 原图缓存按 LRU 淘汰。
   *
   * entry 里只有 URL，没有 blob；删掉 Map 引用即可。刚被淘汰的页可能还在
   * `<img src>` 上，但 URL 本身由浏览器持有，不会因为这里 delete 而失效。
   */
  const evictOriginal = useCallback((): void => {
    while (original.current.size > ORIGINAL_CACHE_LIMIT) {
      const oldest = original.current.keys().next()
      if (oldest.done) break
      original.current.delete(oldest.value)
    }
  }, [])

  /**
   * 换图信号。
   *
   * 增强图到位 → +1 → `load` 的函数标识变化 → 消费者 effect 重跑 → 拿到增强 entry。
   * 它和 `enhance.revision`（参数变更）共用同一条失效链路，区别只在「谁清缓存」：
   * revision 清理两层缓存（参数变了，连原图都不必留），version 不清任何缓存
   * （只负责让消费者重取一次）。
   */
  const [version, setVersion] = useState(0)

  /** 参数变更计数：变了就让已渲染页重取（见 store 的 EnhanceState.revision） */
  const revision = useAppStore((state) => state.enhance.revision)

  /**
   * 通知「有增强图落地了」——**合并**同一批落地，只 bump 一次。
   *
   * 为什么不用任务微任务（queueMicrotask）：串行队列里每个结果之间隔着一次真实 IPC
   * （几百毫秒），微任务级合并等于没有合并。真正的「同一批」是「连续几个结果已经就绪、
   * 都在等同一个渲染时机」—— 用 0ms 定时器收口：本宏任务内所有落地共用一次 setVersion。
   * 不合并的后果是一次滚动里连着落地 N 页就触发 N 次整屏重取（每次都让消费者重跑
   * 所有可见页的 effect）。
   */
  const bumpReady = useCallback((): void => {
    if (bumpTimer.current !== null) return
    bumpTimer.current = window.setTimeout(() => {
      bumpTimer.current = null
      if (!mounted.current) return
      setVersion((value) => value + 1)
    }, 0)
  }, [])

  /**
   * 参数变更也要走一次「换图通知」。
   *
   * `load` 的依赖里已经有 `revision`，按理函数标识会变、消费者会自己重取；
   * 但这里仍然显式 bump 一次 —— 它同时是「缓存必须作废」的触发器：
   * bump → 消费者重取 → `load` 发现 `bookId::revision` 变了 → 清两层缓存 + 换代。
   * 若哪一天有人把 `revision` 从依赖里去掉（很容易在重构时发生），这条链路仍然成立。
   *
   * 用 ref 记住上一次的值：首次挂载不该 bump（否则读者一进书就多一轮无意义重取）。
   */
  const revisionSeen = useRef(revision)
  useEffect(() => {
    if (revisionSeen.current === revision) return
    revisionSeen.current = revision
    bumpReady()
  }, [revision, bumpReady])

  /** 记下原图字节（LRU：超限时丢掉最早放进来的那页）。 */
  const rememberBytes = useCallback((index: number, data: Uint8Array): void => {
    bytes.current.delete(index)
    bytes.current.set(index, data)
    while (bytes.current.size > BYTES_CACHE_LIMIT) {
      const oldest = bytes.current.keys().next().value
      if (oldest === undefined || oldest === index) break
      bytes.current.delete(oldest)
    }
  }, [])

  /**
   * 后台增强的调度循环（同一时刻只有一圈在跑）。
   *
   * 每轮取**队列里最近被请求**的一页：用户快速划走时，屏幕上真正停留的那几页
   * 时间戳最新，于是优先被算；已经划过去的不再占用这唯一的一个处理槽。
   */
  const drain = useCallback(async (): Promise<void> => {
    if (draining.current) return
    draining.current = true
    /**
     * 这一圈队列属于哪一世代。
     *
     * 落地时与它比对：不等就说明中途换了书 / 改了参数，结果必须整份丢弃。
     * 增强图是 `lpplugin://`，没有需要渲染层释放的 blob。
     */
    const key = cacheKey.current
    try {
      while (queue.current.size > 0) {
        let targetIndex = -1
        let targetAt = Number.NEGATIVE_INFINITY
        for (const [index, task] of queue.current) {
          if (task.at > targetAt) {
            targetAt = task.at
            targetIndex = index
          }
        }
        if (targetIndex < 0) break
        const task = queue.current.get(targetIndex)
        // 先出队再算：同一页不可能有两个任务同时在跑（「同一页不被算两次」的第二道闸）
        queue.current.delete(targetIndex)
        if (task === undefined) break

        const state = useAppStore.getState().enhance
        if (!state.active || !state.enabled) {
          // 用户中途关掉了增强：清空队列，别再算了
          queue.current.clear()
          break
        }

        // 代际在**发起前**取：结果回来时若已换参数 / 换书，就整份丢弃
        const generation = enhanceGeneration
        const outcome = await enhancePage(bookId, task.bytes, state.scale, state.denoise)
        if (!mounted.current) continue
        if (generation !== enhanceGeneration || cacheKey.current !== key) {
          // 换书 / 改参数：结果作废，**不 bump**
          continue
        }

        if (!outcome.ok) {
          if (!RETRYABLE_ENHANCE_CODES.includes(outcome.code)) {
            // 这一页/这一版插件处理不了（`timeout` / `invalid` / `threw`）：钉死，不再重试。
            // 插件内部抛出的非 PluginHostError 异常由宿主统一归成 `threw`（manager.ts 的
            // invoke 收口），不会穿过 IPC —— 所以「插件炸了」也走这条钉死分支，不是重排。
            // 这里用「非可重试即钉死」的写法，日后新增码不会因为漏配而变成无限重试。
            failed.current.add(readyKeyOf(key, targetIndex))
            bytes.current.delete(targetIndex)
            continue
          }
          // 配置类失败（权限被拒 / 插件被停用 / 插件不存在）：**不钉死、保留字节** ——
          // 用户去设置页授权或启用后，下一次 load 会把它重新排进队列补算。
          // 刻意**不**在这里立即重试：`grant` 会触发插件 reload（运行时 api 重建），
          // 卡在 reload 窗口里重试只会连吃两次 `permission`；等下一次 load / 滚动进视野再试。
          continue
        }

        const originalEntry = original.current.get(targetIndex)
        enhanced.current.set(readyKeyOf(key, targetIndex), {
          url: outcome.value.url,
          /*
           * 尺寸**必须**用插件返回的 width/height，不能用「原宽 × 请求倍率」：
           * 宿主在输出像素超上限时会降级成 1x（`degraded === true`），两者差一倍，
           * 按后者预留尺寸会在换图那一瞬间跳版。缺尺寸时才回落到解码出的原图比例。
           */
          aspect:
            outcome.value.width > 0 && outcome.value.height > 0
              ? outcome.value.width / outcome.value.height
              : (originalEntry?.aspect ?? FALLBACK_ASPECT),
          // 增强结果由插件重新编码，动态图会被冻结成静态 PNG；如实标记，别让徽标撒谎。
          mediaType: 'image/png',
          animated: false
        })
        bytes.current.delete(targetIndex)
        if (originalEntry !== undefined) {
          // 原图 entry 已经没有消费者了（下次 load 会先命中增强层），删掉 Map 引用即可。
          original.current.delete(targetIndex)
        }
        // 通知消费者换图（同一批落地合并成一次）
        bumpReady()
      }
    } finally {
      draining.current = false
    }
  }, [bookId, bumpReady])

  /**
   * 把一页排进后台增强队列（已有结果 / 已失败 / 增强关着 → 直接返回）。
   *
   * 「同一页不会被算两次」的**第一道闸**在这里：键是 `bookId::revision#index`，
   * 本世代已经成功或已经失败的页，无论 `load` 被调多少次都不会再入队。
   * 第二道闸是队列本身就是 Map（同 index 只会有一条，重复请求只刷新时间戳）；
   * 第三道闸是 `drain` 先把任务出队再执行。
   */
  const scheduleEnhance = useCallback(
    (index: number, data: Uint8Array): void => {
      const state = useAppStore.getState().enhance
      if (!state.active || !state.enabled) return
      const key = readyKeyOf(cacheKey.current, index)
      if (failed.current.has(key) || enhanced.current.has(key)) return

      const now = Date.now()
      const queued = queue.current.get(index)
      if (queued !== undefined) {
        // 已经在队列里：只刷新「最近被请求」的时间戳，让它排到前面
        queued.at = now
        return
      }
      queue.current.set(index, { bytes: data, at: now })
      // 超限时挤掉最久没被请求的那页（字节随之释放，它已经划走了）
      while (queue.current.size > ENHANCE_QUEUE_LIMIT) {
        let oldestIndex = -1
        let oldestAt = Number.POSITIVE_INFINITY
        for (const [queuedIndex, task] of queue.current) {
          if (task.at < oldestAt) {
            oldestAt = task.at
            oldestIndex = queuedIndex
          }
        }
        if (oldestIndex < 0 || oldestIndex === index) break
        queue.current.delete(oldestIndex)
      }
      void drain()
    },
    [drain]
  )

  /**
   * 增强开启时，后台把协议 URL 的字节抓回来。
   *
   * 抓取**不挡原图显示**：`load()` 已经先返回协议地址。抓回来后做三件事：
   *  1. 用字节头修正 entry 的 mediaType / animated（关闭增强时没有字节，无法判定动图）；
   *  2. 放进容量受限的 bytes 缓存，供用户划回来时补排增强；
   *  3. 排进增强队列。
   *
   * 同一页只发一个请求；换书 / 改参数后旧结果不写缓存，也不排增强。
   */
  const loadEnhanceBytes = useCallback(
    (index: number, url: string, key: string): void => {
      const cached = bytes.current.get(index)
      if (cached !== undefined) {
        bytes.current.delete(index)
        bytes.current.set(index, cached)
        scheduleEnhance(index, cached)
        return
      }
      if (bytesInflight.current.has(index)) return

      const promise = (async (): Promise<Uint8Array | null> => {
        try {
          const data = await fetchPageBytes(url)
          if (!mounted.current || cacheKey.current !== key) return null
          const state = useAppStore.getState().enhance
          if (!state.active || !state.enabled) return null

          const current = original.current.get(index)
          /*
           * 动图（GIF / 动态 WebP / APNG）**永不送增强**。
           *
           * 增强插件输出的是重新编码的静态 PNG（见 drain 里写死的 `image/png`），
           * 一换上去动画就没了 —— 用户看到的就是「ZIP 里的 GIF 一动不动」。
           * 动图页保留原图，`<img>` 自己循环播放；代价只是这一页不做超分。
           */
          const media = detectComicMedia(data, '')
          if (current !== undefined && current.url === url) {
            if (current.mediaType !== media.mediaType || current.animated !== media.animated) {
              // 同一个 entry 对象被消费者持有，改完字段后 bump 一次让 React 重取。
              current.mediaType = media.mediaType
              current.animated = media.animated
              bumpReady()
            }
          }
          if (media.animated) return data
          rememberBytes(index, data)
          scheduleEnhance(index, data)
          return data
        } catch (error) {
          warnOnce(bookId, error)
          return null
        }
      })()
      bytesInflight.current.set(index, promise)
      promise
        .finally(() => {
          if (bytesInflight.current.get(index) === promise) bytesInflight.current.delete(index)
        })
        .catch(() => undefined)
    },
    [bookId, bumpReady, rememberBytes, scheduleEnhance]
  )

  /*
   * `version` 只参与**函数标识**（它一变消费者就重取），不参与缓存键 ——
   * 增强图到位时缓存必须原样留着，正是它要复用原图缓存里的兄弟页。
   */
  const load = useCallback(
    (index: number): Promise<PageEntry> => {
      const key = `${bookId}::${fileRevision}::${revision}`
      if (cacheKey.current !== key) {
        // 世代切换（换书 / 改参数）：两层缓存都作废，在飞的增强结果也一并丢弃
        enhanceGeneration += 1
        queue.current.clear()
        failed.current.clear()
        bytes.current.clear()
        bytesInflight.current.clear()
        enhanced.current.clear()
        original.current.clear()
        inflight.current.clear()
        cacheKey.current = key
        // 书变了，上一本的「已告警」不再代表这一本
        if (warnedBookId !== null && warnedBookId !== bookId) warnedBookId = null
      }

      // ① 增强层已就绪（键含 `bookId::revision`）：直接给增强图。
      //    这一条同时是「换图」的落点，也是「同一页不会重算」的第一道闸。
      const ready = enhanced.current.get(readyKeyOf(key, index))
      if (ready) return Promise.resolve(ready)

      /*
       * 增强开关**只读一次**，后面的分支全部由它把关。
       *
       * 关掉增强时这里不能有任何额外动作：不抓字节、不入队、更不 invoke ——
       * 行为必须与「没有这个插件」一致（生成 lpcomic URL → decode → entry）。
       */
      const enhanceState = useAppStore.getState().enhance
      const enhanceOn = enhanceState.active && enhanceState.enabled

      // ② 原图已解码过：立刻返回；增强开着时补排一次（用户可能刚划回来）
      const known = pageSizes?.[index]
      const knownAspect = known !== null && known !== undefined && known.width > 0 && known.height > 0
        ? known.width / known.height
        : null
      const cachedOriginal = original.current.get(index)
      if (cachedOriginal) {
        // 预解析尺寸晚到：把旧的 decodeAspect 结果换成真实比例。
        // 函数标识已因 pageSizes 变化，消费者会重取，这里改对象即可。
        if (knownAspect !== null && Math.abs(cachedOriginal.aspect - knownAspect) >= 0.001) {
          cachedOriginal.aspect = knownAspect
        }
        // 刷新 LRU：刚被请求的页要排到最后，淘汰时先丢最久没看的
        original.current.delete(index)
        original.current.set(index, cachedOriginal)
        if (enhanceOn) loadEnhanceBytes(index, cachedOriginal.url, key)
        return Promise.resolve(cachedOriginal)
      }

      const running = inflight.current.get(index)
      if (running) return running

      // ③ 首次取图：直接生成协议地址。有预解析尺寸就不再为宽高比解码整页。
      const promise = (async () => {
        const url = comicPageUrl(bookId, index, fileRevision)
        const aspect = knownAspect ?? await decodeAspect(url)
        const entry: PageEntry = {
          url,
          aspect,
          // 没有字节可嗅探；真实 Content-Type 由主进程按文件头写进协议响应。
          mediaType: 'image/*',
          animated: false
        }

        // 世代已经翻篇（这次解码在途时用户又改了参数）：结果仍然返回给发起方，
        // 但**不写进缓存**，否则会把旧世代的原图当成新世代的。
        if (cacheKey.current === key) {
          original.current.set(index, entry)
          evictOriginal()
          // 只有增强开着才去抓字节；关着时连一份多余的内存都不占
          if (enhanceOn) loadEnhanceBytes(index, url, key)
        }
        return entry
      })()

      inflight.current.set(index, promise)
      const clear = (): void => {
        // 只删自己：世代切换会清空在途表，旧请求落地时不能把新世代的删掉
        if (inflight.current.get(index) === promise) inflight.current.delete(index)
      }
      promise.then(clear, clear)
      return promise
    },
    [bookId, fileRevision, revision, version, pageSizes, evictOriginal, loadEnhanceBytes]
  )

  // 卸载时断开所有缓存引用；协议 URL / 插件 URL 没有需要 revoke 的 blob
  useEffect(() => {
    mounted.current = true
    const originalStore = original.current
    const bytesStore = bytes.current
    const bytesInflightStore = bytesInflight.current
    const queueStore = queue.current
    const enhancedStore = enhanced.current
    const failedStore = failed.current
    return () => {
      mounted.current = false
      if (bumpTimer.current !== null) {
        window.clearTimeout(bumpTimer.current)
        bumpTimer.current = null
      }
      /*
       * 这里只断引用，不 revoke：原图是 `lpcomic://`，增强图是 `lpplugin://`，
       * 都由浏览器 / 宿主协议持有，没有本 document 创建的 blob URL。
       * 仍然 clear() 是为了让 Map 里的几百条 entry 立刻可回收。
       */
      originalStore.clear()
      bytesStore.clear()
      bytesInflightStore.clear()
      enhancedStore.clear()
      failedStore.clear()
      queueStore.clear()
    }
  }, [])

  return load
}
