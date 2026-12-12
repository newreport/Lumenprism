/**
 * Web 访问的认证零件（纯 node，无 Electron，验收脚本直接 import）。
 *
 * 口径与 `main/opds/opdsServer.ts` 一致：
 *  - 令牌比较走 sha256 + `timingSafeEqual`（定长比较，不泄漏前缀）；
 *  - 同一 IP 连续失败按指数退避（30s 起，封顶 15min），成功一次清零；
 *  - 令牌**不进设置**，只放 credentialStore（key `web:token`）；
 *  - Cookie 里放的是随机会话 id，不是令牌本身 —— 会话表只在内存，带过期。
 */

import { createHash, randomInt, randomBytes, timingSafeEqual } from 'node:crypto'

export const WEB_COOKIE_NAME = 'lp_web'
export const WEB_TOKEN_CREDENTIAL_ID = 'web:token'
/** 局域网令牌位数：5 位数字，面板上直接抄给手机输入。 */
export const WEB_TOKEN_DIGITS = 5
/** 会话 id 用 16 字节随机；与 5 位数字令牌分开。 */
export const WEB_TOKEN_BYTES = 16
export const WEB_SESSION_TTL_MS = 12 * 60 * 60_000
const AUTH_BACKOFF_BASE_MS = 30_000
const AUTH_BACKOFF_MAX_MS = 15 * 60_000

/** 5 位数字，保留前导 0（`randomInt(0, 100000)` 的字符串形式）。 */
export function generateWebToken(): string {
  return String(randomInt(0, 10 ** WEB_TOKEN_DIGITS)).padStart(WEB_TOKEN_DIGITS, '0')
}

/** 旧版 32 位十六进制令牌在启动时会自动换成 5 位数字。 */
export function isWebToken(value: string | null): value is string {
  return value !== null && new RegExp(`^[0-9]{${String(WEB_TOKEN_DIGITS)}}$`).test(value)
}

export function generateSessionId(): string {
  return randomBytes(WEB_TOKEN_BYTES).toString('hex')
}

/** 定长比较：两边都先 sha256，避免按字符比较时通过响应时间泄漏前缀。 */
export function safeEqual(left: string, right: string): boolean {
  const a = createHash('sha256').update(left, 'utf8').digest()
  const b = createHash('sha256').update(right, 'utf8').digest()
  return timingSafeEqual(a, b)
}

export interface AuthThrottleState {
  blocked: boolean
  retryAfterSec: number
}

/** 登录失败的按 IP 指数退避。 */
export class WebAuthThrottle {
  private readonly failures = new Map<string, { count: number; until: number }>()

  stateOf(ip: string, now = Date.now()): AuthThrottleState {
    const entry = this.failures.get(ip)
    if (entry === undefined) return { blocked: false, retryAfterSec: 0 }
    const remaining = entry.until - now
    return remaining > 0
      ? { blocked: true, retryAfterSec: Math.ceil(remaining / 1000) }
      : { blocked: false, retryAfterSec: 0 }
  }

  noteFailure(ip: string, now = Date.now()): void {
    const count = (this.failures.get(ip)?.count ?? 0) + 1
    const delay = Math.min(AUTH_BACKOFF_MAX_MS, AUTH_BACKOFF_BASE_MS * 2 ** Math.min(10, count - 1))
    this.failures.set(ip, { count, until: now + delay })
  }

  clear(ip: string): void {
    this.failures.delete(ip)
  }

  /** 清理长期不活跃的条目，避免 Map 无限长。 */
  prune(now = Date.now()): void {
    for (const [ip, entry] of this.failures) {
      if (entry.until < now) this.failures.delete(ip)
    }
  }
}

/** 内存会话表：Cookie 只带随机会话 id，令牌本身永不落到浏览器。 */
export class WebSessionStore {
  private readonly sessions = new Map<string, number>()

  create(now = Date.now()): string {
    this.prune(now)
    const id = generateSessionId()
    this.sessions.set(id, now + WEB_SESSION_TTL_MS)
    return id
  }

  has(id: string | null, now = Date.now()): boolean {
    if (id === null || id.length === 0) return false
    const expiresAt = this.sessions.get(id)
    if (expiresAt === undefined) return false
    if (expiresAt <= now) {
      this.sessions.delete(id)
      return false
    }
    return true
  }

  delete(id: string | null): void {
    if (id !== null) this.sessions.delete(id)
  }

  /** 令牌重新生成后调用：旧会话全部作废。 */
  clear(): void {
    this.sessions.clear()
  }

  prune(now = Date.now()): void {
    for (const [id, expiresAt] of this.sessions) {
      if (expiresAt <= now) this.sessions.delete(id)
    }
  }

  get size(): number {
    return this.sessions.size
  }
}

export function parseCookie(header: string | undefined, name: string): string | null {
  if (header === undefined || header.length === 0) return null
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    if (key !== name) continue
    const value = part.slice(index + 1).trim()
    if (value.length === 0) return null
    try {
      return decodeURIComponent(value)
    } catch {
      return null
    }
  }
  return null
}

/**
 * `Set-Cookie` 的值。
 *
 * 故意不带 `Secure`：局域网访问走的是明文 http，带上 Secure 浏览器会直接丢掉
 * Cookie，用户表现为「登录成功又跳回登录页」。`HttpOnly` + `SameSite=Strict` 保留。
 */
export function sessionCookie(sessionId: string): string {
  const maxAge = Math.floor(WEB_SESSION_TTL_MS / 1000)
  return `${WEB_COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`
}

export function clearedCookie(): string {
  return `${WEB_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
}
