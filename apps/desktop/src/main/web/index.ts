/**
 * 局域网 Web 访问（主进程侧）对外的公共面。
 *
 * 分层：
 *  - 纯模块（验收脚本可在纯 node 下 import）：routes / codec / auth / html /
 *    staticFiles / lan / ipcRegistry / dispatch / scrub / webServer
 *  - Electron 依赖：ipcCapture（只包住装配时的注册调用）
 *
 * 桥侧 agent 需要照抄的约定写在 `codec.ts` 与 `routes.ts` 的文件头注释里。
 */

export { WebServer, MAX_BODY_BYTES } from './webServer'
export type { WebServerDeps, WebServerSettings, ProtocolHandler } from './webServer'
export { encodeValue, decodeValue, RESERVED_WIRE_TAGS } from './codec'
export {
  parseWebUrl,
  restoreProtocolUrl,
  allowedMethodsOf,
  isApiRoute,
  WEB_PREFIX,
  BRIDGE_PATH,
  LOGIN_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  IPC_INVOKE_PATH,
  IPC_SEND_PATH,
  IPC_EVENTS_PATH,
  IPC_HEALTH_PATH
} from './routes'
export type { WebRoute, ParsedWebUrl } from './routes'
export {
  WEB_COOKIE_NAME,
  WEB_TOKEN_CREDENTIAL_ID,
  WEB_TOKEN_DIGITS,
  WEB_TOKEN_BYTES,
  WEB_SESSION_TTL_MS,
  generateWebToken,
  isWebToken,
  generateSessionId,
  safeEqual,
  parseCookie,
  sessionCookie,
  clearedCookie,
  WebAuthThrottle,
  WebSessionStore
} from './auth'
export { WEB_CSP, BRIDGE_TAG, rewriteIndexHtml, rewriteCsp, injectBridge, loginPageHtml, bridgeMissingScript } from './html'
export { resolveStaticFile, contentTypeOf } from './staticFiles'
export { lanIpv4List, webUrlsOf } from './lan'
export {
  recordWebIpcRegistration,
  getWebIpcRegistration,
  hasWebIpcChannel,
  listWebIpcChannels,
  clearWebIpcRegistry
} from './ipcRegistry'
export type { WebIpcEvent, WebIpcListener, WebIpcRegistration, WebSender } from './ipcRegistry'
export {
  WEB_UNSUPPORTED_CHANNELS,
  WEB_UNSUPPORTED_MESSAGE,
  UnknownWebChannelError,
  createWebSender,
  invokeWebChannel,
  sendWebChannel,
  isRegisteredWebChannel
} from './dispatch'
export { scrubHostPaths } from './scrub'
export { captureIpcMainRegistrations } from './ipcCapture'
