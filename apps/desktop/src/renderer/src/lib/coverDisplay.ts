/**
 * 书架封面的显示清晰度偏好（纯渲染层，存在 localStorage）。
 *
 * 为什么要第二档：原始封面是扫描时抽出来的 400px JPEG，一张 80–150KB；
 * 书架同时铺几百张时，仅**解码后位图**就要几百 MB。切网格/列表会把整批卡片
 * 重挂载，图片重新解码，用户感知就是「切换显示模式很卡」。
 *
 * 主进程 `lpcover://` 按这里的参数生成并缓存一档更小的 JPEG：
 *  - `maxWidth`：显示宽度上限（px），默认 320；
 *  - `maxKb`：单张体积上限（KB），默认 80。
 * 两个参数都随 URL query 走，协议侧按 `${id}_${w}_${kb}.jpg` 落盘缓存，
 * 第二次请求直接读文件，不再重编码。
 */

const KEY_WIDTH = 'lumenprism.cover.maxWidth'
const KEY_KB = 'lumenprism.cover.maxKb'

export const COVER_WIDTH_MIN = 160
export const COVER_WIDTH_MAX = 480
export const COVER_WIDTH_DEFAULT = 320
export const COVER_KB_MIN = 30
export const COVER_KB_MAX = 300
export const COVER_KB_DEFAULT = 80

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return fallback
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(max, Math.max(min, parsed))
  } catch {
    return fallback
  }
}

export interface CoverDisplayPrefs {
  maxWidth: number
  maxKb: number
}

/**
 * 进程内缓存。
 *
 * 书脊视图一屏要算几百本、4200 本的库一次铺开更多；每本都读两次
 * localStorage 是同步 IO，滚动/切视图时会直接压在渲染线程上。
 * 偏好只在本窗口改，保存时顺手更新缓存即可。
 */
let cachedPrefs: CoverDisplayPrefs | null = null

export function loadCoverDisplayPrefs(): CoverDisplayPrefs {
  if (cachedPrefs !== null) return cachedPrefs
  cachedPrefs = {
    maxWidth: readNumber(KEY_WIDTH, COVER_WIDTH_DEFAULT, COVER_WIDTH_MIN, COVER_WIDTH_MAX),
    maxKb: readNumber(KEY_KB, COVER_KB_DEFAULT, COVER_KB_MIN, COVER_KB_MAX)
  }
  return cachedPrefs
}

export function saveCoverDisplayPrefs(patch: Partial<CoverDisplayPrefs>): CoverDisplayPrefs {
  const current = loadCoverDisplayPrefs()
  const next: CoverDisplayPrefs = {
    maxWidth: Math.min(
      COVER_WIDTH_MAX,
      Math.max(COVER_WIDTH_MIN, patch.maxWidth ?? current.maxWidth)
    ),
    maxKb: Math.min(COVER_KB_MAX, Math.max(COVER_KB_MIN, patch.maxKb ?? current.maxKb))
  }
  try {
    window.localStorage.setItem(KEY_WIDTH, String(next.maxWidth))
    window.localStorage.setItem(KEY_KB, String(next.maxKb))
  } catch {
    // 存不下就只对本次会话生效，不影响阅读
  }
  cachedPrefs = next
  return next
}

/**
 * 给 `coverUrl` 附加显示档参数。
 *
 * `revision` 用来在封面重新抽取后破坏 HTTP 缓存（`?v=timestamp`），
 * 与清晰度参数合并时不能覆盖掉对方的 `?`。
 */
export function coverSrcWithDisplay(base: string, revision?: number): string {
  const { maxWidth, maxKb } = loadCoverDisplayPrefs()
  const params = new URLSearchParams({ w: String(maxWidth), kb: String(maxKb) })
  if (revision !== undefined) params.set('v', String(revision))
  return `${base}${base.includes('?') ? '&' : '?'}${params.toString()}`
}
