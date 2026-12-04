/**
 * B7-T53：应用锁的哈希、校验与失败节流。
 *
 * 不启动 Electron：CredentialStore 的 safeStorage 加密在 verify:app-lock 里不覆盖
 * （它依赖系统凭据设施），这里用内存凭据端口验证「PIN 只存哈希、连续错误锁定、
 * 换 PIN / 关闭 / 丢失凭据降级」这些行为。真实 Electron 下的锁屏与 IPC 由 qa:app-lock 覆盖。
 */

import {
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  hashPin,
  isValidPin,
  verifyPin
} from '../apps/desktop/src/main/security/pinHash'
import { AppLockService } from '../apps/desktop/src/main/security/appLockService'
import { pickSettingsPatch } from '../apps/desktop/src/main/store/settingsPatch'

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function expectThrow(name: string, fn: () => unknown, includes: string): void {
  try {
    fn()
    check(name, false, '没有抛错')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    check(name, message.includes(includes), message)
  }
}

console.log('[verify-app-lock] PIN 格式')
check('4 位数字合法', isValidPin('1234'))
check('8 位数字合法', isValidPin('12345678'))
check('3 位数字非法', !isValidPin('123'))
check('9 位数字非法', !isValidPin('123456789'))
check('字母非法', !isValidPin('12a4'))
check('全角数字非法', !isValidPin('１２３４'))
check('空串非法', !isValidPin(''))
check('常量区间与规则一致', PIN_MIN_LENGTH === 4 && PIN_MAX_LENGTH === 8)

console.log('[verify-app-lock] 哈希')
const first = hashPin('1234')
const second = hashPin('1234')
check('哈希带 v1 前缀', first.startsWith('v1$'))
check('同一 PIN 两次哈希不同（随机盐）', first !== second)
check('正确 PIN 可校验', verifyPin('1234', first))
check('错误 PIN 不可校验', !verifyPin('4321', first))
check('损坏哈希不可校验', !verifyPin('1234', 'v1$bad'))
check(
  '哈希长度异常不可校验',
  !verifyPin(
    '1234',
    `v1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(8).toString('base64')}`
  )
)
check(
  '盐长度异常不可校验',
  !verifyPin(
    '1234',
    `v1$${Buffer.alloc(8).toString('base64')}$${Buffer.alloc(32).toString('base64')}`
  )
)
check('空哈希不可校验', !verifyPin('1234', null))
check('哈希里不含 PIN 明文', !first.includes('1234'))
check(
  '通用 settings:set 不能改 appLockEnabled（必须验 PIN）',
  !('appLockEnabled' in pickSettingsPatch({ appLockEnabled: true }))
)

/** 内存版设置 / 凭据端口，模拟主进程的真实依赖。 */
function makeHarness(
  options: { enabled?: boolean; hash?: string | null; clearFails?: boolean; now?: () => number } = {}
) {
  let enabled = options.enabled ?? false
  let hash = options.hash ?? null
  const credentials = {
    getAppLockHash: () => hash,
    setAppLockHash: (value: string) => {
      hash = value
      return true
    },
    clearAppLockHash: () => {
      if (options.clearFails === true) return false
      hash = null
      return true
    }
  }
  const settings = {
    get: () => ({ appLockEnabled: enabled }),
    patch: (patch: { appLockEnabled: boolean }) => {
      enabled = patch.appLockEnabled
      return { appLockEnabled: enabled }
    }
  }
  return { settings, credentials }
}

console.log('[verify-app-lock] 生命周期')
let now = 1_000_000
const harness = makeHarness({ now: () => now })
const service = new AppLockService({ ...harness, now: () => now })
check('默认未启用', service.status().enabled === false && service.status().locked === false)
expectThrow('未设置时 change 抛错', () => service.change('1234', '5678'), '未启用')

const setup = service.setup('1234')
check('首次设置后启用', setup.enabled && setup.configured && !setup.locked)
check('设置写入的是哈希而不是 PIN', harness.credentials.getAppLockHash()?.startsWith('v1$') === true)

const restarted = new AppLockService({ ...harness, now: () => now })
const restartedStatus = restarted.status()
check('重启后自动锁定', restartedStatus.locked === true && restartedStatus.enabled === true)

let wrongMessage = ''
for (let i = 0; i < 4; i += 1) {
  try {
    restarted.unlock('0000')
  } catch (error) {
    wrongMessage = error instanceof Error ? error.message : String(error)
  }
}
check('4 次错误后仍提示剩余次数', wrongMessage.includes('还可尝试 1 次'), wrongMessage)
expectThrow('第 5 次错误触发锁定', () => restarted.unlock('0000'), '秒后再试')
check('锁定期 retryAfterMs 约 30 秒', restarted.status().retryAfterMs > 29_000 && restarted.status().retryAfterMs <= 30_000)
expectThrow('锁定期内正确 PIN 也不行', () => restarted.unlock('1234'), '秒后再试')

now += 30_000
const unlocked = restarted.unlock('1234')
check('锁定结束后正确 PIN 解锁', unlocked.locked === false && unlocked.enabled === true)
check('解锁后尝试次数恢复', restarted.status().remainingAttempts === 5)

const changed = restarted.change('1234', '5678')
check('修改 PIN 成功', changed.enabled === true)
check('旧 PIN 失效', !verifyPin('1234', harness.credentials.getAppLockHash()))
check('新 PIN 生效', verifyPin('5678', harness.credentials.getAppLockHash()))

restarted.lock()
check('手动锁定', restarted.status().locked === true)
expectThrow('关闭时错误 PIN 被拒', () => restarted.disable('1234'), 'PIN 错误')
const disabled = restarted.disable('5678')
check('正确 PIN 可关闭', disabled.enabled === false && disabled.locked === false)
check('关闭时清除凭据', harness.credentials.getAppLockHash() === null)

const clearFail = makeHarness({ clearFails: true })
const clearFailService = new AppLockService(clearFail)
clearFailService.setup('1234')
expectThrow(
  '清除凭据失败时不假装已关闭',
  () => clearFailService.disable('1234'),
  '无法清除系统安全存储'
)
check(
  '清除失败后仍保持启用',
  clearFailService.status().enabled === true && clearFail.credentials.getAppLockHash() !== null
)

console.log('[verify-app-lock] 凭据丢失降级')
const broken = makeHarness({ enabled: true, hash: null })
const brokenService = new AppLockService(broken)
const brokenStatus = brokenService.status()
check('设置开着但凭据缺失时不锁定', brokenStatus.locked === false && brokenStatus.enabled === false)
check('标记需要重新设置', brokenStatus.needsSetup === true)
const repaired = brokenService.setup('2468')
check('可重新设置恢复', repaired.enabled === true && repaired.needsSetup === false)

console.log(`\n[verify-app-lock] ${passed}/${passed + failed} 通过`)
if (failed > 0) process.exit(1)
