/**
 * 应用锁 PIN 的哈希与校验（主进程专用）。
 *
 * PIN 本身**绝不落盘**：只保存 `v1$<salt>$<scrypt hash>`，外层再由
 * CredentialStore 交给系统安全存储（DPAPI / Keychain / libsecret）加密。
 * 这样即使 credentials.json 被复制走，换一台机器也解不开。
 *
 * 4–8 位纯数字是「应用锁」而不是「磁盘加密」：它挡的是别人顺手点开界面，
 * 不承诺抵抗拿到磁盘镜像后的离线暴力破解；UI 必须把这条说清楚。
 */

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const PIN_MIN_LENGTH = 4
export const PIN_MAX_LENGTH = 8
const PIN_VERSION = 'v1'
const SALT_BYTES = 16
const HASH_BYTES = 32

/** 只接受 4–8 位 ASCII 数字；不接受空格、全角数字或符号。 */
export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^[0-9]{4,8}$/.test(pin)
}

/** 生成一条可落盘的 PIN 哈希；同一 PIN 每次的 salt 不同。 */
export function hashPin(pin: string): string {
  if (!isValidPin(pin)) throw new Error('PIN 必须是 4–8 位数字')
  const salt = randomBytes(SALT_BYTES)
  const hash = scryptSync(pin, salt, HASH_BYTES)
  return `${PIN_VERSION}$${salt.toString('base64')}$${hash.toString('base64')}`
}

/**
 * 校验 PIN。格式不对、版本不认识、base64 损坏一律返回 false，
 * 不抛异常 —— 调用方只需要知道「这次输错了」。
 */
export function verifyPin(pin: string, stored: string | null): boolean {
  if (!isValidPin(pin) || stored === null) return false
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== PIN_VERSION) return false
  try {
    const salt = Buffer.from(parts[1] ?? '', 'base64')
    const expected = Buffer.from(parts[2] ?? '', 'base64')
    if (salt.length !== SALT_BYTES || expected.length !== HASH_BYTES) return false
    const actual = scryptSync(pin, salt, expected.length)
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
