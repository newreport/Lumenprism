/**
 * B8 阅读辅助的纯函数。
 *
 * 这里只做「文字怎么切、标尺落在哪」两件事，不碰 DOM、不做持久化：
 * 渲染层据此渲染，Node / 移动端也能复用同一套判定。
 */

export interface BionicSegment {
  readonly text: string
  readonly bold: boolean
}

/** 西文单词（含数字、带重音字母、内部连字符 / 撇号），CJK 原样保留。 */
const BIONIC_WORD = /[A-Za-z0-9\u00c0-\u024f]+(?:['’\-][A-Za-z0-9\u00c0-\u024f]+)*/g

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.42
  return Math.min(0.6, Math.max(0.2, value))
}

/**
 * 把一段文字切成「加粗前缀 / 普通后缀」片段。
 *
 * 只对含拉丁字母或数字的词生效，中文保持原样：仿生阅读的落眼点依赖
 * 单词边界，逐字加粗中文只会让版面更吵，不会更快。
 */
export function bionicSegments(text: string, intensity = 0.42): BionicSegment[] {
  if (text.length === 0) return []
  const ratio = clampRatio(intensity)
  const parts = text.split(new RegExp(`(${BIONIC_WORD.source})`, 'g'))
  const out: BionicSegment[] = []

  const push = (value: string, bold: boolean): void => {
    if (value.length === 0) return
    const last = out[out.length - 1]
    if (last !== undefined && last.bold === bold) {
      out[out.length - 1] = { text: last.text + value, bold }
    } else {
      out.push({ text: value, bold })
    }
  }

  for (const part of parts) {
    if (part.length === 0) continue
    if (!new RegExp(`^${BIONIC_WORD.source}$`).test(part) || part.length < 2) {
      push(part, false)
      continue
    }
    // 至少留一个字母不被加粗：整词加粗等于没加粗，还会把词读成一块黑。
    const prefix = Math.min(part.length - 1, Math.max(1, Math.round(part.length * ratio)))
    push(part.slice(0, prefix), true)
    push(part.slice(prefix), false)
  }
  return out
}

export const READING_RULER_HEIGHT = 44

/**
 * 阅读标尺的纵向位置：鼠标居中，上下夹在可视区内。
 *
 * 返回的是标尺顶边，调用方直接用 `top: rulerTopForPointer(...)`。
 */
export function rulerTopForPointer(
  pointerY: number,
  viewportHeight: number,
  rulerHeight = READING_RULER_HEIGHT
): number {
  const safeViewport = Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0)
  const safeHeight = Math.max(0, Math.min(rulerHeight, safeViewport))
  if (safeViewport === 0) return 0
  const raw = (Number.isFinite(pointerY) ? pointerY : 0) - safeHeight / 2
  return Math.min(Math.max(0, safeViewport - safeHeight), Math.max(0, raw))
}
