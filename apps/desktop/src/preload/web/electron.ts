/**
 * `electron` 模块的浏览器替身（构建时由 `vite.web-bridge.config.ts` 的 alias 顶替）。
 *
 * 入口仍然是 `src/preload/index.ts` —— 渲染层与 preload 源码一行不改，
 * 只是把传输层从 Electron IPC 换成同源 HTTP + SSE。
 *
 * ── 与主进程 `main/web/` 的约定（必须两边一致）──────────────────────────
 *
 *   POST /__ipc/invoke   body `{"channel":"<通道>","args":<codec 编码后的数组>}`
 *                        → 200 `{"ok":true,"value":<codec 编码后>}`  = resolve
 *                        → 200 `{"ok":false,"message":"<文本>"}`    = reject(new Error(message))
 *   POST /__ipc/send     body 同上；fire-and-forget，不看响应体
 *   GET  /__ipc/events   SSE，默认事件（不带 `event:` 行），每条
 *                        `data: {"channel":"<通道>","payload":<codec 编码后>}`
 *   GET  /__ipc/health   任意 2xx 即视为已登录（桥用它区分「掉线」与「掉登录」）
 *   GET  /__lp/<scheme>/<原 URL 去掉 scheme:// 的部分>   协议资源（图片 / 音频 / 字体）
 *   401 或 302 → `/login`  = 登录失效
 *
 * 认证走同源 Cookie（`lp_web`）：`fetch` 用 `credentials: 'same-origin'`，
 * `EventSource` 同源自动带 Cookie，`<img src="/__lp/...">` 同源也自动带。
 */

import { IPC } from '../../shared/ipc'
import { decodeValue, encodeValue } from './codec'
import { getGlobals, installDomUrlRewrite, type LpEventSource, type LpResponse } from './dom'
import { rewriteProtocolUrl, rewriteProtocolUrls } from './rewrite'

/** preload 侧的私有事件通道（见 src/preload/index.ts 的同名字面量，主进程不参与） */
const WINDOW_MAXIMIZED_CHANNEL = 'lp:window-maximized'
const WINDOW_FULLSCREEN_CHANNEL = 'lp:window-fullscreen'

/** 浏览器里没有窗口可管：这几个 send 通道直接吞掉，既不发请求也不报错 */
const WINDOW_CONTROL_CHANNELS: ReadonlySet<string> = new Set<string>([
  IPC.windowMinimize,
  IPC.windowToggleMaximize,
  IPC.windowClose,
  IPC.windowSetThemeSource
])

const UNAUTHORIZED_MESSAGE = '登录已失效，请重新登录'

const MAX_STREAM_RETRIES = 8
const RECONNECT_BASE_MS = 1000
const RECONNECT_MAX_MS = 30000

export interface IpcRendererEvent {
  readonly senderId: number
  readonly ports: readonly unknown[]
}

/** 渲染层回调的第一个参数。Electron 给的是 IpcRendererEvent，这里给个最小占位。 */
const EVENT_PLACEHOLDER: IpcRendererEvent = Object.freeze({ senderId: 0, ports: [] })

type Listener = (event: IpcRendererEvent, ...args: unknown[]) => void

/** 与 Electron 的 `ipcRenderer` 同形的最小面：preload 只用到这四个方法。 */
export interface LpIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: Listener): LpIpcRenderer
  removeListener(channel: string, listener: Listener): LpIpcRenderer
}

const listeners = new Map<string, Set<Listener>>()

let source: LpEventSource | null = null
/** 登录失效 / 页面卸载后置位：不再开流、不再重连 */
let stopped = false
let unauthorized = false
let streamErrors = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null

/* ── 事件流 ─────────────────────────────────────────────────────────────── */

function stopEventStream(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (source !== null) {
    try {
      source.close()
    } catch {
      // 已经关了 / 实现不支持，忽略
    }
    source = null
  }
}

function ensureEventStream(): void {
  if (source !== null || stopped) return
  if (listeners.size === 0) return
  const Ctor = getGlobals().EventSource
  if (typeof Ctor !== 'function') {
    console.warn('[lp-web] 当前环境没有 EventSource，主进程事件（扫描 / 下载 / 迁移进度）不可用')
    return
  }
  try {
    const next = new Ctor('/__ipc/events')
    source = next
    next.addEventListener('message', (event) => {
      streamErrors = 0
      dispatchRaw(event.data)
    })
    next.addEventListener('error', () => {
      if (source !== next) return
      source = null
      try {
        next.close()
      } catch {
        // 忽略
      }
      handleStreamDown()
    })
  } catch (error) {
    console.warn('[lp-web] 打开事件流失败：', error)
  }
}

function handleStreamDown(): void {
  if (stopped) return
  streamErrors += 1
  if (streamErrors > MAX_STREAM_RETRIES) {
    stopped = true
    console.warn('[lp-web] 事件流连续失败次数过多，已停止重连（刷新页面可恢复）')
    return
  }
  void probeUnauthorized().then((expired) => {
    if (stopped) return
    if (expired) {
      enterUnauthorized()
      return
    }
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (streamErrors - 1))
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      ensureEventStream()
    }, delay)
  })
}

function dispatchRaw(raw: string): void {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    console.warn('[lp-web] 事件流消息不是合法 JSON，已丢弃')
    return
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const record = parsed as Record<string, unknown>
  const channel = record.channel
  if (typeof channel !== 'string') return

  const payload = rewriteProtocolUrls(decodeValue(record.payload))
  emit(channel, payload)
}

function emit(channel: string, payload: unknown): void {
  const set = listeners.get(channel)
  if (set === undefined) return
  for (const listener of Array.from(set)) {
    try {
      listener(EVENT_PLACEHOLDER, payload)
    } catch (error) {
      console.error(`[lp-web] 事件监听器抛错（${channel}）：`, error)
    }
  }
}

/* ── 认证 ───────────────────────────────────────────────────────────────── */

function isLoginPath(pathname: string): boolean {
  return pathname === '/login' || pathname.startsWith('/login/')
}

function isUnauthorizedResponse(response: LpResponse): boolean {
  if (response.status === 401) return true
  const url = typeof response.url === 'string' ? response.url : ''
  if (url.length === 0) return false
  try {
    return isLoginPath(new URL(url).pathname)
  } catch {
    return false
  }
}

async function probeUnauthorized(): Promise<boolean> {
  try {
    const response = await getGlobals().fetch('/__ipc/health', {
      method: 'GET',
      credentials: 'same-origin'
    })
    return isUnauthorizedResponse(response)
  } catch {
    // 网络层面就不通：当作「掉线」而不是「掉登录」，交给重连退避处理
    return false
  }
}

/** 登录失效：停流、清状态、整页落到登录页。**只跳一次**，不循环重试。 */
function enterUnauthorized(): void {
  if (unauthorized) return
  unauthorized = true
  stopped = true
  stopEventStream()
  listeners.clear()

  const win = getGlobals().window
  if (win === undefined) return
  win.__LP_WEB_UNAUTHORIZED__ = true
  const location = win.location
  if (location === undefined || location === null) return
  if (isLoginPath(location.pathname)) return
  try {
    location.replace('/login')
  } catch {
    // 假环境 / 被 CSP 拦：状态位已经置上，登录页由主进程侧兜
  }
}

/* ── 全屏（浏览器里用 Fullscreen API 顶替）──────────────────────────────── */

async function toggleFullScreen(): Promise<boolean> {
  const doc = getGlobals().document
  if (doc === undefined) return false
  try {
    if (doc.fullscreenElement !== null && doc.fullscreenElement !== undefined) {
      await doc.exitFullscreen()
    } else {
      await doc.documentElement.requestFullscreen()
    }
  } catch (error) {
    console.warn('[lp-web] 全屏切换失败：', error)
  }
  return doc.fullscreenElement !== null && doc.fullscreenElement !== undefined
}

function isFullScreen(): boolean {
  const doc = getGlobals().document
  if (doc === undefined) return false
  return doc.fullscreenElement !== null && doc.fullscreenElement !== undefined
}

/* ── 启动副作用（app 脚本之前执行）───────────────────────────────────────── */

function bootstrap(): void {
  const g = getGlobals()
  const win = g.window
  if (win !== undefined) {
    win.__LP_WEB__ = true
    const onUnload = (): void => {
      stopped = true
      stopEventStream()
    }
    win.addEventListener('pagehide', onUnload)
    win.addEventListener('beforeunload', onUnload)
  }

  const doc = g.document
  if (doc !== undefined && typeof doc.addEventListener === 'function') {
    doc.addEventListener('fullscreenchange', () => {
      emit(WINDOW_FULLSCREEN_CHANNEL, isFullScreen())
    })
  }

  installDomUrlRewrite()
}

bootstrap()

/* ── electron 模块的替身 ────────────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 渲染层可按 `code` 稳定分支的标识（`message` 仍然可读给人看）。
 *
 * 渲染层不该靠匹配中文文案来判分支，所以把「登录失效」与「Web 下不支持该操作」
 * 这两类显式失败抬成机器可读的 code。其余失败（主进程业务错、未注册通道等）
 * 只有 `message`，与 Electron 一致。
 */
export const LP_WEB_ERROR_CODES = {
  /** 401 或被重定向到 /login：会话失效，桥同时停事件流并跳登录页（终态） */
  unauthorized: 'LP_WEB_UNAUTHORIZED',
  /** 主进程降级通道（弹窗 / 重启 / 搬库 / 窗口控制 / 服务启停）回 403 */
  unsupported: 'LP_WEB_UNSUPPORTED',
  /** 请求根本没到主进程（fetch 抛错 / 读 body 时断线）：手机断网、Wi-Fi 掉了 */
  offline: 'LP_WEB_OFFLINE'
} as const

export interface LpWebError extends Error {
  code?: string
  /** 原始异常（仅 `LP_WEB_OFFLINE` 带）：浏览器给的 `TypeError: Failed to fetch` 之类 */
  cause?: unknown
}

function webError(message: string, code?: string): LpWebError {
  const error = new Error(message) as LpWebError
  if (code !== undefined) error.code = code
  return error
}

/**
 * 网络层面的失败：请求没到主进程（`fetch` 抛错，或读 body 时断线）。
 *
 * `message` 保留浏览器原始文案（`Failed to fetch` 之类，英文技术文案），
 * 渲染层要展示人话请按 `code === 'LP_WEB_OFFLINE'` 走自己的文案。
 */
function offlineError(cause: unknown): LpWebError {
  const message = cause instanceof Error && cause.message.length > 0 ? cause.message : '网络不可用'
  const error = webError(message, LP_WEB_ERROR_CODES.offline)
  error.cause = cause
  return error
}

/**
 * 401 的错误对象：优先透出主进程 body 里的 `message`（约定为 `未登录`），
 * 让渲染层现有 try/catch 直接展示同一句文案；body 缺失 / 不是 JSON 时回落到兜底文案。
 */
async function unauthorizedError(response?: LpResponse): Promise<LpWebError> {
  if (response !== undefined) {
    try {
      const parsed: unknown = JSON.parse(await response.text())
      if (isRecord(parsed) && typeof parsed.message === 'string' && parsed.message.length > 0) {
        return webError(parsed.message, LP_WEB_ERROR_CODES.unauthorized)
      }
    } catch {
      // body 为空或不是 JSON：用兜底文案
    }
  }
  return webError(UNAUTHORIZED_MESSAGE, LP_WEB_ERROR_CODES.unauthorized)
}

export const ipcRenderer: LpIpcRenderer = {
  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    if (channel === IPC.windowToggleFullScreen) return toggleFullScreen()
    if (channel === IPC.windowIsFullScreen) return isFullScreen()
    if (unauthorized) throw webError(UNAUTHORIZED_MESSAGE, LP_WEB_ERROR_CODES.unauthorized)

    const body = JSON.stringify({ channel, args: encodeValue(args) })
    let response: LpResponse
    try {
      response = await getGlobals().fetch('/__ipc/invoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body,
        credentials: 'same-origin'
      })
    } catch (error) {
      // 请求根本没发出去 / 连接断了：抬成 LP_WEB_OFFLINE，渲染层好按 code 换文案
      throw offlineError(error)
    }

    if (isUnauthorizedResponse(response)) {
      enterUnauthorized()
      throw await unauthorizedError(response)
    }

    let text: string
    try {
      text = await response.text()
    } catch (error) {
      // 响应头到了但 body 没读完（中途断线）
      throw offlineError(error)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(`IPC 响应不是合法 JSON：${channel}（HTTP ${response.status}）`)
    }
    if (!isRecord(parsed)) throw new Error(`IPC 响应格式错误：${channel}`)

    if (parsed.ok === true) return rewriteProtocolUrls(decodeValue(parsed.value))

    const message = parsed.message
    throw webError(
      typeof message === 'string' && message.length > 0 ? message : `IPC 调用失败：${channel}`,
      response.status === 403 ? LP_WEB_ERROR_CODES.unsupported : undefined
    )
  },

  send(channel: string, ...args: unknown[]): void {
    // 窗口控制在浏览器里没有任何对应物：静默吞掉
    if (WINDOW_CONTROL_CHANNELS.has(channel)) return
    if (unauthorized) return

    const body = JSON.stringify({ channel, args: encodeValue(args) })
    void getGlobals()
      .fetch('/__ipc/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        credentials: 'same-origin'
      })
      .then((response) => {
        if (isUnauthorizedResponse(response)) {
          enterUnauthorized()
          return
        }
        if (!response.ok) {
          console.warn(`[lp-web] send 失败：${channel}（HTTP ${response.status}）`)
        }
      })
      .catch((error: unknown) => {
        console.warn(`[lp-web] send 失败：${channel}`, error)
      })
  },

  on(channel: string, listener: Listener): typeof ipcRenderer {
    if (stopped) return ipcRenderer
    let set = listeners.get(channel)
    if (set === undefined) {
      set = new Set<Listener>()
      listeners.set(channel, set)
    }
    set.add(listener)
    ensureEventStream()
    return ipcRenderer
  },

  removeListener(channel: string, listener: Listener): typeof ipcRenderer {
    const set = listeners.get(channel)
    if (set !== undefined) {
      set.delete(listener)
      if (set.size === 0) listeners.delete(channel)
    }
    return ipcRenderer
  }
}

export const contextBridge = {
  exposeInMainWorld(name: string, api: unknown): void {
    const win = getGlobals().window
    if (win === undefined) throw new Error('Web 桥必须在浏览器窗口里运行')
    win[name] = patchExposedApi(api)
  }
}

/**
 * 只补一处：`coverUrl()` 的返回值。`invoke` 的返回值已经在 `ipcRenderer.invoke` 里
 * 深度改写过，事件载荷同理；`comicPageUrl()` 这种渲染层自己拼的走 DOM 层改写。
 */
function patchExposedApi(api: unknown): unknown {
  if (!isRecord(api)) return api
  const original = api.coverUrl
  if (typeof original === 'function') {
    const fn = original as (bookId: string) => string
    api.coverUrl = (bookId: string): string => rewriteProtocolUrl(String(fn.call(api, bookId)))
  }
  return api
}

export const webUtils = {
  /** 浏览器拿不到磁盘路径。显式抛错，不返回空串 —— 空串会被当成「路径为空的导入」 */
  getPathForFile(_file: File): string {
    throw new Error('Web 访问下不支持拖拽导入文件')
  }
}

// 导出给主进程侧 / 自检用的常量，勿删
export const __LP_WEB_CHANNELS = {
  maximized: WINDOW_MAXIMIZED_CHANNEL,
  fullscreen: WINDOW_FULLSCREEN_CHANNEL
} as const
