import { memo, useEffect, useState, type CSSProperties } from 'react'
import type { NovelBlock, NovelDirection, NovelRun } from '@reader/core'
import { novelDirectionStyle, type NovelTokens } from './novelTheme'
import { t, useLocale } from '@/lib/i18n'

const MONO_FONT = "'SFMono-Regular', 'Cascadia Mono', 'Consolas', 'Menlo', monospace"

/** 把 EPUB 里保留下来的行内样式落到 span 上；没有 runs 时退回纯文本。 */
function RunText({ block, style }: { block: NovelBlock; style?: CSSProperties }): JSX.Element {
  if (block.runs === undefined || block.runs.length === 0) {
    return <>{block.text}</>
  }
  return (
    <>
      {block.runs.map((run, index) => (
        <span key={index} style={runStyle(run, style)}>
          {run.text}
        </span>
      ))}
    </>
  )
}

function runStyle(run: NovelRun, base?: CSSProperties): CSSProperties {
  return {
    ...base,
    color: run.color ?? base?.color,
    background: run.background ?? undefined,
    fontWeight: run.bold === true ? 700 : base?.fontWeight,
    fontStyle: run.italic === true ? 'italic' : base?.fontStyle,
    textDecoration: run.underline === true ? 'underline' : base?.textDecoration,
    fontFamily: run.fontFamily ?? base?.fontFamily,
    fontSize: run.fontSize ?? base?.fontSize
  }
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
        className="mx-auto flex max-w-full items-center justify-center rounded-md px-4 py-6 text-[12px]"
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
        className="mx-auto h-[140px] max-w-[60%] animate-pulse rounded-md"
        style={{ background: tokens.quoteBg }}
      />
    )
  }

  return (
    <img
      src={url}
      alt={alt || t('novel.illustration')}
      draggable={false}
      className="mx-auto block max-w-full select-none rounded-[6px]"
      onError={() => setFailed(true)}
    />
  )
}

function BlockView({
  block,
  index,
  bookId,
  tokens,
  fontSize
}: {
  block: NovelBlock
  index: number
  bookId: string
  tokens: NovelTokens
  fontSize: number
}): JSX.Element | null {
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
          <RunText block={block} />
        </p>
      )

    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level ?? 2))
      const scale = level === 1 ? 1.42 : level === 2 ? 1.24 : level === 3 ? 1.12 : 1.04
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
          <RunText block={block} />
        </p>
      )
    }

    case 'quote':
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
          <RunText block={block} style={{ color: tokens.sub }} />
        </blockquote>
      )

    case 'pre':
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
            <RunText block={block} style={{ color: tokens.text }} />
          </pre>
        </div>
      )

    case 'divider':
      return (
        <div style={{ marginBlock: '1.6em', display: 'flex', justifyContent: 'center' }}>
          <span style={{ display: 'block', inlineSize: '40%', blockSize: 1, background: tokens.line }} />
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
  blocks,
  tokens,
  fontSize,
  fontFamily,
  lineHeight,
  direction
}: {
  bookId: string
  blocks: NovelBlock[]
  tokens: NovelTokens
  fontSize: number
  /** 正文字体栈（来自阅读设置，按书保存） */
  fontFamily?: string
  /** 行距倍数（来自阅读设置，按书保存） */
  lineHeight?: number
  /** 排版方向：只有 rtl 会改变正文的行内轴；ltr / vertical 不加任何样式 */
  direction: NovelDirection
}): JSX.Element {
  // 本组件是 memo：不订阅语言的话，切语言后正文里的「插图」等固定文案会停在旧语言
  useLocale()
  return (
    <div
      data-testid="novel-chapter-body"
      data-novel-direction={direction}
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
      {blocks.map((block, index) => (
        <BlockView
          key={index}
          block={block}
          index={index}
          bookId={bookId}
          tokens={tokens}
          fontSize={fontSize}
        />
      ))}
    </div>
  )
})
