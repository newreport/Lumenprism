/**
 * RTF 轻量解析：纯文本 + 粗体 / 斜体 / 下划线，足够阅读，不做排版还原。
 *
 * 安全边界：
 *  - 控制字最长 32 个字母，组嵌套最深 256 层，超出直接报「RTF 结构异常」；
 *  - `\binN` 按长度跳过二进制，不会把图片字节当正文；
 *  - `\fonttbl` / `\colortbl` / `\pict` / `\object` / `\*` 等目标整体忽略；
 *  - 任何异常都在 open 阶段转成可读错误，主进程不会崩。
 */

import type { NovelRun, NovelSource } from './types'
import { buildBlockNovelSource } from './blockSource'
import { decodeText } from './encoding'

const MAX_RTF_BYTES = 64 * 1024 * 1024
const MAX_CONTROL_WORD = 32
const MAX_GROUP_DEPTH = 256
const IGNORED_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'objdata',
  'header',
  'footer',
  'headerl',
  'headerr',
  'footerl',
  'footerr',
  'footnote',
  'annotation',
  'field',
  'fldinst',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'generator',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl'
])

interface RtfState {
  bold: boolean
  italic: boolean
  underline: boolean
}

function sameStyle(left: NovelRun, right: RtfState): boolean {
  return (
    (left.bold ?? false) === right.bold &&
    (left.italic ?? false) === right.italic &&
    (left.underline ?? false) === right.underline
  )
}

function pushText(runs: NovelRun[], text: string, state: RtfState): void {
  if (text.length === 0) return
  const last = runs[runs.length - 1]
  if (last !== undefined && sameStyle(last, state)) {
    last.text += text
    return
  }
  runs.push({
    text,
    ...(state.bold ? { bold: true } : {}),
    ...(state.italic ? { italic: true } : {}),
    ...(state.underline ? { underline: true } : {})
  })
}

function flushParagraph(blocks: import('./types').NovelBlock[], runs: NovelRun[]): void {
  if (runs.length === 0) return
  const text = runs.map((run) => run.text).join('').replace(/\r/g, '')
  if (text.trim().length === 0) {
    runs.length = 0
    return
  }
  const styled = runs.some((run) => run.bold === true || run.italic === true || run.underline === true)
  blocks.push({
    type: 'paragraph',
    text,
    ...(styled ? { runs: runs.map((run) => ({ ...run })) } : {})
  })
  runs.length = 0
}

export function openRtfNovel(bytes: Uint8Array, fallbackTitle: string): NovelSource {
  if (bytes.length > MAX_RTF_BYTES) throw new Error('RTF 文件超过 64MB，无法在阅读器中打开')
  const source = latin1(bytes)
  if (!/^\s*\{\\rtf/i.test(source.slice(0, 64)) && !source.trimStart().startsWith('{\\rtf')) {
    throw new Error('不是有效的 RTF 文件（缺少 {\\rtf 文件头）')
  }

  const blocks: import('./types').NovelBlock[] = []
  const runs: NovelRun[] = []
  const stack: RtfState[] = []
  let state: RtfState = { bold: false, italic: false, underline: false }
  let depth = 0
  let ignoredDepth: number | null = null
  let pendingBytes: number[] = []
  let index = 0
  let sawContent = false

  const flushBytes = (): void => {
    if (pendingBytes.length === 0) return
    const text = decodeText(Uint8Array.from(pendingBytes)).text
    pendingBytes = []
    if (text.length > 0) {
      pushText(runs, text, state)
      sawContent = true
    }
  }

  const skipGroup = (): void => {
    // 从目的地控制字起，一直跳到当前组结束；嵌套组按深度计数。
    ignoredDepth = depth
  }

  while (index < source.length) {
    const char = source[index] ?? ''
    if (char === '{') {
      flushBytes()
      depth += 1
      if (depth > MAX_GROUP_DEPTH) throw new Error(`RTF 组嵌套超过 ${MAX_GROUP_DEPTH} 层，疑似损坏`)
      stack.push({ ...state })
      index += 1
      continue
    }
    if (char === '}') {
      flushBytes()
      if (depth === 0) throw new Error('RTF 结构异常：多余的右花括号')
      if (ignoredDepth === depth) ignoredDepth = null
      depth -= 1
      state = stack.pop() ?? { bold: false, italic: false, underline: false }
      index += 1
      continue
    }
    if (ignoredDepth !== null) {
      index += 1
      continue
    }
    if (char !== '\\') {
      if (char !== '\r' && char !== '\n') {
        pushText(runs, char, state)
        if (char.trim().length > 0) sawContent = true
      }
      index += 1
      continue
    }

    // 反斜杠控制序列
    index += 1
    const next = source[index] ?? ''
    if (next === '\\' || next === '{' || next === '}') {
      flushBytes()
      pushText(runs, next, state)
      index += 1
      continue
    }
    if (next === "'") {
      const hex = source.slice(index + 1, index + 3)
      if (!/^[0-9a-f]{2}$/i.test(hex)) throw new Error('RTF 十六进制转义不完整')
      pendingBytes.push(Number.parseInt(hex, 16))
      index += 3
      continue
    }
    if (next === '*') {
      skipGroup()
      index += 1
      continue
    }
    if (next === '~') {
      flushBytes()
      pushText(runs, '\u00a0', state)
      index += 1
      continue
    }
    if (next === '-' || next === '_') {
      index += 1
      continue
    }
    if (!/[a-z]/i.test(next)) {
      // 未知控制符号：忽略符号本身，保留后面的正文
      index += 1
      continue
    }

    let end = index
    while (end < source.length && /[a-z]/i.test(source[end] ?? '')) end += 1
    const word = source.slice(index, end).toLowerCase()
    if (word.length > MAX_CONTROL_WORD) throw new Error('RTF 控制字过长，疑似损坏文件')
    let param: number | null = null
    let cursor = end
    let sign = 1
    if (source[cursor] === '-') {
      sign = -1
      cursor += 1
    }
    const digitsStart = cursor
    while (cursor < source.length && /[0-9]/.test(source[cursor] ?? '')) cursor += 1
    if (cursor > digitsStart) param = sign * Number.parseInt(source.slice(digitsStart, cursor), 10)
    if (source[cursor] === ' ') cursor += 1
    index = cursor

    if (IGNORED_DESTINATIONS.has(word)) {
      flushBytes()
      skipGroup()
      continue
    }

    switch (word) {
      case 'par':
      case 'pard':
        flushBytes()
        flushParagraph(blocks, runs)
        break
      case 'line':
        flushBytes()
        pushText(runs, '\n', state)
        break
      case 'tab':
        flushBytes()
        pushText(runs, '\t', state)
        break
      case 'cell':
      case 'row':
        flushBytes()
        pushText(runs, word === 'cell' ? '\t' : '\n', state)
        break
      case 'b':
        flushBytes()
        state.bold = param !== 0
        break
      case 'i':
        flushBytes()
        state.italic = param !== 0
        break
      case 'ul':
        flushBytes()
        state.underline = param !== 0
        break
      case 'ulnone':
        flushBytes()
        state.underline = false
        break
      case 'plain':
        flushBytes()
        state = { bold: false, italic: false, underline: false }
        break
      case 'u': {
        flushBytes()
        if (param !== null) {
          const code = param < 0 ? param + 65536 : param
          if (code >= 0 && code <= 0xffff) {
            pushText(runs, String.fromCharCode(code), state)
            sawContent = true
          }
        }
        // `\uN?` 的 ? 是 ASCII 回退字符，跳过一个字符（如果是 ? 或单字节）
        if (source[index] === '?') index += 1
        else if (source[index] !== undefined && source[index] !== '\\' && source[index] !== '{' && source[index] !== '}') {
          index += 1
        }
        break
      }
      case 'bin': {
        flushBytes()
        const count = param ?? 0
        if (count < 0 || count > MAX_RTF_BYTES) throw new Error('RTF 二进制块长度非法')
        index = Math.min(source.length, index + count)
        break
      }
      case 'ansicpg':
      case 'deff':
      case 'deflang':
      case 'f':
      case 'fs':
      case 'cf':
      case 'highlight':
      case 'qc':
      case 'ql':
      case 'qr':
      case 'qj':
      case 'li':
      case 'ri':
      case 'fi':
      case 'sb':
      case 'sa':
      case 'sl':
      case 'outlinelevel':
        // 纯阅读模式不还原字号、缩进与对齐；只保留字符级样式
        break
      default:
        // 未识别的控制字按无操作处理，避免生成器私有控制字把正文吞掉
        break
    }
  }

  flushBytes()
  flushParagraph(blocks, runs)
  if (!sawContent && blocks.every((block) => block.text.trim().length === 0)) {
    throw new Error('RTF 中没有可读取的正文')
  }

  return buildBlockNovelSource({
    format: 'rtf',
    title: fallbackTitle,
    author: null,
    language: null,
    blocks,
    fallbackTitle,
    splitLevel: 2
  })
}

function latin1(bytes: Uint8Array): string {
  const chunk = 8192
  let out = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)))
  }
  return out
}
