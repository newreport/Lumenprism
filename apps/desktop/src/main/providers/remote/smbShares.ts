/**
 * SMB 服务器级操作：枚举共享 + 端口可达性探测。
 *
 * 为什么需要借系统客户端：SMB2 协议本身**没有「列出共享」这个操作** ——
 * 枚举共享要在 IPC$ 上跑 srvsvc 的 DCE/RPC，而 `@marsaud/smb2` 只实现了
 * 文件读写那几条报文，发不了 RPC。Windows 自带的 `net view \\host` 正是
 * NetShareEnum 的壳，是同一台机器上唯一现成的枚举入口。
 *
 * 因此：共享名留空（挂载整台服务器）只在「Windows + 默认 445 + 当前 Windows
 * 身份」这条路径上成立；内置 SMB2（自定义端口 / 显式账号）没有枚举能力，
 * 由 remoteFactory 给出可操作的提示。
 *
 * 解析与判定都抽成纯函数，`verify:mount` 直接钉，不需要真服务器。
 */

import { execFile } from 'node:child_process'
import { connect } from 'node:net'

/** `net view` 一次枚举的超时：局域网内通常几十毫秒，慢的也不会超过几秒。 */
const DEFAULT_ENUM_TIMEOUT_MS = 12_000

/**
 * 从 `net view \\host` 的输出里挑出共享名。
 *
 * 跨语言解析的两个锚点：
 *  1. 表头与数据之间那条**纯破折号分隔线**（各语言版本都有，位置固定）；
 *  2. 数据行的「共享名 + 两个以上空格 + 类型」列对齐（页脚「命令成功完成。」、
 *     「Access is denied.」这类句子只有单个空格，天然被排除）。
 *
 * `$` 结尾的是管理共享（C$ / ADMIN$ / IPC$），资源管理器也不显示，
 * 列出来只会让书库根冒出几个点进去就报错的目录。
 */
export function parseNetViewShares(raw: string): string[] {
  const lines = raw.split(/\r?\n/)
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*-{3,}\s*$/.test(lines[i] ?? '')) {
      start = i + 1
      break
    }
  }
  if (start < 0) return []

  const shares: string[] = []
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.trim().length === 0) continue
    // 缩进行是上一行的续行 / 注释，不是共享
    if (/^\s/.test(line)) continue
    const match = /^(.+?)[ \t]{2,}(\S.*)$/.exec(line)
    if (match === null) continue
    const name = (match[1] ?? '').trim()
    if (name.length === 0) continue
    if (name.endsWith('$')) continue
    if (shares.includes(name)) continue
    shares.push(name)
  }
  return shares
}

/**
 * 控制台字节 → 文本。
 *
 * `net.exe` 输出的是控制台代码页（简中机器是 GBK），不是 UTF-8。
 * 先用 UTF-8 解；出现替换字符说明是别的代码页，退回 GBK。
 * 共享名是 ASCII 时两条路都对，这里只为中文注释 / 错误行不出现乱码。
 */
export function decodeConsoleOutput(raw: Buffer): string {
  const utf8 = raw.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    return new TextDecoder('gbk').decode(raw)
  } catch {
    return utf8
  }
}

/** 输出里第一行有内容的话，用来给用户看「到底为什么枚举失败」。 */
export function firstMessageLine(raw: string): string {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    if (/^-{3,}$/.test(trimmed)) continue
    return trimmed.slice(0, 160)
  }
  return ''
}

function netExecutable(): string {
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
  return `${systemRoot}\\System32\\net.exe`
}

function runNetView(host: string, timeoutMs: number): Promise<string> {
  const args = ['view', `\\\\${host}`]
  const run = (file: string): Promise<string> =>
    new Promise((resolve, reject) => {
      execFile(
        file,
        args,
        { encoding: 'buffer', timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          const text = decodeConsoleOutput(stdout) + decodeConsoleOutput(stderr)
          if (error === null) {
            resolve(text)
            return
          }
          const reason = firstMessageLine(text) || error.message
          reject(new Error(reason))
        }
      )
    })

  return run('net.exe').catch((error: unknown) => {
    // PATH 里没有 net.exe（精简系统 / 被策略拦住）时用绝对路径再试一次
    const message = error instanceof Error ? error.message : String(error)
    if (!/ENOENT|not found|找不到/i.test(message)) throw error
    return run(netExecutable())
  })
}

/**
 * 列出一台 SMB 服务器上的共享名。
 *
 * 失败时抛的是「给用户看的中文 + 系统原文」：`Access is denied` 意味着
 * 系统客户端连不上 / 没权限，而不是这台机器没有共享。
 */
export async function listWindowsShares(
  host: string,
  timeoutMs: number = DEFAULT_ENUM_TIMEOUT_MS
): Promise<string[]> {
  if (process.platform !== 'win32') {
    throw new Error('只有 Windows 能用系统客户端列出共享，请直接填写共享名')
  }
  const raw = await runNetView(host, timeoutMs)
  const shares = parseNetViewShares(raw)
  if (shares.length === 0) {
    const detail = firstMessageLine(raw)
    throw new Error(
      detail.length > 0
        ? `服务器 ${host} 没有返回共享列表：${detail}`
        : `服务器 ${host} 没有返回共享列表，请直接填写共享名`
    )
  }
  return shares
}

/**
 * 端口可达性探测：共享名留空 + 内置 SMB2（无法枚举）时，
 * 「测试连接」至少要把地址 / 端口 / 网络这三点验证掉。
 */
export function probeTcp(host: string, port: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port })
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.destroy()
      if (error === undefined) resolve()
      else reject(error)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish())
    socket.once('timeout', () => finish(new Error(`连接 ${host}:${port} 超过 ${timeoutMs}ms 没有响应`)))
    socket.once('error', (error) =>
      finish(new Error(`无法连接到 ${host}:${port}：${error.message}`))
    )
  })
}
