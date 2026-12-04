/**
 * 应用锁（B7-T53）。
 *
 * 设计边界（必须和 UI 文案一致）：
 *  - 这是**界面锁**，不是书库加密。数据仍以明文 SQLite / 原文件保存在磁盘上；
 *  - PIN 只存加盐 scrypt 哈希，哈希再交给 CredentialStore（系统安全存储）加密；
 *  - 锁状态只在本进程内存里：应用一退出，下次启动必然重新锁定；
 *  - 忘记 PIN 没有后门。可以在系统里删除 credentials.json 的 app.lock 项，
 *    应用会按「已启用但凭据缺失」降级为未锁定，并要求重新设置。
 *
 * 失败节流：连续 5 次错误锁定 30 秒；之后每再错 5 次，等待时间翻倍，上限 5 分钟。
 * 计数只在内存里，重启应用会清零 —— 对本地应用来说，重启本来就等于有物理访问权，
 * 把计数写盘只会制造「忘了 PIN 又把自己永久锁死」的假安全。
 */

import type { AppLockStatus } from '../../shared/ipc'
import { hashPin, isValidPin, verifyPin } from './pinHash'

const MAX_FAILED_ATTEMPTS = 5
const BASE_LOCKOUT_MS = 30_000
const MAX_LOCKOUT_MS = 5 * 60_000

export interface AppLockSettingsPort {
  get(): { appLockEnabled: boolean }
  patch(patch: { appLockEnabled: boolean }): unknown
}

export interface AppLockCredentialPort {
  getAppLockHash(): string | null
  setAppLockHash(hash: string): boolean
  clearAppLockHash(): boolean
}

export interface AppLockServiceOptions {
  settings: AppLockSettingsPort
  credentials: AppLockCredentialPort
  now?: () => number
}

export class AppLockService {
  private readonly settings: AppLockSettingsPort
  private readonly credentials: AppLockCredentialPort
  private readonly now: () => number
  private locked: boolean
  private failedAttempts = 0
  private lockoutUntil = 0
  private lockoutRound = 0

  constructor(options: AppLockServiceOptions) {
    this.settings = options.settings
    this.credentials = options.credentials
    this.now = options.now ?? (() => Date.now())
    this.locked = this.isEnabled()
    if (this.settings.get().appLockEnabled && !this.hasPin()) {
      console.warn('[app-lock] 设置里启用了应用锁，但系统安全存储里没有 PIN；本次按未锁定处理，需重新设置')
    }
  }

  status(): AppLockStatus {
    const wantsLock = this.settings.get().appLockEnabled
    const configured = this.hasPin()
    const enabled = wantsLock && configured
    if (!enabled) this.locked = false
    const remainingMs = Math.max(0, this.lockoutUntil - this.now())
    return {
      enabled,
      configured,
      locked: enabled && this.locked,
      needsSetup: wantsLock && !configured,
      remainingAttempts: remainingMs > 0 ? 0 : Math.max(0, MAX_FAILED_ATTEMPTS - this.failedAttempts),
      retryAfterMs: remainingMs
    }
  }

  /** 首次设置 PIN；已配置时必须走 change()，避免绕开当前 PIN 直接覆盖。 */
  setup(pin: string): AppLockStatus {
    if (this.hasPin()) throw new Error('应用锁已经设置，请使用「修改 PIN」')
    this.assertPinFormat(pin)
    this.saveHashOrThrow(pin)
    this.settings.patch({ appLockEnabled: true })
    this.locked = false
    this.resetAttempts()
    return this.status()
  }

  /** 修改 PIN：必须先验证当前 PIN。 */
  change(currentPin: string, nextPin: string): AppLockStatus {
    this.assertEnabled()
    this.assertPinFormat(nextPin)
    this.verifyOrThrow(currentPin)
    this.saveHashOrThrow(nextPin)
    this.settings.patch({ appLockEnabled: true })
    this.locked = false
    this.resetAttempts()
    return this.status()
  }

  /** 关闭应用锁：必须先验证当前 PIN，然后删除凭据并关设置。 */
  disable(currentPin: string): AppLockStatus {
    this.assertEnabled()
    this.verifyOrThrow(currentPin)
    if (!this.credentials.clearAppLockHash()) {
      throw new Error('无法清除系统安全存储中的 PIN，请检查磁盘权限后重试')
    }
    this.settings.patch({ appLockEnabled: false })
    this.locked = false
    this.resetAttempts()
    return this.status()
  }

  /** 手动锁定；未启用时是空操作，避免 UI 出现「锁了但一刷新又开」的错觉。 */
  lock(): AppLockStatus {
    if (this.isEnabled()) this.locked = true
    return this.status()
  }

  /** 解锁；未启用时直接返回，不消耗尝试次数。 */
  unlock(pin: string): AppLockStatus {
    if (!this.isEnabled()) {
      this.locked = false
      return this.status()
    }
    if (!this.locked) return this.status()
    this.verifyOrThrow(pin)
    this.locked = false
    this.resetAttempts()
    return this.status()
  }

  private hasPin(): boolean {
    return this.credentials.getAppLockHash() !== null
  }

  private isEnabled(): boolean {
    return this.settings.get().appLockEnabled && this.hasPin()
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) throw new Error('应用锁未启用')
  }

  private assertPinFormat(pin: string): void {
    if (!isValidPin(pin)) throw new Error('PIN 必须是 4–8 位数字')
  }

  private saveHashOrThrow(pin: string): void {
    const saved = this.credentials.setAppLockHash(hashPin(pin))
    if (!saved) throw new Error('系统安全存储不可用，无法保存 PIN')
  }

  /**
   * 统一校验入口：change / disable / unlock 都走这里，错误计数口径一致。
   * 校验失败抛可读错误，成功返回 true（调用方按需重置状态）。
   */
  private verifyOrThrow(pin: string): true {
    const retryAfterMs = this.lockoutUntil - this.now()
    if (retryAfterMs > 0) {
      throw new Error(`尝试次数过多，请 ${Math.ceil(retryAfterMs / 1000)} 秒后再试`)
    }
    if (!isValidPin(pin)) throw new Error('PIN 必须是 4–8 位数字')
    const stored = this.credentials.getAppLockHash()
    if (stored === null) throw new Error('系统安全存储里没有 PIN，请重新设置应用锁')
    if (verifyPin(pin, stored)) {
      this.resetAttempts()
      return true
    }
    this.recordFailure()
    return this.throwCurrentFailure()
  }

  private recordFailure(): void {
    this.failedAttempts += 1
    if (this.failedAttempts < MAX_FAILED_ATTEMPTS) return
    const wait = Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * 2 ** this.lockoutRound)
    this.lockoutUntil = this.now() + wait
    this.lockoutRound += 1
    this.failedAttempts = 0
  }

  private throwCurrentFailure(): never {
    const retryAfterMs = this.lockoutUntil - this.now()
    if (retryAfterMs > 0) {
      throw new Error(`尝试次数过多，请 ${Math.ceil(retryAfterMs / 1000)} 秒后再试`)
    }
    throw new Error(`PIN 错误，还可尝试 ${Math.max(1, MAX_FAILED_ATTEMPTS - this.failedAttempts)} 次`)
  }

  private resetAttempts(): void {
    this.failedAttempts = 0
    this.lockoutUntil = 0
    this.lockoutRound = 0
  }
}
