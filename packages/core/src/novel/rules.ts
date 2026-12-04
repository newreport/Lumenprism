/**
 * 阅读文本规则：TXT 目录识别 + 正则替换净化。
 *
 * 这些规则只作用于「朗读 / 显示用的文本流」，永远不改原文件：
 *  - 目录规则是**行首匹配**，编译失败或空串都退回内置规则；
 *  - 替换规则支持 `global` 与 `book` 两种作用域，按书规则必须带 bookId；
 *  - 每条规则有长度上限、总量上限，避免一份手滑的超长正则把主进程卡死。
 */

import type { NovelBlock, NovelRun } from './types'

export type ReplaceScope = 'global' | 'book'

export interface ReplaceRule {
  id: string
  name: string
  pattern: string
  replacement: string
  flags: string
  enabled: boolean
  scope: ReplaceScope
  /** scope=book 时必填；global 规则为 null */
  bookId: string | null
}

export interface ReaderTextRules {
  /** TXT 目录预设 id；custom 时使用 txtTocPattern */
  txtTocPreset: string
  /** 自定义章节标题正则（空 = 用预设/内置） */
  txtTocPattern: string
  replaceRules: ReplaceRule[]
}

export interface TocPreset {
  id: string
  /** i18n 词条 key，渲染层自行翻译；core 不依赖语言包 */
  labelKey: string
  pattern: string
}

/**
 * 内置章节正则库。全部按「整行 trim 后匹配」使用，不要求用户写 `^...$`。
 * 预设之外还保留 `custom` 入口，手写正则由用户自己负责。
 */
export const TXT_TOC_PRESETS: readonly TocPreset[] = [
  {
    id: 'builtin',
    labelKey: 'settings.rules.toc.builtin',
    pattern:
      '^(?:第[〇零一二三四五六七八九十百千万两0-9０-９]{1,10}[章节回卷篇集部话]|序章|序言|楔子|引子|尾声|后记|番外).*$'
  },
  {
    id: 'cn-number',
    labelKey: 'settings.rules.toc.cn-number',
    pattern: '^(?:第[〇零一二三四五六七八九十百千万两0-9０-９]{1,12}[章节回卷篇集部话]).*$'
  },
  {
    id: 'bare-number',
    labelKey: 'settings.rules.toc.bare-number',
    pattern: '^(?:[0-9]{1,4}|[〇零一二三四五六七八九十百千万]{1,8})[、.．\\s].{0,50}$'
  },
  {
    id: 'english',
    labelKey: 'settings.rules.toc.english',
    pattern: '^(?:Chapter|CHAPTER|Part|PART)\\s+(?:[0-9]{1,4}|[IVXLCDM]{1,8})\\b.*$'
  },
  {
    id: 'bracket',
    labelKey: 'settings.rules.toc.bracket',
    pattern: '^(?:【[^】]{1,40}】|\\[[^\\]]{1,40}\\]).*$'
  },
  {
    id: 'custom',
    labelKey: 'settings.rules.toc.custom',
    pattern: ''
  }
]

export const DEFAULT_READER_TEXT_RULES: ReaderTextRules = {
  txtTocPreset: 'builtin',
  txtTocPattern: '',
  replaceRules: []
}

const MAX_RULES = 40
const MAX_PATTERN_LENGTH = 300
const MAX_REPLACEMENT_LENGTH = 1000
const MAX_BOOK_ID_LENGTH = 160
const MAX_RULE_NAME_LENGTH = 60
const MAX_REPLACE_OUTPUT = 8 * 1024 * 1024

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function stringWithin(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  return value.slice(0, max)
}

function sanitizeFlags(value: unknown): string {
  if (typeof value !== 'string') return 'g'
  const unique = [...new Set(value.split('').filter((char) => 'gimsu'.includes(char)))].join('')
  return unique.includes('g') ? unique : `g${unique}`
}

function sanitizeRule(raw: unknown, index: number): ReplaceRule | null {
  if (!isPlainObject(raw)) return null
  const pattern = stringWithin(raw['pattern'], MAX_PATTERN_LENGTH).trim()
  if (pattern.length === 0) return null
  const scope = oneOf(raw['scope'], ['global', 'book'] as const, 'global')
  const bookIdRaw = typeof raw['bookId'] === 'string' ? raw['bookId'].trim().slice(0, MAX_BOOK_ID_LENGTH) : ''
  if (scope === 'book' && bookIdRaw.length === 0) return null
  return {
    id: stringWithin(raw['id'], 80).trim() || `rule-${index + 1}`,
    name: stringWithin(raw['name'], MAX_RULE_NAME_LENGTH).trim() || `规则 ${index + 1}`,
    pattern,
    replacement: stringWithin(raw['replacement'], MAX_REPLACEMENT_LENGTH),
    flags: sanitizeFlags(raw['flags']),
    enabled: raw['enabled'] !== false,
    scope,
    bookId: scope === 'book' ? bookIdRaw : null
  }
}

/** 设置文件可能是手改的 JSON / 旧版本 / null，这里一次性清洗成安全形状。 */
export function sanitizeReaderTextRules(raw: unknown): ReaderTextRules {
  if (!isPlainObject(raw)) return { ...DEFAULT_READER_TEXT_RULES, replaceRules: [] }
  const preset = stringWithin(raw['txtTocPreset'], 40).trim() || DEFAULT_READER_TEXT_RULES.txtTocPreset
  const known = TXT_TOC_PRESETS.some((item) => item.id === preset) ? preset : DEFAULT_READER_TEXT_RULES.txtTocPreset
  const pattern = stringWithin(raw['txtTocPattern'], MAX_PATTERN_LENGTH)
  const rulesRaw = Array.isArray(raw['replaceRules']) ? raw['replaceRules'] : []
  const rules: ReplaceRule[] = []
  const seen = new Set<string>()
  for (let index = 0; index < rulesRaw.length && rules.length < MAX_RULES; index += 1) {
    const rule = sanitizeRule(rulesRaw[index], index)
    if (rule === null || seen.has(rule.id)) continue
    seen.add(rule.id)
    rules.push(rule)
  }
  return { txtTocPreset: known, txtTocPattern: pattern, replaceRules: rules }
}

/** 当前选中的 TXT 目录正则；空串 / 无效值返回 null，由 text.ts 退回内置规则。 */
export function compileTocPattern(presetId: string, customPattern: string): RegExp | null {
  const preset = TXT_TOC_PRESETS.find((item) => item.id === presetId)
  const source = presetId === 'custom' || presetId === 'builtin'
    ? customPattern.trim().length > 0
      ? customPattern
      : preset?.pattern ?? ''
    : preset?.pattern ?? ''
  if (source.length === 0) return null
  try {
    return new RegExp(source, 'm')
  } catch {
    throw new Error('目录规则正则无效，请检查括号与转义')
  }
}

function ruleApplies(rule: ReplaceRule, bookId: string | undefined): boolean {
  if (!rule.enabled) return false
  if (rule.scope === 'global') return true
  return bookId !== undefined && rule.bookId === bookId
}

function compileRule(rule: ReplaceRule): RegExp | null {
  try {
    return new RegExp(rule.pattern, rule.flags)
  } catch {
    return null
  }
}

/**
 * 应用替换规则。无效正则、空文本、超长输出都被跳过，保证阅读主链路不会因一条坏规则中断。
 * 返回 `{ text, applied }`：applied 是真正产生过变化的规则 id，预览与测试都用它。
 */
export function applyReplaceRules(
  text: string,
  rules: readonly ReplaceRule[],
  bookId?: string
): { text: string; applied: string[] } {
  if (text.length === 0) return { text, applied: [] }
  let current = text
  const applied: string[] = []
  for (const rule of rules) {
    if (!ruleApplies(rule, bookId)) continue
    const regex = compileRule(rule)
    if (regex === null) continue
    let next: string
    try {
      next = current.replace(regex, rule.replacement)
    } catch {
      continue
    }
    if (next !== current) {
      applied.push(rule.id)
      current = next.slice(0, MAX_REPLACE_OUTPUT)
    }
  }
  return { text: current, applied }
}

/** 块级应用：图片 / 分隔块不动；文字变了就丢掉 runs，避免行内样式与新文本错位。 */
export function replaceBlocks(
  blocks: readonly NovelBlock[],
  rules: readonly ReplaceRule[],
  bookId?: string
): { blocks: NovelBlock[]; applied: string[] } {
  if (rules.length === 0) return { blocks: blocks.map((block) => block), applied: [] }
  const applied = new Set<string>()
  const out = blocks.map((block): NovelBlock => {
    if (block.type === 'image' || block.type === 'divider') return block
    const result = applyReplaceRules(block.text, rules, bookId)
    for (const id of result.applied) applied.add(id)
    if (result.text === block.text) {
      if (block.runs === undefined) return block
      const runs: NovelRun[] = block.runs.map((run) => ({ ...run }))
      return { ...block, runs }
    }
    return { ...block, text: result.text, runs: undefined }
  })
  return { blocks: out, applied: [...applied] }
}

export interface ReplacePreviewSample {
  /** 命中位置附近的原文 */
  before: string
  /** 同一位置的替换后文本 */
  after: string
  ruleId: string
  ruleName: string
}

export interface ReplacePreview {
  text: string
  matchCount: number
  samples: ReplacePreviewSample[]
  appliedRuleIds: string[]
}

/**
 * 预览：按规则顺序逐步替换，同时收集每条规则的第一处命中片段。
 * 只用于设置页的「预览」，不进入阅读主链路。
 */
export function previewReplace(
  text: string,
  rules: readonly ReplaceRule[],
  bookId?: string,
  maxSamples = 12
): ReplacePreview {
  let current = text
  let matchCount = 0
  const samples: ReplacePreviewSample[] = []
  const appliedRuleIds: string[] = []
  for (const rule of rules) {
    if (!ruleApplies(rule, bookId)) continue
    const regex = compileRule(rule)
    if (regex === null) continue
    let count = 0
    try {
      const global = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`)
      let match: RegExpExecArray | null
      let guard = 0
      while ((match = global.exec(current)) !== null) {
        count += 1
        guard += 1
        if (global.lastIndex === match.index) global.lastIndex += 1
        if (guard > 5000) break
        if (samples.length < maxSamples && count === 1) {
          const start = Math.max(0, match.index - 24)
          const end = Math.min(current.length, match.index + match[0].length + 24)
          const before = current.slice(start, end)
          const replaced = match[0].replace(regex, rule.replacement)
          samples.push({
            before,
            after: `${current.slice(start, match.index)}${replaced}${current.slice(match.index + match[0].length, end)}`,
            ruleId: rule.id,
            ruleName: rule.name
          })
        }
      }
      current = current.replace(regex, rule.replacement).slice(0, MAX_REPLACE_OUTPUT)
    } catch {
      continue
    }
    if (count > 0) {
      matchCount += count
      appliedRuleIds.push(rule.id)
    }
  }
  return { text: current, matchCount, samples, appliedRuleIds }
}
