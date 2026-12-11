import { t } from '../../../shared/i18n'
/**
 * 渲染进程 → 运行日志的桥。
 *
 * 渲染进程没有文件权限，它的 console.error / 未捕获异常原本只会在开发者工具里一闪而过；
 * 这里把它们转成一条文本经 IPC 交给主进程落盘，和主进程的日志在同一个文件里按时间排在一起，
 * 「界面报错」与「主进程当时在干什么」就能对着看。
 *
 * 只转 warning / error / 未捕获异常：普通 log 太吵，会把日志撑成流水账。
 */

type Level = 'info' | 'warn' | 'error'

/** 每秒最多转发的条数：渲染层一段死循环狂刷 console.error 时不该把 IPC 打满。 */
const MAX_PER_SECOND = 40
/** 单条上限，和主进程的截断口径一致。 */
const MAX_CHARS = 4000

function render(value: unknown): string {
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

export function installRuntimeLogBridge(): () => void {
  const api = window.reader
  // 桥里没有 logs / logs.write（Web 模式）就整条不装：否则 console.error 会被自己包成新的异常。
  if (api === undefined || api.logs === undefined || typeof api.logs.write !== 'function') return () => undefined

  let windowStart = Date.now()
  let sent = 0
  let dropped = 0

  const send = (level: Level, args: unknown[]): void => {
    const now = Date.now()
    if (now - windowStart >= 1000) {
      windowStart = now
      sent = 0
      if (dropped > 0) {
        dropped = 0
      }
    }
    if (sent >= MAX_PER_SECOND) {
      dropped += 1
      return
    }
    sent += 1
    let text = args.map(render).join(' ')
    if (text.length > MAX_CHARS) text = t('logs.truncated-suffix', { slice: text.slice(0, MAX_CHARS) })
    api.logs.write(level, `[renderer] ${text}`)
  }

  const originalError = console.error
  const originalWarn = console.warn
  console.error = (...args: unknown[]): void => {
    originalError(...args)
    send('error', args)
  }
  console.warn = (...args: unknown[]): void => {
    originalWarn(...args)
    send('warn', args)
  }

  const onError = (event: ErrorEvent): void => {
    send('error', [t('logs.uncaught', { message: event.message, filename: event.filename, lineno: event.lineno })])
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    send('error', [t('logs.unhandled-rejection', { reason: render(event.reason) })])
  }
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)

  return () => {
    console.error = originalError
    console.warn = originalWarn
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
  }
}
