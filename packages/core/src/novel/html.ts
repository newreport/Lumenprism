/**
 * 轻量 HTML → NovelBlock。
 *
 * 不依赖 DOM（本包零 DOM，主进程与测试进程都要能跑）。这里的扫描器只做「阅读所需」的
 * 最小语义识别：块级边界、<br> 软换行、<hr> 分隔、<img> 图片、标题层级。
 * 其余标签一律丢弃，保留文字 —— 宁可少渲染，也不要把标签泄漏到正文里。
 */

import type { NovelBlock, NovelRun, NovelRunStyle } from './types'

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  emsp: '\u2003',
  ensp: '\u2002',
  thinsp: '\u2009',
  zwnj: '\u200c',
  zwj: '\u200d',
  laquo: '«',
  raquo: '»',
  deg: '°',
  plusmn: '±',
  sect: '§',
  para: '¶',
  shy: '\u00ad',
}

const HEADING_LEVELS: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'pre',
  'tr',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'header',
  'footer',
  'aside',
  'nav',
  'main',
  'figure',
  'center',
  'address',
  'caption',
])

function decodeEntities(input: string): string {
  return input.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole: string, body: string) => {
    if (body.charCodeAt(0) === 0x23) {
      const hex = body[1] === 'x' || body[1] === 'X'
      const digits = body.slice(hex ? 2 : 1)
      const code = Number.parseInt(digits, hex ? 16 : 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      if (code >= 0xd800 && code <= 0xdfff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named === undefined ? whole : named
  })
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    const name = match[1]
    if (name === undefined) continue
    attrs[name.toLowerCase()] = decodeEntities(match[3] ?? match[4] ?? match[5] ?? '')
  }
  return attrs
}

/** 找到标签结尾的 `>`，跳过引号内的内容（属性里可能有 `>`）。 */
function findTagEnd(html: string, from: number): number {
  let quote = ''
  for (let i = from; i < html.length; i += 1) {
    const ch = html[i]
    if (ch === undefined) return -1
    if (quote !== '') {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return i
  }
  return -1
}

function skipToClosingTag(html: string, tag: string, from: number): number {
  const lower = html.toLowerCase()
  const needle = `</${tag}`
  const index = lower.indexOf(needle, from)
  if (index < 0) return html.length
  const gt = findTagEnd(html, index)
  return gt < 0 ? html.length : gt + 1
}

/**
 * 中日韩字符之间的空白是排版噪音（`中文 中文` 会显得字距断裂），
 * 但中日韩与西文之间必须保留一个空格。
 */
function tidyText(input: string): string {
  return input.replace(
    /([\u2e80-\u9fff\u3000-\u303f\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef])\s+(?=[\u2e80-\u9fff\u3000-\u303f\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef])/g,
    '$1',
  )
}

/** 只允许「能安全落到内联 style」的值；其它一律丢弃，不把整段 CSS 塞进 JSON。 */
function safeColor(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase()
  if (/^#[0-9a-f]{3,8}$/.test(trimmed)) return trimmed
  if (/^rgba?\([\d.,%\s/]+\)$/.test(trimmed)) return trimmed
  if (/^[a-z]{3,20}$/.test(trimmed)) return trimmed
  return undefined
}

function safeFontSize(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase()
  const match = /^(\d+(?:\.\d+)?)(px|em|rem|%)$/.exec(trimmed)
  if (match === null) return undefined
  const numeric = Number(match[1])
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 400) return undefined
  return trimmed
}

function safeFontFamily(value: string): string | undefined {
  const trimmed = value.replace(/[<>"';{}\\s]+/g, ' ').trim()
  if (trimmed.length === 0 || trimmed.length > 80) return undefined
  return trimmed
}

function parseStyleAttr(raw: string | undefined): NovelRunStyle {
  if (raw === undefined) return {}
  const style: NovelRunStyle = {}
  for (const piece of raw.split(';')) {
    const index = piece.indexOf(':')
    if (index < 0) continue
    const key = piece.slice(0, index).trim().toLowerCase()
    const value = piece.slice(index + 1).trim()
    if (key === 'color') {
      const color = safeColor(value)
      if (color !== undefined) style.color = color
    } else if (key === 'background-color' || key === 'background') {
      const color = safeColor(value)
      if (color !== undefined) style.background = color
    } else if (key === 'font-weight') {
      if (value === 'bold' || value === 'bolder' || Number(value) >= 600) style.bold = true
    } else if (key === 'font-style' && value.startsWith('italic')) {
      style.italic = true
    } else if (key === 'text-decoration' || key === 'text-decoration-line') {
      if (value.toLowerCase().includes('underline')) style.underline = true
    } else if (key === 'font-family') {
      const family = safeFontFamily(value)
      if (family !== undefined) style.fontFamily = family
    } else if (key === 'font-size') {
      const size = safeFontSize(value)
      if (size !== undefined) style.fontSize = size
    }
  }
  return style
}

function mergeRunStyle(base: NovelRunStyle, patch: NovelRunStyle): NovelRunStyle {
  return { ...base, ...patch }
}

/**
 * EPUB 的样式很少全部写成内联 `style`：更常见的是 `<style>.red { color:#c00 }</style>`
 * 或外部 CSS 里的 `.dropcap`。只认内联样式会把这类书的颜色、字号、下划线全部丢掉。
 *
 * 这里不做完整 CSS 引擎，只建三张很小的索引：
 *  - `tag:span`        元素默认样式
 *  - `class:red`       类样式
 *  - `tagclass:span.red` 元素 + 类
 * 选择器只取最后一个简单选择器（`body p.red` → `p.red`），足够覆盖正文样式，
 * 又不会把复杂选择器的优先级算错。
 */
type StyleIndex = Map<string, NovelRunStyle>

function stripImportant(value: string): string {
  return value.replace(/!\s*important/gi, '').trim()
}

function parseStyleRules(css: string): StyleIndex {
  const index: StyleIndex = new Map()
  const cleaned = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@font-face\s*\{[^}]*\}/gi, '')
    .replace(/@[a-z-]+[^{]*\{/gi, '')
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = ruleRe.exec(cleaned)) !== null) {
    const selectorText = stripImportant(match[1] ?? '')
    const style = parseStyleAttr(stripImportant(match[2] ?? '').replace(/;/g, ';'))
    if (Object.keys(style).length === 0) continue
    for (const rawSelector of selectorText.split(',')) {
      const selector = rawSelector.trim()
      if (selector.length === 0 || selector.startsWith('@')) continue
      const last = selector.split(/[\s>+~]+/).filter(Boolean).pop() ?? ''
      if (last.length === 0 || last.includes(':')) continue
      const tagMatch = /^([a-z][\w-]*)?((?:\.[\w-]+)+)$/i.exec(last)
      if (tagMatch === null) {
        const bare = /^([a-z][\w-]*)$/i.exec(last)
        if (bare === null) continue
        const tag = (bare[1] ?? '').toLowerCase()
        index.set(`tag:${tag}`, mergeRunStyle(index.get(`tag:${tag}`) ?? {}, style))
        continue
      }
      const tag = (tagMatch[1] ?? '').toLowerCase()
      for (const cls of (tagMatch[2] ?? '').split('.').filter(Boolean)) {
        index.set(`class:${cls}`, mergeRunStyle(index.get(`class:${cls}`) ?? {}, style))
        if (tag.length > 0) {
          const key = `tagclass:${tag}.${cls}`
          index.set(key, mergeRunStyle(index.get(key) ?? {}, style))
        }
      }
    }
  }
  return index
}

function styleForElement(
  tag: string,
  attrs: Record<string, string>,
  index: StyleIndex
): NovelRunStyle {
  let style: NovelRunStyle = { ...(index.get(`tag:${tag}`) ?? {}) }
  const classes = (attrs.class ?? '').split(/\s+/).filter(Boolean)
  for (const cls of classes) {
    style = mergeRunStyle(style, index.get(`class:${cls}`) ?? {})
    style = mergeRunStyle(style, index.get(`tagclass:${tag}.${cls}`) ?? {})
  }
  return mergeRunStyle(style, parseStyleAttr(attrs.style))
}

/** 章节里的 `<style>` 也要算进来；外部 EPUB CSS 由调用方通过第二个参数传入。 */
function collectInlineCss(html: string): string {
  const parts: string[] = []
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    const body = match[1] ?? ''
    if (body.length > 0) parts.push(body)
    if (parts.join('').length > 512 * 1024) break
  }
  return parts.join('\n')
}

/** 把缓冲区里的行内切片合并、去空，并保持与 `text` 的空白口径一致。 */
function normalizeRuns(runs: NovelRun[]): NovelRun[] {
  const normalized: NovelRun[] = []
  for (const run of runs) {
    const text = run.text.replace(/[ \t\u00a0\f\v]+/g, ' ')
    if (text.length === 0) continue
    const previous = normalized[normalized.length - 1]
    if (
      previous !== undefined &&
      previous.color === run.color &&
      previous.background === run.background &&
      previous.bold === run.bold &&
      previous.italic === run.italic &&
      previous.underline === run.underline &&
      previous.fontFamily === run.fontFamily &&
      previous.fontSize === run.fontSize
    ) {
      previous.text += text
      continue
    }
    normalized.push({ ...run, text })
  }
  if (normalized.length > 0) {
    const first = normalized[0]
    if (first !== undefined) first.text = first.text.replace(/^\s+/, '')
    const last = normalized[normalized.length - 1]
    if (last !== undefined) last.text = last.text.replace(/\s+$/, '')
  }
  return normalized.filter((run) => run.text.length > 0)
}

function normalizeBlock(raw: string): string {
  const lines: string[] = []
  for (const piece of raw.split('\n')) {
    const cleaned = tidyText(piece.replace(/[ \t\u00a0\f\v]+/g, ' ').trim())
    if (cleaned.length > 0) lines.push(cleaned)
  }
  return lines.join('\n')
}

export function htmlToBlocks(html: string, externalCss = ''): NovelBlock[] {
  const styleIndex = parseStyleRules(`${externalCss}\n${collectInlineCss(html)}`)
  const blocks: NovelBlock[] = []
  let buffer = ''
  let runs: NovelRun[] = []
  let activeStyle: NovelRunStyle = {}
  let blockStyle: NovelRunStyle = {}
  let containerStyle: NovelRunStyle = {}
  const containerStack: NovelRunStyle[] = []
  const styleStack: NovelRunStyle[] = []
  let blockKind: 'paragraph' | 'heading' | 'quote' | 'pre' = 'paragraph'
  let headingLevel: number | undefined

  const flush = (): void => {
    const text = normalizeBlock(buffer)
    const normalizedRuns = normalizeRuns(runs)
    buffer = ''
    runs = []
    styleStack.length = 0
    activeStyle = {}
    if (text.length === 0) return
    const styled =
      normalizedRuns.length > 0 &&
      (normalizedRuns.length > 1 ||
        normalizedRuns.some(
          (run) =>
            run.color !== undefined ||
            run.background !== undefined ||
            run.bold === true ||
            run.italic === true ||
            run.underline === true ||
            run.fontFamily !== undefined ||
            run.fontSize !== undefined
        ))
    const extra = styled ? { runs: normalizedRuns } : {}
    if (blockKind === 'heading') {
      blocks.push({ type: 'heading', text, level: headingLevel ?? 2, ...extra })
      return
    }
    if (blockKind === 'quote') {
      blocks.push({ type: 'quote', text, ...extra })
      return
    }
    if (blockKind === 'pre') {
      blocks.push({ type: 'pre', text, ...extra })
      return
    }
    blocks.push({ type: 'paragraph', text, ...extra })
  }

  const resetBlock = (): void => {
    flush()
    blockKind = 'paragraph'
    headingLevel = undefined
    // 块边界会清掉未闭合的行内样式，避免上一个 `<span>` 的颜色漏到下一段
    activeStyle = {}
    blockStyle = {}
    styleStack.length = 0
  }

  const appendText = (raw: string): void => {
    const flat = decodeEntities(raw).replace(/\s+/g, ' ')
    buffer += flat
    if (flat.length > 0) runs.push({ ...blockStyle, ...activeStyle, text: flat })
  }

  const CONTAINER_TAGS = new Set([
    'html',
    'body',
    'div',
    'section',
    'article',
    'main',
    'header',
    'footer',
    'aside',
    'nav'
  ])

  const INLINE_STYLE_TAGS = new Set([
    'span',
    'b',
    'strong',
    'i',
    'em',
    'u',
    'a',
    's',
    'del',
    'sub',
    'sup',
    'font',
    'mark',
    'small',
    'big'
  ])

  let cursor = 0
  while (cursor < html.length) {
    const lt = html.indexOf('<', cursor)
    if (lt < 0) {
      appendText(html.slice(cursor))
      break
    }
    if (lt > cursor) appendText(html.slice(cursor, lt))

    // 注释 / CDATA / 处理指令直接丢弃
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      cursor = end < 0 ? html.length : end + 3
      continue
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9)
      const inner = html.slice(lt + 9, end < 0 ? html.length : end)
      buffer += decodeEntities(inner)
      cursor = end < 0 ? html.length : end + 3
      continue
    }

    const gt = findTagEnd(html, lt)
    if (gt < 0) {
      // 未闭合的 `<`，按普通文本处理，避免整章丢失
      appendText(html.slice(lt))
      break
    }
    const rawTag = html.slice(lt + 1, gt)
    cursor = gt + 1

    if (rawTag.startsWith('!') || rawTag.startsWith('?')) continue

    const closing = rawTag.startsWith('/')
    const body = (closing ? rawTag.slice(1) : rawTag).trim()
    const selfClosing = body.endsWith('/')
    const inner = selfClosing ? body.slice(0, -1) : body
    const nameMatch = /^([A-Za-z][\w:.-]*)/.exec(inner)
    if (nameMatch === null) continue
    const tag = (nameMatch[1] ?? '').toLowerCase()
    if (tag.length === 0) continue

    if (tag === 'script' || tag === 'style' || tag === 'head') {
      if (!closing && !selfClosing) cursor = skipToClosingTag(html, tag, cursor)
      continue
    }
    // 注音：<ruby>漢<rt>kan</rt></ruby> 的 rt 是读音，渲染正文必须丢弃
    if (tag === 'rt' || tag === 'rp') {
      if (!closing && !selfClosing) cursor = skipToClosingTag(html, tag, cursor)
      continue
    }

    // `image` 是 SVG 封面页的写法（calibre / Kindle 常见），和 <img> 同等对待
    if (tag === 'img' || tag === 'image') {
      if (closing) continue
      resetBlock()
      const attrs = parseAttrs(inner)
      const src = attrs.src ?? attrs['xlink:href'] ?? attrs.href ?? ''
      if (src.length > 0) {
        blocks.push({ type: 'image', text: attrs.alt ?? '', resource: src })
      }
      continue
    }

    if (tag === 'hr') {
      resetBlock()
      blocks.push({ type: 'divider', text: '' })
      continue
    }

    if (tag === 'br') {
      buffer += '\n'
      continue
    }

    const level = HEADING_LEVELS[tag]
    if (level !== undefined) {
      const attrs = parseAttrs(inner)
      resetBlock()
      if (closing) continue
      blockKind = 'heading'
      headingLevel = level
      blockStyle = mergeRunStyle(containerStyle, styleForElement(tag, attrs, styleIndex))
      continue
    }

    if (tag === 'blockquote') {
      const attrs = parseAttrs(inner)
      resetBlock()
      if (!closing) {
        blockKind = 'quote'
        blockStyle = mergeRunStyle(containerStyle, styleForElement(tag, attrs, styleIndex))
      }
      continue
    }
    if (tag === 'pre') {
      const attrs = parseAttrs(inner)
      resetBlock()
      if (!closing) {
        blockKind = 'pre'
        blockStyle = mergeRunStyle(containerStyle, styleForElement(tag, attrs, styleIndex))
      }
      continue
    }

    if (INLINE_STYLE_TAGS.has(tag)) {
      if (closing) {
        activeStyle = styleStack.pop() ?? {}
        continue
      }
      if (selfClosing) continue
      styleStack.push(activeStyle)
      const attrs = parseAttrs(inner)
      let patch = styleForElement(tag, attrs, styleIndex)
      if (tag === 'b' || tag === 'strong') patch = { ...patch, bold: true }
      if (tag === 'i' || tag === 'em') patch = { ...patch, italic: true }
      if (tag === 'u') patch = { ...patch, underline: true }
      if (tag === 'mark') patch = { ...patch, background: patch.background ?? '#ffe58f' }
      if (tag === 'small') patch = { ...patch, fontSize: patch.fontSize ?? '0.88em' }
      if (tag === 'big') patch = { ...patch, fontSize: patch.fontSize ?? '1.12em' }
      if (tag === 'font') {
        const color = attrs.color === undefined ? undefined : safeColor(attrs.color)
        if (color !== undefined) patch = { ...patch, color }
        const family = attrs.face === undefined ? undefined : safeFontFamily(attrs.face)
        if (family !== undefined) patch = { ...patch, fontFamily: family }
      }
      activeStyle = mergeRunStyle(activeStyle, patch)
      continue
    }

    if (BLOCK_TAGS.has(tag)) {
      const attrs = parseAttrs(inner)
      if (CONTAINER_TAGS.has(tag)) {
        if (closing) {
          containerStyle = containerStack.pop() ?? {}
          resetBlock()
        } else {
          resetBlock()
          containerStack.push(containerStyle)
          containerStyle = mergeRunStyle(containerStyle, styleForElement(tag, attrs, styleIndex))
          blockStyle = containerStyle
        }
        continue
      }
      resetBlock()
      if (!closing) {
        blockStyle = mergeRunStyle(containerStyle, styleForElement(tag, attrs, styleIndex))
      }
      continue
    }
    // 行内标签（span/em/strong/a/ruby…）只丢标签，保留文字
  }

  resetBlock()
  return blocks
}

export function htmlToText(html: string): string {
  return htmlToBlocks(html)
    .map((block) => (block.type === 'divider' ? '' : block.text))
    .filter((text) => text.length > 0)
    .join('\n')
}
