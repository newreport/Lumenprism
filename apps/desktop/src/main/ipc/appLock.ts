/**
 * 应用锁 IPC（B7-T53）。
 *
 * 只有状态与动作，没有任何「读 PIN / 读哈希」通道；PIN 在参数校验后立刻
 * 交给 AppLockService 校验并丢弃。错误节流在服务层，IPC 不再维护第二套状态。
 */

import { IPC } from '../../shared/ipc'
import type { AppLockService } from '../security/appLockService'
import { requireString, type IpcContext, type IpcHandle } from './shared'

export function registerAppLockHandlers(context: IpcContext, ipc: IpcHandle): void {
  const service: AppLockService = context.appLock
  ipc.handle(IPC.appLockStatus, () => service.status())
  ipc.handle(IPC.appLockSetup, (pin) => service.setup(requireString(pin, 'pin')))
  ipc.handle(IPC.appLockChange, (currentPin, nextPin) =>
    service.change(requireString(currentPin, 'currentPin'), requireString(nextPin, 'nextPin'))
  )
  ipc.handle(IPC.appLockDisable, (currentPin) => service.disable(requireString(currentPin, 'currentPin')))
  ipc.handle(IPC.appLockLock, () => service.lock())
  ipc.handle(IPC.appLockUnlock, (pin) => service.unlock(requireString(pin, 'pin')))
}
