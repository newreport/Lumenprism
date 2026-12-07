/**
 * B13-T84：章节思维导图的纯逻辑。
 *
 * 模型只负责「把这一块文本变成 Mermaid mindmap」，切块、拼接、清洗和
 * 「失败可重试」的状态都在这里定义。长章节按段落切，不切断句子。
 */

export const MINDMAP_CHUNK_CHARS = 6000
export const MINDMAP_MAX_CHUNKS = 24

export interface MindMapChunk {
  index: number
  total: number
  text: string
  /** 原文超长被截断时，最后一块带这个标记（提示用户导图只覆盖前半章） */
  truncated?: boolean
}

/** 按段落/换行切块；单段超长时按句号硬切，保证不会超过 maxChars 太多。 */
export function chunkChapterForMindMap(
  text: string,
  maxChars = MINDMAP_CHUNK_CHARS
): MindMapChunk[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (normalized.length === 0) return []
  const limit = Math.max(800, maxChars)
  const paragraphs = normalized.split(/\n{2,}/)
  const pieces: string[] = []
  let buffer = ''

  const flush = (): void => {
    const value = buffer.trim()
    if (value.length > 0) pieces.push(value)
    buffer = ''
  }

  for (const paragraph of paragraphs) {
    const clean = paragraph.trim()
    if (clean.length === 0) continue
    if (clean.length > limit) {
      flush()
      let rest = clean
      while (rest.length > limit) {
        let cut = limit
        const window = rest.slice(0, limit)
        const lastStop = Math.max(
          window.lastIndexOf('。'),
          window.lastIndexOf('！'),
          window.lastIndexOf('？'),
          window.lastIndexOf('. '),
          window.lastIndexOf('；')
        )
        if (lastStop > limit * 0.4) cut = lastStop + 1
        pieces.push(rest.slice(0, cut).trim())
        rest = rest.slice(cut).trim()
      }
      if (rest.length > 0) buffer = rest
      continue
    }
    if (buffer.length + clean.length + 2 > limit) flush()
    buffer = buffer.length === 0 ? clean : `${buffer}\n\n${clean}`
  }
  flush()

  const limited = pieces.slice(0, MINDMAP_MAX_CHUNKS)
  const cut = pieces.length > limited.length
  return limited.map((part, index) => ({
    index,
    total: limited.length,
    text: part,
    ...(cut && index === limited.length - 1 ? { truncated: true } : {})
  }))
}

/** 每一块给模型的指令。root 只在第一块出现，后续块作为分支补充。 */
export function mindMapPrompt(chunk: MindMapChunk, bookTitle: string, chapterTitle: string): string {
  const header = [
    bookTitle.trim().length > 0 ? `书名：${bookTitle.trim()}` : '',
    chapterTitle.trim().length > 0 ? `章节：${chapterTitle.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n')
  const root =
    chunk.index === 0
      ? '请以章节主题为根节点。'
      : '这是同一章的后半部分，不要重复根节点，只输出可以接到已有导图上的分支。'
  const truncationNote = chunk.truncated ? '注意：本章原文过长，本块之后还有未纳入的段落；请只整理已给出的内容。' : ''
  return `${header}\n${root}\n${truncationNote === '' ? '' : `${truncationNote}\n`}请把下面的原文整理成一张 Mermaid mindmap。要求：\n1. 只输出一个 \`\`\`mermaid 代码块，不要输出其他解释；\n2. 根节点使用 ((章节主题)) 语法；\n3. 每个节点不超过 24 个字，保留人物、地点、事件因果；\n4. 不要编造原文没有的信息。\n【原文开始】\n${chunk.text}\n【原文结束】`
}

const MERMAID_BLOCK = /```mermaid\s*([\s\S]*?)```/i

/** 从模型输出里抽出 mermaid 代码块；没有代码块时把裸文本当作 mermaid。 */
export function extractMermaid(raw: string): string {
  const match = MERMAID_BLOCK.exec(raw)
  const body = (match?.[1] ?? raw).trim()
  if (body.length === 0) return ''
  return body.startsWith('mindmap') ? body : `mindmap\n${body}`
}

/** 合并多块结果：保留第一块的根，后续块若也带 mindmap 头则去掉。 */
export function mergeMindMapChunks(parts: ReadonlyArray<string>): string {
  const cleaned = parts
    .map((part) => extractMermaid(part))
    .filter((part) => part.length > 0)
    .map((part, index) => {
      if (index === 0) return part
      return part.replace(/^mindmap\s*\n?/i, '')
    })
  if (cleaned.length === 0) return ''
  return cleaned.join('\n')
}

/**
 * Mermaid 的安全兜底：节点文本里出现未转义的括号/引号时，Mermaid 会整张图报错。
 * 这里只处理最常见的一种 —— 把 `((` / `))` 之外的半角括号换成全角，避免解析器误判。
 */
export function sanitizeMermaid(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (trimmed.length === 0 || trimmed.startsWith('mindmap') || trimmed.startsWith('%%')) {
        return line
      }
      // 先保护成对的 (( )) —— 这是 mindmap 的根节点 / 圆形节点语法，不能被拆开
      const protectedLine = line
        .replace(/\(\(/g, '\u0001')
        .replace(/\)\)/g, '\u0002')
        .replace(/\((?!\()/g, '（')
        .replace(/\)(?![)])/g, '）')
      return protectedLine.replace(/\u0001/g, '((').replace(/\u0002/g, '))')
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
    .trim()
}
