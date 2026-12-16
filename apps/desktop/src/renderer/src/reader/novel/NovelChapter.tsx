import { Fragment, memo, useEffect, useState, type CSSProperties } from 'react'
import type { Annotation, NovelBlock, NovelDirection, NovelRun } from '@reader/core'
import { bionicSegments, detectCodeLanguage, novelBlockSpans, sliceTextByAnnotations, tokenizeCode, type CodeTokenKind } from '@reader/core'
import { novelDirectionStyle, type NovelTokens } from './novelTheme'
import { t, useLocale } from '@/lib/i18n'
import { useTouchLayout } from '@/lib/useLayoutTier'

const MONO_FONT = "'SFMono-Regular', 'Cascadia Mono', 'Consolas', 'Menlo', monospace"

/** 语法着色只改颜色，不改字距 / 换行 / 方向；代码块仍由外层强制从左到右。 */
const CODE_COLORS: Record<CodeTokenKind, string> = {
  plain: 'inherit',
  comment: '#7c8a99',
  string: '#b45309',
  keyword: '#7c3aed',
  number: '#0f766e',
  literal: '#0e7490',
  tag: '#be123c',
  attr: '#a16207',
  property: '#1d4ed8',
  variable: '#9333ea',
  operator: '#64748b',
  punctuation: '#64748b'
}

function HighlightedCode({ text, info }: { text: string; info: string | undefined }): JSX.Element {
  const language = detectCodeLanguage(info)
  const tokens = tokenizeCode(text, language)
  return (
    <>
      {tokens.map((token, index) => (
        <span key={index} style={token.kind === 'plain' ? undefined : { color: CODE_COLORS[token.kind] }}>
          {token.text}
        </span>
      ))}
    </>
  )
}

/** B8：仿生阅读。只把西文词前缀包进 <b>，中文、标点与 URL 原样保留。 */
function BionicText({ text, enabled }: { text: string; enabled: boolean }): JSX.Element {
  if (!enabled) return <>{text}</>
  return (
    <>
      {bionicSegments(text).map((part, index) =>
        part.bold ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>
      )}
    </>
  )
}

/** 把 EPUB 里保留下来的行内样式落到 span 上；没有 runs 时退回纯文本。 */
function RunText({
  block,
  style,
  bionic = false,
  clamp
}: {
  block: NovelBlock
  style?: CSSProperties
  bionic?: boolean
  clamp?: MobileFontClamp
}): JSX.Element {
  if (block.runs === undefined || block.runs.length === 0) {
    return <BionicText text={block.text} enabled={bionic} />
  }
  return (
    <>
      {block.runs.map((run, index) => (
        <span key={index} style={runStyle(run, style, clamp)}>
          <BionicText text={run.text} enabled={bionic} />
        </span>
      ))}
    </>
  )
}

/**
 * 手机树正文字号收敛（第十六批）。
 *
 * EPUB 的字号（内联 style 或外部 CSS）会被解析器合并进每个 run —— 包括
 * `<p>` / `<div>` 块级声明。真机上「作者：」「≡≡≡」等行因此被撑到 60px+。
 * 桌面树不启用，保持 EPUB 原样；手机树按块上下文把绝对字号压回上限：
 *  - 正文 / 引用 / 代码：不超过基准正文（maxEm = 1）；
 *  - 标题：不超过基准正文的 1.6 倍（标题块自身的 scale 最大 1.42）。
 * 相对单位（em / rem / %）按所在块的 em 上下文换算：标题 scale、引用 0.94、
 * 代码 0.86。pt 等解析器本就丢弃的单位不会进到这里。
 */
interface MobileFontClamp {
  basePx: number
  contextEm: number
  maxEm: number
}

function clampRunFontSize(raw: string | number, clamp: MobileFontClamp): string | number {
  if (typeof raw === 'number') return raw
  const match = /^(\d+(?:\.\d+)?)(px|em|rem|%)?$/i.exec(raw.trim())
  if (match === null) return raw
  const value = Number(match[1])
  const unit = (match[2] ?? 'px').toLowerCase()
  const contextPx = clamp.basePx * clamp.contextEm
  const absolutePx =
    unit === 'px' ? value : unit === '%' ? (value / 100) * contextPx : value * contextPx
  const capPx = clamp.basePx * clamp.maxEm
  if (!Number.isFinite(absolutePx) || absolutePx <= 0 || absolutePx <= capPx) return raw
  return `${Math.round(capPx * 100) / 100}px`
}

function runStyle(
  run: NovelRun,
  base?: CSSProperties,
  clamp?: MobileFontClamp
): CSSProperties {
  const declaredFontSize = run.fontSize ?? base?.fontSize
  return {
    ...base,
    color: run.color ?? base?.color,
    background: run.background ?? undefined,
    fontWeight: run.bold === true ? 700 : base?.fontWeight,
    fontStyle: run.italic === true ? 'italic' : base?.fontStyle,
    textDecoration: run.underline === true ? 'underline' : base?.textDecoration,
    fontFamily: run.fontFamily ?? base?.fontFamily,
    fontSize:
      clamp !== undefined && declaredFontSize !== undefined
        ? clampRunFontSize(declaredFontSize, clamp)
        : declaredFontSize
  }
}

const ANNOTATION_BG: Record<Annotation['color'], string> = {
  yellow: 'rgba(250, 204, 21, 0.36)',
  green: 'rgba(74, 222, 128, 0.30)',
  blue: 'rgba(96, 165, 250, 0.32)',
  pink: 'rgba(244, 114, 182, 0.28)',
  purple: 'rgba(167, 139, 250, 0.32)'
}

const ANNOTATION_LINE: Record<Annotation['color'], string> = {
  yellow: '#d97706',
  green: '#16a34a',
  blue: '#2563eb',
  pink: '#db2777',
  purple: '#7c3aed'
}

/** 把一段文字按声明的 runs 切出来；没有 runs 直接返回整段。 */
function textSlicesFromRuns(
  block: NovelBlock,
  start: number,
  end: number
): Array<{ text: string; run: NovelRun | null }> {
  if (start >= end) return []
  if (block.runs === undefined || block.runs.length === 0) {
    return [{ text: block.text.slice(start, end), run: null }]
  }
  const out: Array<{ text: string; run: NovelRun | null }> = []
  let offset = 0
  for (const run of block.runs) {
    const runStart = offset
    const runEnd = offset + run.text.length
    offset = runEnd
    const localStart = Math.max(start, runStart)
    const localEnd = Math.min(end, runEnd)
    if (localEnd <= localStart) continue
    out.push({
      text: run.text.slice(localStart - runStart, localEnd - runStart),
      run
    })
  }
  return out
}

function AnnotatedText({
  block,
  blockStart,
  annotations,
  style,
  bionic = false,
  clamp,
  onAnnotationClick
}: {
  block: NovelBlock
  blockStart: number
  annotations: readonly Annotation[]
  style?: CSSProperties
  bionic?: boolean
  clamp?: MobileFontClamp
  onAnnotationClick?: (id: string) => void
}): JSX.Element {
  const segments = sliceTextByAnnotations(block.text, blockStart, annotations)
  if (!annotations.some((item) => item.deletedAt === null)) {
    return <RunText block={block} style={style} bionic={bionic} clamp={clamp} />
  }
  let cursor = 0
  return (
    <>
      {segments.map((segment, index) => {
        const from = cursor
        const to = cursor + segment.text.length
        cursor = to
        const slices = textSlicesFromRuns(block, from, to)
        const active = segment.annotationIds.length > 0
          ? annotations.find((item) => item.id === segment.annotationIds[segment.annotationIds.length - 1])
          : undefined
        const content = slices.map((slice, sliceIndex) => (
          <span
            key={sliceIndex}
            style={runStyle(slice.run ?? ({} as NovelRun), style, clamp)}
          >
            <BionicText text={slice.text} enabled={bionic} />
          </span>
        ))
        if (active === undefined || active.deletedAt !== null) {
          return <span key={index}>{content}</span>
        }
        return (
          <mark
            key={index}
            data-annotation-id={active.id}
            title={active.quote}
            onClick={() => onAnnotationClick?.(active.id)}
            style={{
              background: ANNOTATION_BG[active.color],
              color: 'inherit',
              padding: 0,
              borderRadius: 2,
              textDecoration: active.kind === 'underline' ? 'underline' : undefined,
              textDecorationColor: ANNOTATION_LINE[active.color],
              textDecorationThickness: '2px',
              cursor: 'pointer'
            }}
          >
            {content}
          </mark>
        )
      })}
    </>
  )
}

/** 章节内嵌图片：按资源名取字节 → Blob URL，卸载时释放。 */
function NovelImage({
  bookId,
  resource,
  alt,
  tokens
}: {
  bookId: string
  resource: string
  alt: string
  tokens: NovelTokens
}): JSX.Element {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    let created: string | null = null
    setUrl(null)
    setFailed(false)
    window.reader.novel
      .resource(bookId, resource)
      .then((payload) => {
        if (cancelled) return
        if (!payload) {
          setFailed(true)
          return
        }
        // 复制成独立视图，避免 IPC 缓冲被 detach
        const bytes = new Uint8Array(payload.data)
        const blob = new Blob([bytes], { type: payload.mediaType || 'image/png' })
        created = URL.createObjectURL(blob)
        setUrl(created)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [bookId, resource, attempt])

  if (failed) {
    return (
      <div
        className="mx-auto flex max-w-full items-center justify-center rounded-control px-4 py-6 text-footnote"
        style={{ background: tokens.quoteBg, color: tokens.sub }}
        role="note"
      >
        {t('image.load-failed')}<button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="ml-2 underline decoration-dotted underline-offset-2 transition-opacity hover:opacity-70"
        >
          {t('common.retry')}</button>
      </div>
    )
  }

  if (!url) {
    return (
      <div
        className="mx-auto h-[140px] max-w-[60%] animate-pulse rounded-control"
        style={{ background: tokens.quoteBg }}
      />
    )
  }

  return (
    <img
      src={url}
      alt={alt || t('novel.illustration')}
      draggable={false}
      className="mx-auto block max-w-full select-none rounded-control"
      onError={() => setFailed(true)}
    />
  )
}

function BlockView({
  block,
  index,
  blockStart,
  bookId,
  tokens,
  fontSize,
  mobile,
  bionic,
  annotations,
  onAnnotationClick
}: {
  block: NovelBlock
  index: number
  blockStart: number
  bookId: string
  tokens: NovelTokens
  fontSize: number
  /** 手机树：收敛 EPUB 自带字号；桌面树为 false，行为不变。 */
  mobile: boolean
  bionic: boolean
  annotations: readonly Annotation[]
  onAnnotationClick?: (id: string) => void
}): JSX.Element | null {
  // 正文 / 引用 / 代码的 run 字号上限都是基准正文；标题按 1.6 倍。
  const bodyClamp: MobileFontClamp | undefined = mobile
    ? { basePx: fontSize, contextEm: 1, maxEm: 1 }
    : undefined
  switch (block.type) {
    case 'paragraph':
      return (
        <p
          data-novel-block={index}
          style={{
            margin: 0,
            // 逻辑属性：竖排下块轴是水平的，段距必须落在「左侧」而不是下方
            marginBlockEnd: '0.72em',
            textIndent: '2em',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word'
          }}
        >
          <AnnotatedText
            block={block}
            blockStart={blockStart}
            annotations={annotations}
            bionic={bionic}
            clamp={bodyClamp}
            onAnnotationClick={onAnnotationClick}
          />
        </p>
      )

    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level ?? 2))
      const scale = level === 1 ? 1.42 : level === 2 ? 1.24 : level === 3 ? 1.12 : 1.04
      // 标题块自身最大 1.42em；EPUB 写在 run 上的字号按 1.6 倍正文封顶。
      const headingClamp: MobileFontClamp | undefined = mobile
        ? { basePx: fontSize, contextEm: scale, maxEm: 1.6 }
        : undefined
      return (
        <p
          role="heading"
          aria-level={level}
          data-novel-block={index}
          style={{
            margin: 0,
            marginBlockStart: '1.4em',
            marginBlockEnd: '0.6em',
            fontSize: `${scale}em`,
            fontWeight: 600,
            lineHeight: 1.45,
            textIndent: 0
          }}
        >
          <AnnotatedText
            block={block}
            blockStart={blockStart}
            annotations={annotations}
            clamp={headingClamp}
            onAnnotationClick={onAnnotationClick}
          />
        </p>
      )
    }

    case 'quote': {
      const quoteClamp: MobileFontClamp | undefined = mobile
        ? { basePx: fontSize, contextEm: 0.94, maxEm: 1 }
        : undefined
      return (
        <blockquote
          data-novel-block={index}
          style={{
            margin: 0,
            marginBlockEnd: '1em',
            paddingBlock: '0.45em',
            paddingInline: '0.9em',
            // 逻辑属性，不用 borderLeft：`direction: rtl` 下引用条必须跟着跑到
            // 起始边（右侧）。写死 borderLeft 会让引用条留在左边、与右对齐的
            // 正文脱节，肉眼一看就知道坏了（REQ-06.12）。
            borderInlineStart: `3px solid ${tokens.line}`,
            background: tokens.quoteBg,
            borderStartStartRadius: 4,
            borderStartEndRadius: 4,
            fontSize: '0.94em',
            color: tokens.sub,
            whiteSpace: 'pre-wrap'
          }}
        >
          <AnnotatedText
            block={block}
            blockStart={blockStart}
            annotations={annotations}
            style={{ color: tokens.sub }}
            bionic={bionic}
            clamp={quoteClamp}
            onAnnotationClick={onAnnotationClick}
          />
        </blockquote>
      )
    }

    case 'pre': {
      const preClamp: MobileFontClamp | undefined = mobile
        ? { basePx: fontSize, contextEm: 0.86, maxEm: 1 }
        : undefined
      return (
        <div
          style={{
            margin: 0,
            marginBlockEnd: '1em',
            paddingBlock: '0.8em',
            paddingInline: '1em',
            background: tokens.codeBg,
            borderRadius: 8,
            overflowX: 'auto'
          }}
        >
          <pre
            data-novel-block={index}
            style={{
              margin: 0,
              fontFamily: MONO_FONT,
              fontSize: '0.86em',
              lineHeight: 1.6,
              whiteSpace: 'pre',
              color: tokens.text,
              // 代码块**永远**从左到右：rtl 会把运算符位置、缩进方向一起翻掉，
              // 读起来是乱码级错误，而代码本身没有「从右往左」这种语言。
              // 这两行在 ltr 下与默认值等价，所以不需要条件判断。
              direction: 'ltr',
              writingMode: 'horizontal-tb',
              textAlign: 'left'
            }}
          >
            {annotations.some(
              (annotation) =>
                annotation.startOffset !== null &&
                annotation.endOffset !== null &&
                annotation.endOffset > blockStart &&
                annotation.startOffset < blockStart + block.text.length
            ) ? (
              <AnnotatedText
                block={block}
                blockStart={blockStart}
                annotations={annotations}
                style={{ color: tokens.text }}
                clamp={preClamp}
                onAnnotationClick={onAnnotationClick}
              />
            ) : (
              <HighlightedCode text={block.text} info={block.language} />
            )}
          </pre>
        </div>
      )
    }

    case 'divider':
      return (
        <div
          data-novel-divider={index}
          style={{ marginBlock: '1.6em', display: 'flex', justifyContent: 'center' }}
        >
          <span
            data-novel-divider-line={index}
            style={{ display: 'block', inlineSize: '40%', blockSize: 1, background: tokens.line }}
          />
        </div>
      )

    case 'image':
      if (!block.resource) {
        return block.text ? <p style={{ margin: 0,
            // 逻辑属性：竖排下块轴是水平的，段距必须落在「左侧」而不是下方
            marginBlockEnd: '0.72em', textIndent: 0 }}>{block.text}</p> : null
      }
      return (
        <div style={{ marginBlock: '1em' }} key={`img-${index}`}>
          <NovelImage
            bookId={bookId}
            resource={block.resource}
            alt={block.text}
            tokens={tokens}
          />
        </div>
      )

    default:
      return block.text ? <p style={{ margin: 0, marginBlockEnd: '0.72em' }}>{block.text}</p> : null
  }
}

export const NovelChapterBody = memo(function NovelChapterBody({
  bookId,
  chapterIndex,
  blocks,
  tokens,
  fontSize,
  fontFamily,
  lineHeight,
  direction,
  annotations = [],
  bionic = false,
  focusMode = false,
  focusActiveBlock = null,
  focusActiveChapter = null,
  onAnnotationClick
}: {
  bookId: string
  /** 当前章节号；滚动模式用来判断焦点段落在哪一章 */
  chapterIndex: number
  blocks: NovelBlock[]
  tokens: NovelTokens
  fontSize: number
  /** 正文字体栈（来自阅读设置，按书保存） */
  fontFamily?: string
  /** 行距倍数（来自阅读设置，按书保存） */
  lineHeight?: number
  /** 排版方向：只有 rtl 会改变正文的行内轴；ltr / vertical 不加任何样式 */
  direction: NovelDirection
  /** 本章标注：按章节扁平字符偏移渲染；不传就是无标注的普通正文 */
  annotations?: readonly Annotation[]
  /** B8：仿生阅读 */
  bionic?: boolean
  /** B8：段落聚焦；鼠标所在段保持清晰，其余段淡化 */
  focusMode?: boolean
  /** 全局焦点段（可为空）；由阅读器统一持有，滚动时跨章只亮一段 */
  focusActiveBlock?: number | null
  focusActiveChapter?: number | null
  onAnnotationClick?: (id: string) => void
}): JSX.Element {
  // 本组件是 memo：不订阅语言的话，切语言后正文里的「插图」等固定文案会停在旧语言
  useLocale()
  // 手机树才收敛 EPUB 字号；桌面树（含平板宽窗）保持原排版。
  const mobile = useTouchLayout()
  const spans = novelBlockSpans(blocks)
  const hasFocus = focusMode && focusActiveBlock !== null
  const chapterFocused = hasFocus && focusActiveChapter === chapterIndex

  return (
    <div
      data-testid="novel-chapter-body"
      data-lp-novel-body="true"
      data-novel-direction={direction}
      data-novel-focus-mode={focusMode ? 'true' : 'false'}
      data-novel-focus-active={chapterFocused ? focusActiveBlock : ''}
      style={{
        fontSize: `${fontSize}px`,
        lineHeight: lineHeight ?? 1.9,
        fontFamily,
        color: tokens.text,
        // direction 只加在**正文容器**上，绝不加在滚动容器上：
        // `overflow-y-auto` 的元素一旦拿到 `direction: rtl`，横向原点会翻到右边，
        // `scrollLeft` 变成非 0（甚至为负）、滚动条跑到左边 —— 直接违反
        // REQ-06.12「scrollLeft 恒为 0」。这里离滚动容器还隔一层包裹层，
        // 它只改行内轴（段落对齐 / 引用条起始边），不改块轴（章节仍自上而下）。
        ...novelDirectionStyle(direction)
      }}
    >
      {blocks.map((block, index) => {
        const body = (
          <BlockView
            block={block}
            index={index}
            blockStart={spans[index]?.start ?? 0}
            bookId={bookId}
            tokens={tokens}
            fontSize={fontSize}
            mobile={mobile}
            bionic={bionic}
            annotations={annotations}
            onAnnotationClick={onAnnotationClick}
          />
        )
        if (!focusMode) {
          return <Fragment key={index}>{body}</Fragment>
        }
        const dimmed = hasFocus && !(chapterFocused && focusActiveBlock === index)
        return (
          <div
            key={index}
            data-novel-focus-block={index}
            data-novel-focus-dimmed={dimmed ? 'true' : 'false'}
            style={{
              opacity: dimmed ? 0.3 : 1,
              transition: 'opacity 140ms ease-out'
            }}
          >
            {body}
          </div>
        )
      })}
    </div>
  )
})
