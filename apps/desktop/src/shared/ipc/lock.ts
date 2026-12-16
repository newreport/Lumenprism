/**
 * B7：应用锁状态。只回状态，永远不回 PIN 或哈希。
 *
 * `enabled` 是「设置想锁 + 系统安全存储里确实有 PIN」的合取；
 * `needsSetup` 表示设置里开着但凭据丢了（换机器 / 删了 credentials.json），
 * 这时不能把用户锁在门外，按未锁定降级并引导重设。
 */
export interface AppLockStatus {
  enabled: boolean
  configured: boolean
  locked: boolean
  needsSetup: boolean
  /** 当前这轮还剩几次尝试；锁定期为 0 */
  remainingAttempts: number
  /** 还要等多久才能再试；0 = 可以立即尝试 */
  retryAfterMs: number
}
