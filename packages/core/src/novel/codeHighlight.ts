/**
 * B14-T89：代码块语法高亮用的纯 tokenizer。
 *
 * 刻意不引第三方高亮库：只覆盖路线点名的 JS/TS/Python/JSON/HTML/CSS/Bash，
 * 输出 token 不改变任何字符（拼接后必须与原文逐字相等），渲染层只负责上色。
 */

export type CodeLanguage =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'json'
  | 'html'
  | 'css'
  | 'bash'
  | 'text'

export type CodeTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'literal'
  | 'tag'
  | 'attr'
  | 'property'
  | 'variable'
  | 'operator'
  | 'punctuation'

export interface CodeToken {
  text: string
  kind: CodeTokenKind
}

const LANGUAGE_ALIASES: Record<string, CodeLanguage> = {
  js: 'javascript',
  javascript: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  py: 'python',
  python: 'python',
  json: 'json',
  jsonc: 'json',
  html: 'html',
  htm: 'html',
  xml: 'html',
  svg: 'html',
  css: 'css',
  scss: 'css',
  less: 'css',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash'
}

export function detectCodeLanguage(info: string | undefined): CodeLanguage {
  const key = (info ?? '').trim().toLowerCase().split(/\s+/)[0] ?? ''
  return LANGUAGE_ALIASES[key] ?? 'text'
}

const JS_KEYWORDS = new Set(
  'as async await break case catch class const continue debugger default delete do else export extends finally for from function get if implements import in instanceof interface let new of private protected public readonly return set static super switch this throw try type typeof var void while with yield'.split(
    ' '
  )
)
const PY_KEYWORDS = new Set(
  'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield'.split(
    ' '
  )
)
const BASH_KEYWORDS = new Set(
  'case do done elif else esac fi for function if in select then time until while export local readonly declare'.split(
    ' '
  )
)

interface Rule {
  kind: CodeTokenKind
  regex: RegExp
}

function rule(kind: CodeTokenKind, source: string, flags = 'y'): Rule {
  return { kind, regex: new RegExp(source, flags) }
}

const JS_RULES: Rule[] = [
  rule('comment', '//[^\\n]*|/\\*[\\s\\S]*?\\*/'),
  rule('string', '`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\''),
  rule('number', '\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b'),
  rule('keyword', '[A-Za-z_$][\\w$]*'),
  rule('operator', '=>|===|!==|==|!=|<=|>=|&&|\\|\\||\\?\\?|\\+\\+|--|[-+*/%=<>!&|^~?:]'),
  rule('punctuation', '[{}()\\[\\];,.]')
]

const PY_RULES: Rule[] = [
  rule('comment', '#[^\\n]*'),
  rule('string', '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\''),
  rule('number', '\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b'),
  rule('keyword', '[A-Za-z_][\\w]*'),
  rule('operator', '==|!=|<=|>=|\\/\\/|\\*\\*|[-+*/%=<>!&|^~:]'),
  rule('punctuation', '[{}()\\[\\];,.]')
]

const BASH_RULES: Rule[] = [
  rule('comment', '#[^\\n]*'),
  rule('string', '"(?:\\\\.|[^"\\\\])*"|\'(?:[^\'])*\''),
  rule('variable', '\\$\\{[^}]*\\}|\\$[A-Za-z_][\\w]*|\\$[0-9@*#?$!]'),
  rule('number', '\\b\\d+\\b'),
  rule('keyword', '[A-Za-z_][\\w-]*'),
  rule('operator', '&&|\\|\\||>>|<<|==|!=|[-+*/%=<>!&|^~]'),
  rule('punctuation', '[{}()\\[\\];,.]')
]

const JSON_RULES: Rule[] = [
  rule('property', '"(?:\\\\.|[^"\\\\])*"(?=\\s*:)'),
  rule('string', '"(?:\\\\.|[^"\\\\])*"'),
  rule('number', '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b'),
  rule('literal', '\\b(?:true|false|null)\\b'),
  rule('punctuation', '[{}()\\[\\],:]')
]

const CSS_RULES: Rule[] = [
  rule('comment', '/\\*[\\s\\S]*?\\*/'),
  rule('string', '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\''),
  rule('property', '[-a-zA-Z]+(?=\\s*:)'),
  rule('number', '#[0-9a-fA-F]{3,8}|-?\\b\\d+(?:\\.\\d+)?(?:px|em|rem|%|vh|vw|s|ms|fr|deg)?\\b'),
  rule('keyword', '@[a-zA-Z-]+|[a-zA-Z-]+'),
  rule('punctuation', '[{}()\\[\\];:,.]')
]

function applyRules(text: string, rules: Rule[]): CodeToken[] {
  const tokens: CodeToken[] = []
  let index = 0
  let plainStart = 0
  const pushPlain = (end: number): void => {
    if (end > plainStart) tokens.push({ text: text.slice(plainStart, end), kind: 'plain' })
  }

  while (index < text.length) {
    let matched: { kind: CodeTokenKind; end: number } | null = null
    for (const item of rules) {
      item.regex.lastIndex = index
      const match = item.regex.exec(text)
      if (match === null || match.index !== index || match[0].length === 0) continue
      let kind = item.kind
      if (kind === 'keyword') {
        const word = match[0]
        const pool = rules === PY_RULES ? PY_KEYWORDS : rules === BASH_RULES ? BASH_KEYWORDS : JS_KEYWORDS
        if (!pool.has(word)) continue
        if (word === 'true' || word === 'false' || word === 'null' || word === 'None') kind = 'literal'
      }
      matched = { kind, end: index + match[0].length }
      break
    }
    if (matched === null) {
      index += 1
      continue
    }
    pushPlain(index)
    tokens.push({ text: text.slice(index, matched.end), kind: matched.kind })
    index = matched.end
    plainStart = index
  }
  pushPlain(text.length)
  return mergeAdjacent(tokens)
}

function mergeAdjacent(tokens: CodeToken[]): CodeToken[] {
  const merged: CodeToken[] = []
  for (const token of tokens) {
    if (token.text.length === 0) continue
    const last = merged[merged.length - 1]
    if (last !== undefined && last.kind === token.kind) last.text += token.text
    else merged.push({ ...token })
  }
  return merged
}

function tokenizeHtml(text: string): CodeToken[] {
  const tokens: CodeToken[] = []
  let index = 0
  while (index < text.length) {
    if (text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4)
      const stop = end === -1 ? text.length : end + 3
      tokens.push({ text: text.slice(index, stop), kind: 'comment' })
      index = stop
      continue
    }
    if (text[index] === '<') {
      const end = text.indexOf('>', index + 1)
      const stop = end === -1 ? text.length : end + 1
      const tag = text.slice(index, stop)
      const tagMatch = /^(<\/?)([A-Za-z][\w:-]*)/.exec(tag)
      if (tagMatch !== null) {
        tokens.push({ text: tagMatch[1] ?? '', kind: 'punctuation' })
        tokens.push({ text: tagMatch[2] ?? '', kind: 'tag' })
        const rest = tag.slice((tagMatch[1]?.length ?? 0) + (tagMatch[2]?.length ?? 0))
        tokens.push(...applyRules(rest, [
          rule('string', '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\''),
          rule('attr', '[A-Za-z_:][-\\w:.]*(?=\\s*=)'),
          rule('literal', '\\b(?:true|false|null)\\b'),
          rule('number', '\\b\\d+(?:\\.\\d+)?\\b'),
          rule('punctuation', '[=/>]')
        ]))
      } else {
        tokens.push({ text: tag, kind: 'punctuation' })
      }
      index = stop
      continue
    }
    const next = text.indexOf('<', index)
    const stop = next === -1 ? text.length : next
    const chunk = text.slice(index, stop)
    tokens.push({ text: chunk, kind: 'plain' })
    index = stop
  }
  return mergeAdjacent(tokens)
}

export function tokenizeCode(source: string, language: CodeLanguage): CodeToken[] {
  if (source.length === 0) return []
  switch (language) {
    case 'javascript':
    case 'typescript':
      return applyRules(source, JS_RULES)
    case 'python':
      return applyRules(source, PY_RULES)
    case 'bash':
      return applyRules(source, BASH_RULES)
    case 'json':
      return applyRules(source, JSON_RULES)
    case 'css':
      return applyRules(source, CSS_RULES)
    case 'html':
      return tokenizeHtml(source)
    default:
      return [{ text: source, kind: 'plain' }]
  }
}
