/**
 * Web 服务的路由解析（纯函数，零 Electron / 零 node 依赖，验收脚本直接 import）。
 *
 * 只做「URL → 路由描述」，不做鉴权、不读文件、不碰协议 handler —— 那些在
 * webServer.ts 里按路由描述分派。放在这里是为了让 `/__lp/*` 的协议 URL 还原
 * 这类容易写错的规则能被纯 node 断言覆盖。
 *
 * 路由表（全部同源，认证靠 Cookie）：
 *   GET  /                       渲染层 index.html（改写 CSP + 注入 /__bridge.js）
 *   GET  /__bridge.js            浏览器桥
 *   GET  /assets/** 等静态资源    out/renderer 下的产物
 *   POST /__auth/login  {token}  校验通过 → Set-Cookie: lp_web=…; HttpOnly; SameSite=Strict; Path=/
 *   POST /__auth/logout
 *   GET  /login                  未登录时任何页面都 302 到这里
 *   POST /__ipc/invoke  {channel, args}  → 200 {ok:true, value} | 200 {ok:false, message}
 *   POST /__ipc/send    {channel, args}  → 204
 *   GET  /__ipc/events            SSE，每条 `data: {channel, payload}\n\n`
 *   GET  /__ipc/health            存活探针：2xx = 已登录，401 = 登录失效（无 body）
 *   GET|HEAD /__lp/<scheme>/<host><path>?<q>  协议桥（还原成原始协议 URL 再交给既有 handler）
 */

export const WEB_PREFIX = '/__lp/'
export const BRIDGE_PATH = '/__bridge.js'
export const LOGIN_PATH = '/login'
export const AUTH_LOGIN_PATH = '/__auth/login'
export const AUTH_LOGOUT_PATH = '/__auth/logout'
export const IPC_INVOKE_PATH = '/__ipc/invoke'
export const IPC_SEND_PATH = '/__ipc/send'
export const IPC_EVENTS_PATH = '/__ipc/events'
export const IPC_HEALTH_PATH = '/__ipc/health'

export type WebRoute =
  | { kind: 'index' }
  | { kind: 'login' }
  | { kind: 'bridge' }
  | { kind: 'authLogin' }
  | { kind: 'authLogout' }
  | { kind: 'ipcInvoke' }
  | { kind: 'ipcSend' }
  | { kind: 'ipcEvents' }
  | { kind: 'ipcHealth' }
  | { kind: 'protocol'; scheme: string; url: string }
  | { kind: 'static'; relativePath: string }

export interface ParsedWebUrl {
  route: WebRoute
  /** 原始 pathname（仍带百分号编码，未解码） */
  pathname: string
  /** 原始 query（含前导 `?`，没有则为空串） */
  search: string
}

/** 协议名只放行 URL 规范里的 scheme 字符集，避免拼出 `file:` / `data:` 之类的怪东西。 */
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]{0,31}$/

/**
 * 把 `/__lp/<scheme>/<host><path>?<q>` 还原成 `<scheme>://<host><path>?<q>`。
 *
 * **不解码、不规范化、不改大小写**：`%2F`、`..` 之类原样交给既有协议 handler，
 * 由它们已有的字符白名单 / 路径穿越校验去拒 —— Web 桥不许绕过这些校验，
 * 也不许自己长出第二套取文件逻辑。
 *
 * host 的大小写必须**原样**保留：`lpplugin://` 的 host 是插件 id，路径部分更是
 * 磁盘上的真实相对路径。这里只对 scheme 做小写归一（scheme 本身大小写无关），
 * host 与 path 一律按字符串直传，绝不经过 `new URL()` 的 host 归一化。
 */
export function restoreProtocolUrl(pathname: string, search: string): { scheme: string; url: string } | null {
  if (!pathname.startsWith(WEB_PREFIX)) return null
  const rest = pathname.slice(WEB_PREFIX.length)
  const slash = rest.indexOf('/')
  const scheme = (slash < 0 ? rest : rest.slice(0, slash)).toLowerCase()
  if (!SCHEME_PATTERN.test(scheme)) return null
  const afterScheme = slash < 0 ? '' : rest.slice(slash + 1)
  return { scheme, url: `${scheme}://${afterScheme}${search}` }
}

/** 解析请求 URL（`request.url`，形如 `/a/b?c=1`）。永不抛错：畸形 URL 一律按 404 处理。 */
export function parseWebUrl(rawUrl: string | undefined): ParsedWebUrl | null {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return null
  let pathname: string
  let search: string
  try {
    // 只借 URL 做一次拆分；主机名是占位的，路径与 query 保持原样（百分号编码不被解码）
    const url = new URL(rawUrl, 'http://lp.invalid')
    pathname = url.pathname
    search = url.search
  } catch {
    return null
  }
  if (pathname.length === 0) pathname = '/'
  // 只允许站内路径：绝对 URL（http://evil/…）不是本服务该处理的
  if (!rawUrl.startsWith('/')) return null

  const route = routeOf(pathname, search)
  if (route === null) return null
  return { route, pathname, search }
}

function routeOf(pathname: string, search: string): WebRoute | null {
  if (pathname === '/' || pathname === '/index.html') return { kind: 'index' }
  if (pathname === LOGIN_PATH) return { kind: 'login' }
  if (pathname === BRIDGE_PATH) return { kind: 'bridge' }
  if (pathname === AUTH_LOGIN_PATH) return { kind: 'authLogin' }
  if (pathname === AUTH_LOGOUT_PATH) return { kind: 'authLogout' }
  if (pathname === IPC_INVOKE_PATH) return { kind: 'ipcInvoke' }
  if (pathname === IPC_SEND_PATH) return { kind: 'ipcSend' }
  if (pathname === IPC_EVENTS_PATH) return { kind: 'ipcEvents' }
  if (pathname === IPC_HEALTH_PATH) return { kind: 'ipcHealth' }
  if (pathname.startsWith(WEB_PREFIX)) {
    const restored = restoreProtocolUrl(pathname, search)
    if (restored === null) return null
    return { kind: 'protocol', scheme: restored.scheme, url: restored.url }
  }
  // 其余按静态资源处理（是否越界由 staticFiles 判定，解析层不做信任假设）
  if (pathname.endsWith('/')) return null
  return { kind: 'static', relativePath: pathname.slice(1) }
}

/** 各路由允许的 HTTP 方法；不在表里的组合一律 405。 */
export function allowedMethodsOf(route: WebRoute): readonly string[] {
  switch (route.kind) {
    case 'index':
    case 'bridge':
    case 'login':
    case 'static':
    case 'protocol':
      return ['GET', 'HEAD']
    case 'authLogin':
    case 'authLogout':
    case 'ipcInvoke':
    case 'ipcSend':
      return ['POST']
    case 'ipcEvents':
      return ['GET']
    case 'ipcHealth':
      return ['GET', 'HEAD']
  }
}

/** 未登录时该回 302（页面）还是 401（接口 / 协议桥）。 */
export function isApiRoute(route: WebRoute): boolean {
  return (
    route.kind === 'ipcInvoke' ||
    route.kind === 'ipcSend' ||
    route.kind === 'ipcEvents' ||
    route.kind === 'ipcHealth' ||
    route.kind === 'protocol'
  )
}
