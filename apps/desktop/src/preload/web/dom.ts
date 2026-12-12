/**
 * 浏览器运行时的最小类型面 + DOM 层的协议 URL 改写。
 *
 * 为什么自己声明类型：这些文件被 `tsconfig.node.json`（`lib: ES2023` + `types: node`，
 * **没有 DOM lib**）一起类型检查，而 `/// <reference lib="dom" />` 会把 DOM lib 灌进
 * 整个 program，实测会让 `main/index.ts` 的两处 `fetch(Uint8Array)` 报错。所以这里
 * 只声明用得到的最小形状，全部通过 `globalThis` 惰性取值 —— 自检脚本在 Node 里
 * 塞假全局也能跑。
 */

import { rewriteProtocolUrl } from './rewrite'

/* ── 最小类型面 ─────────────────────────────────────────────────────────── */

export interface LpFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  credentials?: 'same-origin' | 'include' | 'omit'
  redirect?: 'follow' | 'error' | 'manual'
  signal?: unknown
}

export interface LpResponse {
  readonly ok: boolean
  readonly status: number
  readonly url: string
  readonly redirected: boolean
  text(): Promise<string>
}

export type LpFetch = (input: string, init?: LpFetchInit) => Promise<LpResponse>

export interface LpMessageEvent {
  readonly data: string
}

export interface LpEventSource {
  readonly readyState: number
  addEventListener(type: string, listener: (event: LpMessageEvent) => void): void
  close(): void
}

export type LpEventSourceCtor = new (url: string) => LpEventSource

export interface LpFullscreenElement {
  requestFullscreen(): Promise<void>
  /**
   * 渲染层 `applyLocale()` 会把当前语言同步到 `<html lang>` / `<html data-locale>`，
   * 桥按它挑离线文案（桥自己不带语言包，见 `electron.ts` 的 `currentLocale()`）。
   */
  readonly lang?: string
  readonly dataset?: Record<string, string | undefined>
}

export interface LpDocument {
  readonly fullscreenElement: unknown
  readonly documentElement: LpFullscreenElement
  exitFullscreen(): Promise<void>
  /**
   * 监听器收事件对象，`options` 原样透传给宿主。
   *
   * 桥要用**捕获阶段**（`true`）监听 `error`：`<img>` / `<audio>` 的加载失败事件
   * 不冒泡，只在捕获阶段才拿得到。
   */
  addEventListener(type: string, listener: (event?: unknown) => void, options?: unknown): void
  removeEventListener(type: string, listener: (event?: unknown) => void): void
}

export interface LpLocation {
  href: string
  pathname: string
  replace(url: string): void
}

export interface LpWindow {
  location: LpLocation
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
  [key: string]: unknown
}

export interface LpGlobals {
  window?: LpWindow
  document?: LpDocument
  fetch: LpFetch
  EventSource?: LpEventSourceCtor
  [key: string]: unknown
}

/** 取全局对象本身（不是快照）：每次调用都重新读属性，自检脚本可以中途替换假实现。 */
export function getGlobals(): LpGlobals {
  return globalThis as unknown as LpGlobals
}

/* ── DOM 层的协议 URL 改写 ──────────────────────────────────────────────── */

/**
 * 渲染层有一类协议 URL **不经过 IPC 边界**：`shared/ipc.ts` 的 `comicPageUrl()` 是纯函数，
 * 渲染层直接 import 后自己拼 `lpcomic://page/{bookId}/{index}?v={revision}` 塞进
 * `<img src>` 和 `fetch()`。桥拦不到，只能在 DOM 层兜底。
 *
 * 覆盖点（全部在 app 脚本之前执行）：
 *  - `HTMLImageElement` / `HTMLMediaElement` / `HTMLSourceElement` 的 `src` 访问器
 *    （覆盖 `image.src = url`、`new Image(url)`、`<audio src>`）
 *  - `Element.prototype.setAttribute`（React 就是走它设 `src` 的），**且只对 URL 型属性名**
 *  - `window.fetch` / `XMLHttpRequest.prototype.open`（`fetchPageBytes` / OCR 预览取字节）
 *
 * 介入条件永远是「字符串以 `lp*://` 开头」；`setAttribute` 再叠加一层属性名白名单，
 * `data-*` / `class` / `aria-*` 不会被碰。拿不到全局就整体跳过（Node 自检）。
 */
export function installDomUrlRewrite(): void {
  const g = getGlobals() as unknown as Record<string, unknown>
  patchSrcAccessor(g.HTMLImageElement)
  patchSrcAccessor(g.HTMLMediaElement)
  patchSrcAccessor(g.HTMLSourceElement)
  patchSetAttribute(g.Element)
  patchFetch(g)
  patchXhrOpen(g.XMLHttpRequest)
}

function patchSrcAccessor(ctor: unknown): void {
  if (typeof ctor !== 'function') return
  const proto = (ctor as { prototype?: object }).prototype
  if (proto === undefined || proto === null) return

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'src')
  if (descriptor === undefined) return
  const originalGet = descriptor.get
  const originalSet = descriptor.set
  if (typeof originalSet !== 'function' || descriptor.configurable !== true) return

  Object.defineProperty(proto, 'src', {
    configurable: true,
    enumerable: descriptor.enumerable === true,
    get: originalGet,
    set(this: unknown, value: unknown): void {
      originalSet.call(this, typeof value === 'string' ? rewriteProtocolUrl(value) : value)
    }
  })
}

/**
 * `setAttribute` 只对**会承载 URL 的属性名**介入。
 *
 * 早期版本是「任何属性、只要值命中协议头就改」，实测会把 `data-*` / `class` /
 * `aria-*` 里恰好以 `lp*://` 开头的字符串也改掉 —— 那是误改。属性名白名单（比较前
 * 统一小写）覆盖 HTML 规范里所有 URL 型属性；渲染层实测只用到 `src`。
 *
 * `setAttributeNS`（React 设 SVG `xlink:href` 走它）**没有打补丁**：渲染层全仓
 * grep 无 `xlinkHref` / `xlink:href` / `setAttributeNS`，协议 URL 也不会进 SVG。
 */
const URL_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set<string>([
  'src',
  'href',
  'srcset',
  'poster',
  'data',
  'action',
  'formaction',
  'cite',
  'longdesc',
  'background',
  'manifest',
  'profile',
  'usemap',
  'xlink:href'
])

function patchSetAttribute(ctor: unknown): void {
  if (typeof ctor !== 'function') return
  const proto = (ctor as { prototype?: { setAttribute?: unknown } }).prototype
  if (proto === undefined || proto === null) return
  const original = proto.setAttribute
  if (typeof original !== 'function') return

  const fn = original as (name: string, value: string) => void
  proto.setAttribute = function patchedSetAttribute(this: unknown, name: string, value: string): void {
    const next =
      typeof value === 'string' && URL_ATTRIBUTE_NAMES.has(String(name).toLowerCase())
        ? rewriteProtocolUrl(value)
        : value
    fn.call(this, name, next)
  }
}

function patchFetch(g: Record<string, unknown>): void {
  const original = g.fetch
  if (typeof original !== 'function') return
  const fn = original as (input: unknown, init?: unknown) => unknown

  g.fetch = function patchedFetch(this: unknown, input: unknown, init?: unknown): unknown {
    const next = typeof input === 'string' ? rewriteProtocolUrl(input) : input
    return fn.call(g, next, init)
  }
}

function patchXhrOpen(ctor: unknown): void {
  if (typeof ctor !== 'function') return
  const proto = (ctor as { prototype?: { open?: unknown } }).prototype
  if (proto === undefined || proto === null) return
  const original = proto.open
  if (typeof original !== 'function') return

  const fn = original as (...args: unknown[]) => void
  proto.open = function patchedOpen(this: unknown, ...args: unknown[]): void {
    const next = args.slice()
    if (typeof next[1] === 'string') next[1] = rewriteProtocolUrl(next[1])
    fn.apply(this, next)
  }
}
