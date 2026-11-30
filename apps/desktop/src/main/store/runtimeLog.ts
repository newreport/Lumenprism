/**
 * 运行日志：主进程写到 `<userData>/logs/main.log`，渲染进程的报错经 IPC 汇到同一个文件。
 *
 * 为什么要有它：用户说「打不开 / 闪退 / 扫描卡住」时，只看界面截图几乎没法定位；
 * 一份带着时间戳的文本日志能把「哪一步、什么错误」直接摊开。所以：
 *   - 写盘不阻塞主进程（追加写排队串行，失败的只丢这一条，不往上抛）；
 *   - 单文件超限就轮转成 `main.1.log`，只留一代，不无限长大；
 *   - 内存里留最近 500 行，设置页看尾部不用读盘。
 *
 * 渲染进程的 console 不直接落盘（它没有文件权限），走 `log:write` 转到这里。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'

export type RuntimeLogLevel = 'info' | 'warn' | 'error'

/** 单个日志文件的上限；超过就轮转。2MB 约合两三万行，够回看一次完整会话。 */
export const LOG_ROTATE_BYTES = 2 * 1024 * 1024
/** 内存里留最近这么多行，设置页看尾部直接从这儿取。 */
export const LOG_RECENT_LINES = 500
/** 单条消息上限：防止谁把一个几 MB 的对象整个 dump 进来把日志撑爆。 */
export const LOG_MESSAGE_MAX_CHARS = 4000

const LEVEL_TAG: Record<RuntimeLogLevel, string> = { info: 'I', warn: 'W', error: 'E' }

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** `2026-11-30 08:51:27.123`（本地时间）。 */
export function formatLogTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)} ${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(date.getSeconds(), 2)}.${pad(date.getMilliseconds(), 3)}`
}

/** 一条日志 record → 一行文本。多行消息每行都带时间戳前缀，方便 grep。 */
export function formatLogLine(level: RuntimeLogLevel, message: string, at: Date = new Date()): string {
  const head = `${formatLogTime(at)} ${LEVEL_TAG[level]} `
  return message
    .split(/\r?\n/)
    .map((line) => head + line)
    .join('\n')
}

export class RuntimeLog {
  readonly dir: string
  readonly filePath: string

  private readonly recent: string[] = []
  private queue: Promise<void> = Promise.resolve()
  private bytesOnDisk = 0
  private originals: Partial<Record<'log' | 'info' | 'warn' | 'error', (...args: unknown[]) => void>> = {}

  constructor(dir: string) {
    this.dir = dir
    this.filePath = path.join(dir, 'main.log')
    // 建目录排在写盘队列最前面：之后的每一条 append 都排在它后面，
    // 所以构造完立刻 write() 也不会写到「目录还不存在」
    this.queue = this.prepare()
    // console 在这里就接管（它不依赖目录）：启动最初的几行日志（数据根在哪、
    // 缓存在哪）恰恰是排障时最需要的，晚一步接就漏掉了
    this.hookConsole()
    this.write('info', `── 日志开始（${this.filePath}）──`)
  }

  /** 建目录；上次留下的文件已经超限就先轮转一次。 */
  private async prepare(): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true })
    const size = await fsp.stat(this.filePath).then((stats) => stats.size).catch(() => 0)
    if (size > LOG_ROTATE_BYTES) {
      await fsp.rename(this.filePath, path.join(this.dir, 'main.1.log')).catch(() => undefined)
      this.bytesOnDisk = 0
      return
    }
    this.bytesOnDisk = size
  }

  /** 等目录就绪、开始标记落盘。之后 flush / export / clear 都能拿到完整文件。 */
  async install(): Promise<void> {
    await this.queue
  }

  /** 把主进程的 console 接到日志：原本的输出照旧，同时落一份盘。 */
  private hookConsole(): void {
    const levels: Array<[RuntimeLogLevel, 'log' | 'info' | 'warn' | 'error']> = [
      ['info', 'log'],
      ['info', 'info'],
      ['warn', 'warn'],
      ['error', 'error']
    ]
    for (const [level, key] of levels) {
      const original = console[key].bind(console)
      this.originals[key] = console[key]
      console[key] = (...args: unknown[]): void => {
        original(...args)
        this.write(level, args.map(renderConsoleArg).join(' '))
      }
    }
  }

  /** 恢复 console（测试用；正常运行到进程结束都不用）。 */
  uninstall(): void {
    for (const [key, original] of Object.entries(this.originals) as Array<[keyof typeof this.originals, (...args: unknown[]) => void]>) {
      console[key] = original
    }
    this.originals = {}
  }

  /** 写一行。内存尾部同步更新；写盘排队串行，失败只丢这一条。 */
  write(level: RuntimeLogLevel, message: string): void {
    if (message.length > LOG_MESSAGE_MAX_CHARS) message = `${message.slice(0, LOG_MESSAGE_MAX_CHARS)}…（已截断）`
    const line = formatLogLine(level, message)
    for (const row of line.split('\n')) {
      this.recent.push(row)
    }
    while (this.recent.length > LOG_RECENT_LINES) this.recent.shift()
    this.queue = this.queue.then(() => this.append(line)).catch(() => undefined)
  }

  private async append(line: string): Promise<void> {
    const chunk = line + '\n'
    if (this.bytesOnDisk + chunk.length > LOG_ROTATE_BYTES) {
      await fsp.rename(this.filePath, path.join(this.dir, 'main.1.log')).catch(() => undefined)
      this.bytesOnDisk = 0
    }
    await fsp.appendFile(this.filePath, chunk, 'utf8')
    this.bytesOnDisk += Buffer.byteLength(chunk, 'utf8')
  }

  /** 等队列里 pending 的写盘落定（导出 / 退出前用）。 */
  flush(): Promise<void> {
    return this.queue
  }

  /** 最近 n 行（先等写盘落定，保证尾部是完整的）。 */
  async tail(lines: number): Promise<string[]> {
    await this.flush()
    const count = Math.max(0, Math.min(lines, LOG_RECENT_LINES))
    return this.recent.slice(this.recent.length - count)
  }

  /** 把当前日志文件拷到用户选的位置。 */
  async exportTo(target: string): Promise<void> {
    await this.flush()
    await fsp.copyFile(this.filePath, target)
  }

  /** 清空当前日志（轮转过的旧文件一并删）。 */
  async clear(): Promise<void> {
    this.recent.length = 0
    await this.queue.catch(() => undefined)
    await fsp.writeFile(this.filePath, '', 'utf8')
    await fsp.rm(path.join(this.dir, 'main.1.log'), { force: true })
    this.bytesOnDisk = 0
    this.write('info', '── 日志已清空 ──')
  }
}

/** console 参数 → 文本。Error 带上堆栈；对象尽量 JSON，循环引用等失败就退回 String()。 */
export function renderConsoleArg(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}
