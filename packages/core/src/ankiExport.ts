/**
 * B13-T82：把词典查询结果导出成 Anki / Yomitan 可导入的卡片文件。
 *
 * 这里只做**纯字符串组装**：不发网络请求、不直接写 Anki、不改用户任何集合。
 * 渲染层负责让用户确认字段映射与预览，再由用户自己复制或保存文件。
 */

export type AnkiFieldKey =
  | 'expression'
  | 'reading'
  | 'meaning'
  | 'sentence'
  | 'source'
  | 'dictionary'
  | 'date'

export type AnkiExportFormat = 'anki-tsv' | 'yomitan-json'

export interface AnkiFieldMapping {
  /** Anki 笔记类型里的字段名，如 Expression / Meaning */
  field: string
  /** 从词条取哪一项 */
  key: AnkiFieldKey
}

export interface AnkiCardSource {
  word: string
  reading?: string
  definition: string
  sentence?: string
  bookTitle?: string
  chapterTitle?: string
  dictionary?: string
  createdAt?: string
}

export const ANKI_FIELD_LABELS: ReadonlyArray<{ key: AnkiFieldKey; label: string }> = [
  { key: 'expression', label: '词条' },
  { key: 'reading', label: '读音' },
  { key: 'meaning', label: '释义' },
  { key: 'sentence', label: '原句' },
  { key: 'source', label: '出处' },
  { key: 'dictionary', label: '词典' },
  { key: 'date', label: '日期' }
]

export const DEFAULT_ANKI_MAPPING: ReadonlyArray<AnkiFieldMapping> = [
  { field: 'Expression', key: 'expression' },
  { field: 'Reading', key: 'reading' },
  { field: 'Meaning', key: 'meaning' },
  { field: 'Sentence', key: 'sentence' },
  { field: 'Source', key: 'source' }
]

/** 把词典释义里的 HTML 压成纯文本，避免把标签带进 Anki 字段。 */
export function plainDefinition(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function valueOf(card: AnkiCardSource, key: AnkiFieldKey): string {
  switch (key) {
    case 'expression':
      return card.word.trim()
    case 'reading':
      return card.reading?.trim() ?? ''
    case 'meaning':
      return plainDefinition(card.definition)
    case 'sentence':
      return card.sentence?.trim() ?? ''
    case 'source': {
      const book = card.bookTitle?.trim() ?? ''
      const chapter = card.chapterTitle?.trim() ?? ''
      if (book.length === 0) return chapter
      return chapter.length === 0 ? book : `${book} · ${chapter}`
    }
    case 'dictionary':
      return card.dictionary?.trim() ?? ''
    case 'date':
      return card.createdAt?.trim() ?? new Date().toISOString().slice(0, 10)
    default:
      return ''
  }
}

/** 统一换行/制表符，防止 TSV 被一道换行劈成两张卡。 */
function oneLine(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/\n/g, '<br>')
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

export interface AnkiExportOptions {
  mapping: ReadonlyArray<AnkiFieldMapping>
  format: AnkiExportFormat
  /** 出现在 Anki 文件头里的分隔符说明；不影响解析 */
  columns?: boolean
}

export function validateAnkiMapping(mapping: ReadonlyArray<AnkiFieldMapping>): string | null {
  if (mapping.length === 0) return '至少保留一个字段'
  const names = new Set<string>()
  const keys = new Set<AnkiFieldKey>()
  for (const item of mapping) {
    const field = item.field.trim()
    if (field.length === 0) return '字段名不能为空'
    if (field.length > 60) return '字段名过长'
    if (names.has(field.toLocaleLowerCase())) return `字段名重复：${field}`
    names.add(field.toLocaleLowerCase())
    if (keys.has(item.key)) return `同一个词条属性被映射了两次：${item.key}`
    keys.add(item.key)
  }
  if (!keys.has('expression')) return '必须保留「词条」字段'
  if (!keys.has('meaning')) return '必须保留「释义」字段'
  return null
}

/**
 * 生成导出文本。
 *
 * - `anki-tsv`：Anki「导入文件」可直接吃的制表符分隔文本，首行是字段名；
 * - `yomitan-json`：Yomitan 的 JSON 卡片数组，键就是用户填的字段名。
 */
export function buildAnkiExport(
  cards: ReadonlyArray<AnkiCardSource>,
  options: AnkiExportOptions
): string {
  const problem = validateAnkiMapping(options.mapping)
  if (problem !== null) throw new Error(problem)
  if (cards.length === 0) throw new Error('没有可导出的词条')

  const mapping = options.mapping.map((item) => ({ field: item.field.trim(), key: item.key }))
  const rows = cards.map((card) => mapping.map((item) => valueOf(card, item.key)))

  if (options.format === 'yomitan-json') {
    const payload = rows.map((row) => {
      const entry: Record<string, string> = {}
      mapping.forEach((item, index) => {
        entry[item.field] = row[index] ?? ''
      })
      return entry
    })
    return JSON.stringify(payload, null, 2)
  }

  const lines: string[] = []
  if (options.columns !== false) lines.push(mapping.map((item) => oneLine(item.field)).join('\t'))
  for (const row of rows) lines.push(row.map((value) => oneLine(value)).join('\t'))
  return `${lines.join('\n')}\n`
}

/** CSV 变体：给只吃逗号分隔的工具留一条路。 */
export function buildAnkiCsv(
  cards: ReadonlyArray<AnkiCardSource>,
  mapping: ReadonlyArray<AnkiFieldMapping>
): string {
  const problem = validateAnkiMapping(mapping)
  if (problem !== null) throw new Error(problem)
  const header = mapping.map((item) => csvCell(item.field.trim())).join(',')
  const rows = cards.map((card) =>
    mapping.map((item) => csvCell(valueOf(card, item.key))).join(',')
  )
  return `${[header, ...rows].join('\n')}\n`
}

/** 预览前 N 行，UI 不需要自己再切一遍。 */
export function previewAnkiExport(
  cards: ReadonlyArray<AnkiCardSource>,
  options: AnkiExportOptions,
  limit = 5
): string[] {
  const text = buildAnkiExport(cards.slice(0, Math.max(1, limit)), options)
  return text.replace(/\n$/, '').split('\n')
}
