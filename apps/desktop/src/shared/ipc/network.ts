export interface OpdsServerStatus {
  enabled: boolean
  running: boolean
  bind: '127.0.0.1' | '0.0.0.0'
  port: number
  url: string
  requireAuth: boolean
  hasPassword: boolean
  bookCount: number
  lastError: string | null
}

/**
 * 局域网 Web 访问的状态。
 *
 * `token` 只给本机窗口看：Web 请求到达这条通道时一律返回 null（见 main/ipc/web.ts），
 * 否则任何已登录的浏览器都能把令牌读走、再去冒充别的设备。
 */
export interface WebServerStatus {
  enabled: boolean
  running: boolean
  bind: '127.0.0.1' | '0.0.0.0'
  port: number
  /** 127.0.0.1 时给 http://127.0.0.1:<port>/；0.0.0.0 时给本机所有 IPv4 局域网地址 */
  urls: string[]
  /** 当前令牌；仅本机窗口可读 */
  token: string | null
  lastError: string | null
  /**
   * 当前是否只读模式（webAccessMode === 'readonly'）。
   * 本机窗口与 Web 客户端都可读：Web 端据此隐藏/禁用写操作并显示徽标。
   */
  readOnly: boolean
}
