/**
 * 局域网 Web 访问服务端。
 *
 * 让其他设备用浏览器打开 `http://<局域网 IP>:<端口>/`，看到与桌面端**完全相同**的
 * 界面并能正常读书。桌面端自己的行为一个字节都不变：所有渲染层能力仍走原有 IPC，
 * 这里只是在同源 HTTP 上多开一个入口。
 *
 * 安全默认（与 `main/opds/opdsServer.ts` 同口径）：
 *  - 默认关闭，监听 127.0.0.1；
 *  - 绑定 0.0.0.0 时**必须**有令牌，没有令牌拒绝启动，不把整库裸奔在局域网；
 *  - 令牌比较走 sha256 + timingSafeEqual；Cookie 只放内存里的随机会话 id；
 *  - 登录失败按 IP 指数退避；
 *  - 除 `/login` 与 `/__auth/login` 外所有路由都要先过 Cookie 校验；
 *  - 请求体有上限；`/__ipc/invoke` 的 channel 必须在注册表里；
 *  - `/__lp/*` 一律还原成原始协议 URL 交给既有 handler，不新增取文件逻辑；
 *  - 任何回给浏览器的文字都不带主机绝对路径。
 *
 * 本文件刻意**不 import electron**：所有宿主能力（渲染层产物根、桥脚本路径、协议
 * handler、令牌读写）都由 `main/index.ts` 注入，因此验收脚本能在纯 node 下把它
 * 整个跑起来做真实 HTTP 断言。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { Readable } from 'node:stream'
import type { WebServerStatus } from '../../shared/ipc'
import {
  generateWebToken,
  isWebToken,
  parseCookie,
  safeEqual,
  sessionCookie,
  clearedCookie,
  WEB_COOKIE_NAME,
  WebAuthThrottle,
  WebSessionStore
} from './auth'
import { decodeValue, encodeValue } from './codec'
import { createWebSender, invokeWebChannel, isRegisteredWebChannel, sendWebChannel, UnknownWebChannelError } from './dispatch'
import { WebReadOnlyError } from '../../shared/webReadOnly'
import { bridgeMissingScript, loginPageHtml, rewriteIndexHtml } from './html'
import { webUrlsOf } from './lan'
import type { WebSender } from './ipcRegistry'
import { allowedMethodsOf, isApiRoute, parseWebUrl, type WebRoute } from './routes'
import { scrubHostPaths } from './scrub'
import { contentTypeOf, resolveStaticFile } from './staticFiles'

export interface WebServerSettings {
  enabled: boolean
  port: number
  bind: '127.0.0.1' | '0.0.0.0'
  /** 局域网访问权限：full（默认，可读写）/ readonly（只读查询 + 阅读进度/显示偏好） */
  accessMode: 'full' | 'readonly'
}

export type ProtocolHandler = (request: Request) => Response | Promise<Response>

export interface WebServerDeps {
  settings: () => WebServerSettings
  /** 当前令牌（credentialStore 的 `web:token`）；没有返回 null */
  getToken: () => string | null
  /** 落盘令牌；返回 false 表示系统安全存储不可用 */
  saveToken: (token: string) => boolean
  /** 渲染层产物根（`out/renderer`）；找不到返回 null */
  rendererDir: () => string | null
  /** 浏览器桥脚本（`out/web/bridge.js`）；找不到返回 null */
  bridgeFile: () => string | null
  /** 协议桥：scheme → 既有协议 handler（与 `protocol.handle` 用的是同一个函数） */
  protocols: ReadonlyMap<string, ProtocolHandler>
  now?: () => number
}

/** 请求体上限：整页图片走 base64 已经够大了，再大就不是"读书"而是"搬库" */
export const MAX_BODY_BYTES = 8 * 1024 * 1024
/** 同时在线的浏览器数上限；SSE 是长连接，不设上限等于不设防 */
const MAX_CLIENTS = 32
const HEARTBEAT_MS = 25_000
/** 假 sender 的 id 起点：远离真实 webContents 的自增小整数 */
const WEB_SENDER_ID_BASE = 1_000_000_000

const HOP_BY_HOP_HEADERS = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer'])
/** 只把这几个请求头转给协议 handler：其余（Cookie / Authorization …）不该进协议层 */
const PROTOCOL_REQUEST_HEADERS = ['range', 'if-none-match', 'if-modified-since', 'if-range', 'accept']

interface WebClient {
  id: number
  /** 建这条 SSE 时用的会话 id；`/__ipc/*` 按它把事件送回同一个浏览器 */
  sessionId: string
  response: ServerResponse
  alive: boolean
  heartbeat: NodeJS.Timeout
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `next` 只能是站内路径：挡掉 `//evil` 与 `http://evil` 这类开放重定向。 */
function safeNextPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  if (/[\r\n]/.test(value)) return null
  return value
}

export class WebServer {
  private readonly deps: WebServerDeps
  private readonly now: () => number
  private readonly sessions = new WebSessionStore()
  private readonly throttle = new WebAuthThrottle()
  private readonly clients = new Map<number, WebClient>()
  private server: Server | null = null
  private running = false
  private lastError: string | null = null
  private activePort = 0
  private nextSenderId = WEB_SENDER_ID_BASE
  private pendingStart: Promise<WebServerStatus> | null = null
  private pendingStop: Promise<WebServerStatus> | null = null
  private indexCache: { key: string; html: string } | null = null

  constructor(deps: WebServerDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
  }

  status(redactToken = false): WebServerStatus {
    const settings = this.deps.settings()
    const port = this.running ? this.activePort : settings.port
    return {
      enabled: settings.enabled,
      running: this.running,
      bind: settings.bind,
      port,
      urls: webUrlsOf(settings.bind, port),
      token: redactToken ? null : this.deps.getToken(),
      lastError: this.lastError,
      readOnly: settings.accessMode === 'readonly'
    }
  }

  /** 当前是否只读（IPC 拦截与首帧注入共用）。 */
  private isReadOnly(): boolean {
    return this.deps.settings().accessMode === 'readonly'
  }

  async start(): Promise<WebServerStatus> {
    if (this.running) return this.status()
    // 并发重入（渲染层开关连点、或 settings 同步与显式调用撞在一起）只真正 listen 一次
    if (this.pendingStart !== null) return await this.pendingStart
    const task = this.startInner()
    this.pendingStart = task
    try {
      return await task
    } finally {
      if (this.pendingStart === task) this.pendingStart = null
    }
  }

  private async startInner(): Promise<WebServerStatus> {
    const settings = this.deps.settings()
    if (!settings.enabled) throw new Error('局域网 Web 访问未启用')
    let token = this.deps.getToken()
    if (!isWebToken(token)) {
      // 首次启用或旧版 32 位十六进制令牌：换成 5 位数字并落 credentialStore。
      // 旧令牌不再可用，已登录会话随本次启动一起作废。
      token = generateWebToken()
      this.sessions.clear()
      if (!this.deps.saveToken(token)) {
        this.lastError = 'Web 访问启动失败：无法保存访问令牌（系统安全存储不可用）'
        throw new Error(this.lastError)
      }
    }
    if (settings.bind === '0.0.0.0' && token.length === 0) {
      throw new Error('绑定局域网地址时必须先生成访问令牌')
    }
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        // 兜底也要擦路径：浏览器不该从 500 里读出主机目录
        console.warn('[web] 请求处理失败：', error)
        if (!response.headersSent) {
          response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        }
        response.end(`Web 服务内部错误：${scrubHostPaths(messageOf(error))}`)
      })
    })
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(settings.port, settings.bind)
    }).catch((error: unknown) => {
      this.lastError = `Web 访问启动失败：${messageOf(error)}`
      throw new Error(this.lastError)
    })
    this.server = server
    this.running = true
    // 以真实监听端口为准（端口填 0 时由系统分配，status 不能回 0）
    const address = server.address()
    this.activePort = typeof address === 'object' && address !== null ? address.port : settings.port
    this.lastError = null
    return this.status()
  }

  async stop(): Promise<WebServerStatus> {
    if (this.pendingStart !== null) {
      // 正在启动时被打断：等它落定再关，避免「关掉的是还没 listen 的那个」
      await this.pendingStart.catch(() => undefined)
    }
    if (this.pendingStop !== null) return await this.pendingStop
    const task = this.stopInner()
    this.pendingStop = task
    try {
      return await task
    } finally {
      if (this.pendingStop === task) this.pendingStop = null
    }
  }

  private async stopInner(): Promise<WebServerStatus> {
    const server = this.server
    this.server = null
    this.running = false
    for (const client of this.clients.values()) this.dropClient(client)
    this.clients.clear()
    this.sessions.clear()
    if (server !== null) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    return this.status()
  }

  /**
   * 按设置里的开关启停。
   *
   * **只在装配时（main/index.ts 的 bootstrap）调一次**，主进程没有设置变更监听器 ——
   * 所以渲染层「写 `webServerEnabled` + 立刻调 start()/stop()」的显式调用是唯一
   * 的运行期开关来源，不会被设置同步反过来拉起来。
   * 两边的幂等性由 `start()` / `stop()` 自己的重入保护保证（并发只 listen 一次）。
   */
  async syncFromSettings(): Promise<void> {
    const settings = this.deps.settings()
    if (settings.enabled && !this.running) {
      await this.start().catch((error: unknown) => {
        this.lastError = messageOf(error)
      })
    } else if (!settings.enabled && this.running) {
      await this.stop()
    }
  }

  /** 令牌重新生成：旧会话全部作废，浏览器必须重新登录。 */
  regenerateToken(): string {
    const token = generateWebToken()
    if (!this.deps.saveToken(token)) throw new Error('无法保存访问令牌（系统安全存储不可用）')
    this.sessions.clear()
    return token
  }

  /** 主进程主动推事件：广播给所有浏览器客户端。 */
  broadcast(channel: string, payload: unknown): void {
    for (const client of this.clients.values()) {
      if (!client.alive) continue
      this.writeEvent(client, channel, payload)
    }
  }

  get clientCount(): number {
    return this.clients.size
  }

  /* ───────────────────────── 请求处理 ───────────────────────── */

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parsed = parseWebUrl(request.url)
    if (parsed === null) {
      this.sendText(response, 404, '没有这个资源')
      return
    }
    const route = parsed.route
    const method = request.method ?? 'GET'
    const allowed = allowedMethodsOf(route)
    if (!allowed.includes(method)) {
      response.writeHead(405, { Allow: allowed.join(', '), 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('方法不被允许')
      return
    }

    if (route.kind === 'authLogin') {
      await this.handleAuthLogin(request, response)
      return
    }
    if (route.kind === 'authLogout') {
      this.handleAuthLogout(request, response)
      return
    }
    const authenticated = this.authenticated(request)
    if (route.kind === 'login') {
      if (authenticated) {
        response.writeHead(302, { Location: '/' })
        response.end()
        return
      }
      const next = safeNextPath(new URLSearchParams(parsed.search).get('next'))
      this.sendHtml(response, 200, loginPageHtml({ next }))
      return
    }
    if (!authenticated) {
      if (route.kind === 'protocol') {
        this.sendText(response, 401, '未登录')
        return
      }
      if (isApiRoute(route)) {
        this.sendJson(response, 401, { ok: false, message: '未登录' })
        return
      }
      const next = safeNextPath(request.url)
      response.writeHead(302, { Location: next === null ? '/login' : `/login?next=${encodeURIComponent(next)}` })
      response.end()
      return
    }

    switch (route.kind) {
      case 'index':
        await this.sendIndex(response, method === 'HEAD')
        return
      case 'bridge':
        await this.sendBridge(response, method === 'HEAD')
        return
      case 'static':
        await this.sendStatic(response, route.relativePath, method === 'HEAD')
        return
      case 'protocol':
        await this.sendProtocol(request, response, route, method === 'HEAD')
        return
      case 'ipcInvoke':
        await this.handleIpcInvoke(request, response)
        return
      case 'ipcSend':
        await this.handleIpcSend(request, response)
        return
      case 'ipcEvents':
        this.handleEvents(request, response)
        return
      case 'ipcHealth':
        // 存活探针：桥用它区分「掉线」与「掉登录」。已经过了上面的 Cookie 校验，
        // 所以走到这里就是已登录；body 留空，保持最轻。
        response.writeHead(200, { 'Content-Length': 0, 'Cache-Control': 'no-store' })
        response.end()
        return
    }
  }

  private authenticated(request: IncomingMessage): boolean {
    return this.sessions.has(parseCookie(request.headers.cookie, WEB_COOKIE_NAME), this.now())
  }

  private clientIp(request: IncomingMessage): string {
    return request.socket.remoteAddress ?? 'unknown'
  }

  private async handleAuthLogin(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const ip = this.clientIp(request)
    const throttle = this.throttle.stateOf(ip, this.now())
    if (throttle.blocked) {
      response.writeHead(429, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': String(throttle.retryAfterSec)
      })
      response.end('登录尝试过于频繁，请稍后再试')
      return
    }
    const body = await this.readBody(request)
    if (body === null) {
      this.sendText(response, 413, '请求体过大')
      return
    }
    const fields = this.parseBody(body, request.headers['content-type'])
    const wantsJson = (request.headers['content-type'] ?? '').includes('application/json')
    const token = fields?.['token']
    const current = this.deps.getToken()
    const ok = typeof token === 'string' && current !== null && current.length > 0 && safeEqual(token.trim(), current)
    if (!ok) {
      this.throttle.noteFailure(ip, this.now())
      if (wantsJson) {
        this.sendJson(response, 401, { ok: false, message: '访问令牌不正确' })
      } else {
        this.sendHtml(response, 401, loginPageHtml({ error: '访问令牌不正确', next: safeNextPath(fields?.['next']) }))
      }
      return
    }
    this.throttle.clear(ip)
    const sessionId = this.sessions.create(this.now())
    const next = safeNextPath(fields?.['next']) ?? '/'
    if (wantsJson) {
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': sessionCookie(sessionId),
        'Cache-Control': 'no-store'
      })
      response.end(JSON.stringify({ ok: true }))
      return
    }
    response.writeHead(302, { Location: next, 'Set-Cookie': sessionCookie(sessionId), 'Cache-Control': 'no-store' })
    response.end()
  }

  private handleAuthLogout(request: IncomingMessage, response: ServerResponse): void {
    this.sessions.delete(parseCookie(request.headers.cookie, WEB_COOKIE_NAME))
    const wantsHtml = (request.headers.accept ?? '').includes('text/html')
    if (wantsHtml) {
      response.writeHead(302, { Location: '/login', 'Set-Cookie': clearedCookie(), 'Cache-Control': 'no-store' })
      response.end()
      return
    }
    response.writeHead(204, { 'Set-Cookie': clearedCookie(), 'Cache-Control': 'no-store' })
    response.end()
  }

  private async handleIpcInvoke(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await this.readBody(request)
    if (body === null) {
      this.sendJson(response, 413, { ok: false, message: '请求体过大' })
      return
    }
    const fields = this.parseBody(body, request.headers['content-type'])
    if (fields === null || typeof fields['channel'] !== 'string' || fields['channel'].length === 0) {
      this.sendJson(response, 400, { ok: false, message: '请求体必须是 {channel, args}' })
      return
    }
    const channel = fields['channel']
    if (!isRegisteredWebChannel(channel)) {
      // 不允许借 Web 侧构造任意 channel
      this.sendJson(response, 400, { ok: false, message: `未知通道：${channel}` })
      return
    }
    const rawArgs = fields['args']
    if (rawArgs !== undefined && !Array.isArray(rawArgs)) {
      this.sendJson(response, 400, { ok: false, message: 'args 必须是数组' })
      return
    }
    const args = (rawArgs ?? []).map((item) => decodeValue(item))
    const sender = this.senderFor(request)
    try {
      const value = await invokeWebChannel(channel, args, sender, this.isReadOnly())
      this.sendJson(response, 200, { ok: true, value: encodeValue(value) })
    } catch (error) {
      const status = error instanceof UnknownWebChannelError ? 400 : 200
      const code = error instanceof WebReadOnlyError ? error.code : undefined
      this.sendJson(response, status, {
        ok: false,
        message: scrubHostPaths(messageOf(error)),
        ...(code !== undefined ? { code } : {})
      })
    }
  }

  private async handleIpcSend(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await this.readBody(request)
    if (body === null) {
      this.sendJson(response, 413, { ok: false, message: '请求体过大' })
      return
    }
    const fields = this.parseBody(body, request.headers['content-type'])
    if (fields === null || typeof fields['channel'] !== 'string' || fields['channel'].length === 0) {
      this.sendJson(response, 400, { ok: false, message: '请求体必须是 {channel, args}' })
      return
    }
    const channel = fields['channel']
    if (!isRegisteredWebChannel(channel)) {
      this.sendJson(response, 400, { ok: false, message: `未知通道：${channel}` })
      return
    }
    const rawArgs = fields['args']
    if (rawArgs !== undefined && !Array.isArray(rawArgs)) {
      this.sendJson(response, 400, { ok: false, message: 'args 必须是数组' })
      return
    }
    const args = (rawArgs ?? []).map((item) => decodeValue(item))
    try {
      sendWebChannel(channel, args, this.senderFor(request), this.isReadOnly())
      response.writeHead(204)
      response.end()
    } catch (error) {
      // 对应 ipcRenderer.send 正常是 204；但降级通道必须**显式失败**，不能静默吞掉
      const status = error instanceof UnknownWebChannelError ? 400 : 403
      const code = error instanceof WebReadOnlyError ? error.code : undefined
      this.sendJson(response, status, {
        ok: false,
        message: scrubHostPaths(messageOf(error)),
        ...(code !== undefined ? { code } : {})
      })
    }
  }

  /** 没有 SSE 连接时的 sender：事件没人收（与"窗口已销毁"同义），不缓存。 */
  private senderFor(request: IncomingMessage): WebSender {
    const sessionId = parseCookie(request.headers.cookie, WEB_COOKIE_NAME)
    const client = sessionId === null ? undefined : this.latestClientOf(sessionId)
    if (client !== undefined) return this.senderForClient(client)
    // 该会话没有 SSE 连接（页面还没建好、或连接已断）：事件无处可去，
    // 按「发送方已销毁」处理，与 handler 里 `isDestroyed()` 的语义一致。
    return createWebSender(
      this.nextSenderId++,
      () => {
        /* 没有连接的调用方收不到事件：按已销毁处理 */
      },
      () => false
    )
  }

  /** 同一会话开多个标签页时，事件发给最近建连的那个。 */
  private latestClientOf(sessionId: string): WebClient | undefined {
    let latest: WebClient | undefined
    for (const client of this.clients.values()) {
      if (!client.alive || client.sessionId !== sessionId) continue
      if (latest === undefined || client.id > latest.id) latest = client
    }
    return latest
  }

  private senderForClient(client: WebClient): WebSender {
    return createWebSender(
      client.id,
      (channel, payload) => {
        if (!client.alive) return
        this.writeEvent(client, channel, payload)
      },
      () => client.alive && !client.response.destroyed
    )
  }

  private handleEvents(request: IncomingMessage, response: ServerResponse): void {
    if (this.clients.size >= MAX_CLIENTS) {
      this.sendText(response, 503, '同时在线的浏览器过多')
      return
    }
    const sessionId = parseCookie(request.headers.cookie, WEB_COOKIE_NAME)
    if (sessionId === null) {
      this.sendText(response, 401, '未登录')
      return
    }
    const id = this.nextSenderId++
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    response.write(': connected\n\nretry: 3000\n\n')
    const heartbeat = setInterval(() => {
      if (!response.writableEnded) response.write(': ping\n\n')
    }, HEARTBEAT_MS)
    heartbeat.unref?.()
    const client: WebClient = { id, sessionId, response, alive: true, heartbeat }
    this.clients.set(id, client)
    response.on('close', () => {
      this.dropClient(client)
      this.clients.delete(id)
    })
  }

  private dropClient(client: WebClient): void {
    client.alive = false
    clearInterval(client.heartbeat)
    if (!client.response.writableEnded) client.response.end()
  }

  private writeEvent(client: WebClient, channel: string, payload: unknown): void {
    if (!client.alive || client.response.writableEnded) return
    try {
      const data = JSON.stringify({ channel, payload: encodeValue(payload) })
      client.response.write(`data: ${data}\n\n`)
    } catch (error) {
      // 载荷里有循环引用 / 函数：这条事件发不出去，但连接本身要活着
      console.warn('[web] 事件序列化失败：', channel, error)
    }
  }

  /* ───────────────────────── 响应零件 ───────────────────────── */

  private sendText(response: ServerResponse, status: number, text: string): void {
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(text)
  }

  private sendHtml(response: ServerResponse, status: number, html: string): void {
    response.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(html),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    })
    response.end(html)
  }

  private sendJson(response: ServerResponse, status: number, payload: unknown): void {
    const body = JSON.stringify(payload)
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store'
    })
    response.end(body)
  }

  private async readBody(request: IncomingMessage): Promise<Buffer | null> {
    const declared = Number(request.headers['content-length'] ?? '')
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      size += buffer.length
      if (size > MAX_BODY_BYTES) return null
      chunks.push(buffer)
    }
    return Buffer.concat(chunks)
  }

  private parseBody(body: Buffer, contentType: string | undefined): Record<string, unknown> | null {
    const text = body.toString('utf8')
    const type = (contentType ?? '').toLowerCase()
    if (type.includes('application/x-www-form-urlencoded')) {
      const fields: Record<string, unknown> = {}
      for (const [key, value] of new URLSearchParams(text)) fields[key] = value
      return fields
    }
    try {
      const parsed = JSON.parse(text) as unknown
      return isPlainObject(parsed) ? parsed : null
    } catch {
      // 没带 Content-Type 的表单（某些浏览器 / 手工 curl）：按 urlencoded 再试一次
      if (/^[^=&\s]+=[^&]*/.test(text)) {
        const fields: Record<string, unknown> = {}
        for (const [key, value] of new URLSearchParams(text)) fields[key] = value
        return fields
      }
      return null
    }
  }

  private async sendIndex(response: ServerResponse, headOnly: boolean): Promise<void> {
    const root = this.deps.rendererDir()
    if (root === null) {
      this.lastError = '找不到渲染层产物目录（out/renderer），Web 访问不可用'
      this.sendText(response, 503, 'Web 访问不可用：缺少渲染层产物')
      return
    }
    const file = resolveStaticFile(root, 'index.html')
    if (file === null) {
      this.sendText(response, 404, '没有这个资源')
      return
    }
    const stat = await fsp.stat(file).catch(() => null)
    if (stat === null || !stat.isFile()) {
      this.lastError = '渲染层产物目录里没有 index.html，Web 访问不可用'
      this.sendText(response, 503, 'Web 访问不可用：缺少 index.html')
      return
    }
    const key = `${file}:${stat.size}:${stat.mtimeMs}`
    if (this.indexCache === null || this.indexCache.key !== key) {
      const raw = await fsp.readFile(file, 'utf8')
      this.indexCache = { key, html: rewriteIndexHtml(raw) }
    }
    const html = this.indexCache.html
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(html),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    })
    response.end(headOnly ? undefined : html)
  }

  private async sendBridge(response: ServerResponse, headOnly: boolean): Promise<void> {
    const file = this.deps.bridgeFile()
    if (file === null) {
      // 桥没构建：给一段说明脚本，而不是 500 白屏
      const fallback = bridgeMissingScript()
      response.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': Buffer.byteLength(fallback),
        'Cache-Control': 'no-store'
      })
      response.end(headOnly ? undefined : fallback)
      return
    }
    await this.pipeFile(response, file, headOnly, 'no-store')
  }

  private async sendStatic(response: ServerResponse, relativePath: string, headOnly: boolean): Promise<void> {
    const root = this.deps.rendererDir()
    if (root === null) {
      this.sendText(response, 503, 'Web 访问不可用：缺少渲染层产物')
      return
    }
    const file = resolveStaticFile(root, relativePath)
    if (file === null) {
      this.sendText(response, 404, '没有这个资源')
      return
    }
    await this.pipeFile(response, file, headOnly, 'no-cache')
  }

  private async pipeFile(response: ServerResponse, file: string, headOnly: boolean, cacheControl: string): Promise<void> {
    const stat = await fsp.stat(file).catch(() => null)
    if (stat === null || !stat.isFile()) {
      this.sendText(response, 404, '没有这个资源')
      return
    }
    response.writeHead(200, {
      'Content-Type': contentTypeOf(file),
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff'
    })
    if (headOnly) {
      response.end()
      return
    }
    const stream = createReadStream(file)
    stream.on('error', () => {
      response.destroy()
    })
    response.on('close', () => {
      stream.destroy()
    })
    stream.pipe(response)
  }

  private async sendProtocol(
    request: IncomingMessage,
    response: ServerResponse,
    route: Extract<WebRoute, { kind: 'protocol' }>,
    headOnly: boolean
  ): Promise<void> {
    const handler = this.deps.protocols.get(route.scheme)
    if (handler === undefined) {
      this.sendText(response, 404, '没有这个协议')
      return
    }
    const headers = new Headers()
    for (const name of PROTOCOL_REQUEST_HEADERS) {
      const value = request.headers[name]
      if (typeof value === 'string') headers.set(name, value)
    }
    let web: Response
    try {
      const webRequest = new Request(route.url, { method: headOnly ? 'HEAD' : 'GET', headers })
      web = await handler(webRequest)
    } catch (error) {
      console.warn('[web] 协议桥失败：', route.scheme, error)
      this.sendText(response, 500, '协议读取失败')
      return
    }
    const outgoing: Record<string, string> = {}
    web.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) outgoing[key] = value
    })
    response.writeHead(web.status, outgoing)
    if (headOnly || web.body === null || web.status === 204 || web.status === 304) {
      response.end()
      return
    }
    // 漫画页 / 音频走 Range：必须流式 pipe，不能整包读进内存
    const stream = Readable.fromWeb(web.body as Parameters<typeof Readable.fromWeb>[0])
    stream.on('error', () => {
      response.destroy()
    })
    response.on('close', () => {
      stream.destroy()
    })
    stream.pipe(response)
  }
}
