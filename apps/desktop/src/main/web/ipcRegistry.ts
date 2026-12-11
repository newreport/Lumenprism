/**
 * Web 侧的 IPC 通道注册表（纯模块，无 Electron 依赖）。
 *
 * Electron 的 handler 只能通过 `ipcMain` 调；浏览器没有 `ipcMain`。所以每个
 * `ipcMain.handle` / `ipcMain.on` 注册时**同时**把 listener 镜像进这张表，
 * Web 服务就能用同一个 listener 处理 `/__ipc/invoke` 与 `/__ipc/send` ——
 * 不需要改任何域文件，也就不会出现「桌面端有、Web 端没有」的通道漂移。
 *
 * 两处镜像：
 *  - `main/ipc/shared.ts` 的 `createHandle()`（所有域文件都走它）；
 *  - `main/web/ipcCapture.ts` 的作用域补丁（plugins/ipc.ts 与 window.ts 直接用 ipcMain）。
 *
 * 表是模块级单例：主进程只会被装配一次，重复注册同名通道按「后注册覆盖」处理
 * （Electron 自己会抛 second handler，所以覆盖只可能发生在测试里）。
 */

/** Web 客户端在 handler 眼里扮演的 `event.sender`。 */
export interface WebSender {
  /** 假的 webContents id：取一个大数区间，绝不与真实 webContents 撞号 */
  readonly id: number
  /** 让 handler 能识别「这次调用来自浏览器」（令牌只给本机窗口看） */
  readonly __lpWebClient: true
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
}

export interface WebIpcEvent {
  sender: WebSender
}

export type WebIpcListener = (event: WebIpcEvent, ...args: unknown[]) => unknown

export interface WebIpcRegistration {
  channel: string
  /** invoke = 有返回值（ipcMain.handle）；send = 无返回值（ipcMain.on） */
  kind: 'invoke' | 'send'
  listener: WebIpcListener
}

const registry = new Map<string, WebIpcRegistration>()

export function recordWebIpcRegistration(entry: WebIpcRegistration): void {
  registry.set(entry.channel, entry)
}

export function getWebIpcRegistration(channel: string): WebIpcRegistration | undefined {
  return registry.get(channel)
}

export function hasWebIpcChannel(channel: string): boolean {
  return registry.has(channel)
}

export function listWebIpcChannels(): string[] {
  return [...registry.keys()].sort()
}

/** 仅供验收脚本：清空后重新登记，断言不受上一次运行污染。 */
export function clearWebIpcRegistry(): void {
  registry.clear()
}
