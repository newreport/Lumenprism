/**
 * 小说 TTS（内置「小说朗读」插件能力，插件 id: novel-tts）。
 *
 * 宿主侧实现：Web Speech / 系统语音。逐字高亮用 CSS Custom Highlight API，
 * 不往正文里插几万个 `<span>` —— 那会把一章的 DOM 体积翻十倍，滚动直接坏掉。
 *
 * 引擎说明（必须诚实）：当前只接通系统语音（Windows SAPI，CPU）。
 * 本地 GPU / 核显推理需要随包分发 ONNX/TensorRT 模型与运行库，本轮没有模型，
 * 所以 UI 只宣称「系统语音」，不会把 CPU 合成冒充 GPU。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NovelBlock } from '@reader/core'
import { t } from '../../../../shared/i18n'

const HIGHLIGHT_NAME = 'lp-tts'
const DEFAULT_RATE = 1
const FALLBACK_CPS = 13.5

export interface NovelTtsOptions {
  bookId: string
  chapterIndex: number
  /** 当前章的结构化块；chapterIndex 对应的章还没加载时传 null */
  blocks: NovelBlock[] | null
  scrollerRef: React.RefObject<HTMLDivElement | null>
  /** 读到的字已经离开当前屏（左右翻页）时，向后翻一页 */
  onAdvancePage(): boolean
  /** 当前章读完：请求加载下一章 */
  onNextChapter(): boolean
  onUserAction?(): void
}

export interface NovelTtsController {
  supported: boolean
  speaking: boolean
  paused: boolean
  rate: number
  voiceUri: string
  voices: SpeechSynthesisVoice[]
  highlight: boolean
  engineLabel: string
  toggle(): void
  startAt(blockIndex: number, charOffset?: number): void
  stop(): void
  resume(): void
  setRate(value: number): void
  setVoice(uri: string): void
  setHighlight(value: boolean): void
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? fallback : raw === 'true'
  } catch {
    return fallback
  }
}

function readNumber(key: string, fallback: number): number {
  try {
    const value = Number(window.localStorage.getItem(key))
    return Number.isFinite(value) ? value : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 隐私模式下写不进去不影响本次朗读
  }
}

/** 在某一文本节点里找全局字符偏移，返回可高亮的 Range。 */
function rangeAt(root: HTMLElement, offset: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let consumed = 0
  let node = walker.nextNode()
  while (node !== null) {
    const length = node.textContent?.length ?? 0
    if (offset < consumed + length) {
      const range = document.createRange()
      const local = Math.max(0, offset - consumed)
      range.setStart(node, Math.min(local, length))
      range.setEnd(node, Math.min(local + 1, length))
      return range
    }
    consumed += length
    node = walker.nextNode()
  }
  return null
}

function clearHighlight(): void {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  registry?.delete(HIGHLIGHT_NAME)
}

function applyHighlight(range: Range): void {
  const css = CSS as unknown as {
    highlights?: Map<string, unknown>
    Highlight?: new (...ranges: Range[]) => unknown
  }
  if (css.highlights === undefined || css.Highlight === undefined) return
  css.highlights.set(HIGHLIGHT_NAME, new css.Highlight(range))
}

export function useNovelTts(options: NovelTtsOptions): NovelTtsController {
  const { bookId, chapterIndex, blocks, scrollerRef, onAdvancePage, onNextChapter, onUserAction } =
    options
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window

  const [speaking, setSpeaking] = useState(false)
  const [paused, setPaused] = useState(false)
  const [rate, setRateState] = useState(() => readNumber('lumenprism.tts.rate', DEFAULT_RATE))
  const [voiceUri, setVoiceUriState] = useState(() => {
    try {
      return window.localStorage.getItem('lumenprism.tts.voice') ?? ''
    } catch {
      return ''
    }
  })
  const [highlight, setHighlightState] = useState(() => readBool('lumenprism.tts.highlight', true))
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])

  const blocksRef = useRef(blocks)
  blocksRef.current = blocks
  const rateRef = useRef(rate)
  rateRef.current = rate
  const voiceRef = useRef(voiceUri)
  voiceRef.current = voiceUri
  const highlightRef = useRef(highlight)
  highlightRef.current = highlight
  const chapterRef = useRef(chapterIndex)
  chapterRef.current = chapterIndex
  const speakingRef = useRef(false)
  const pendingNextRef = useRef(false)
  const blockRef = useRef(0)
  const fallbackTimer = useRef<number | null>(null)
  const followRaf = useRef<number | null>(null)
  const lastBoundaryRef = useRef(performance.now())

  const voicesMemo = useMemo(() => {
    if (!supported) return []
    const all = window.speechSynthesis.getVoices()
    const zh = all.filter((voice) => /zh|cmn|Chinese/i.test(voice.lang))
    return zh.length > 0 ? zh : all
  }, [supported, voices])

  useEffect(() => {
    if (!supported) return
    const update = (): void => setVoices([...window.speechSynthesis.getVoices()])
    update()
    window.speechSynthesis.addEventListener('voiceschanged', update)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', update)
  }, [supported])

  const stopTimers = useCallback(() => {
    if (fallbackTimer.current !== null) {
      window.clearInterval(fallbackTimer.current)
      fallbackTimer.current = null
    }
    if (followRaf.current !== null) {
      window.cancelAnimationFrame(followRaf.current)
      followRaf.current = null
    }
  }, [])

  /** 高亮当前字，并让它在视口里可见；左右分页时翻到下一页。 */
  const mark = useCallback(
    (blockIndex: number, charIndex: number) => {
      const scroller = scrollerRef.current
      const chapterNode = document.querySelector<HTMLElement>(
        `[data-novel-chapter="${chapterRef.current}"]`
      )
      const node = chapterNode?.querySelector<HTMLElement>(
        `[data-novel-block="${blockIndex}"]`
      )
      if (node === null || node === undefined) return
      const range = rangeAt(node, charIndex)
      if (range === null) return
      if (highlightRef.current) applyHighlight(range)

      if (scroller === null) return
      const rect = range.getBoundingClientRect()
      const box = scroller.getBoundingClientRect()
      if (rect.height === 0 && rect.width === 0) return
      const horizontal =
        scroller.scrollWidth > scroller.clientWidth + 2
      if (horizontal) {
        if (rect.right > box.right - 12 || rect.left < box.left + 12) onAdvancePage()
        return
      }
      if (rect.bottom > box.bottom - 24) {
        scroller.scrollTop += rect.bottom - box.bottom + Math.min(160, box.height * 0.32)
      } else if (rect.top < box.top + 16) {
        scroller.scrollTop -= box.top - rect.top + 24
      }
    },
    [onAdvancePage, scrollerRef]
  )

  const speakBlock = useCallback(
    (index: number, fromChar = 0) => {
      if (!supported) return
      const list = blocksRef.current
      if (list === null) return
      if (index >= list.length) {
        setSpeaking(false)
        speakingRef.current = false
        stopTimers()
        clearHighlight()
        if (onNextChapter()) {
          pendingNextRef.current = true
          setSpeaking(true)
          speakingRef.current = true
        }
        return
      }
      const block = list[index]
      const text = block?.text ?? ''
      if (text.trim().length === 0) {
        window.setTimeout(() => speakBlock(index + 1), 0)
        return
      }
      window.speechSynthesis.cancel()
      blockRef.current = index
      const utterance = new SpeechSynthesisUtterance(text.slice(fromChar))
      utterance.rate = rateRef.current
      const selected = window.speechSynthesis
        .getVoices()
        .find((voice) => voice.voiceURI === voiceRef.current)
      if (selected !== undefined) utterance.voice = selected
      lastBoundaryRef.current = performance.now()
      let boundarySeen = false

      utterance.onstart = () => {
        if (!highlightRef.current) return
        mark(index, fromChar)
      }
      utterance.onboundary = (event) => {
        if (event.name !== undefined && event.name !== 'word' && event.name !== 'sentence') return
        boundarySeen = true
        lastBoundaryRef.current = performance.now()
        mark(index, Math.min(text.length - 1, fromChar + event.charIndex))
      }
      utterance.onend = () => {
        if (!speakingRef.current) return
        if (fallbackTimer.current !== null) {
          window.clearInterval(fallbackTimer.current)
          fallbackTimer.current = null
        }
        if (highlightRef.current) clearHighlight()
        speakBlock(index + 1)
      }
      utterance.onerror = () => {
        setSpeaking(false)
        speakingRef.current = false
        stopTimers()
        clearHighlight()
      }

      /*
       * Chromium 的 speechSynthesis 在部分系统语音上不发 boundary 事件
       * （尤其中文 SAPI）。这里用「按字数估速」兜底，保证高亮和翻页仍然跟着走；
       * 一旦收到真实 boundary，就以真实事件为准（定时器只是补位，不抢方向）。
       */
      if (fallbackTimer.current !== null) window.clearInterval(fallbackTimer.current)
      const startedAt = performance.now()
      const total = text.length - fromChar
      fallbackTimer.current = window.setInterval(() => {
        if (!speakingRef.current) return
        if (performance.now() - lastBoundaryRef.current < 600) return
        const elapsed = (performance.now() - startedAt) / 1000
        const chars = Math.min(total - 1, Math.floor(elapsed * FALLBACK_CPS * rateRef.current))
        mark(index, fromChar + Math.max(0, chars))
      }, 45)

      window.speechSynthesis.speak(utterance)
      void boundarySeen
      followRaf.current = window.requestAnimationFrame(() => {
        followRaf.current = null
        if (highlightRef.current) mark(index, fromChar)
      })
    },
    [mark, onNextChapter, stopTimers, supported]
  )

  const start = useCallback(() => {
    if (!supported || blocksRef.current === null) return
    window.speechSynthesis.cancel()
    pendingNextRef.current = false
    blockRef.current = 0
    setSpeaking(true)
    speakingRef.current = true
    setPaused(false)
    speakBlock(0)
  }, [speakBlock, supported])

  /**
   * 从正文某一段的某个字开始朗读（右键「从此处开始朗读」）。
   * 越界的 block / char 会被夹到本章范围内，保证不会因为 DOM 与 blocks 不同步而静默不响。
   */
  const startAt = useCallback(
    (blockIndex: number, charOffset = 0) => {
      const list = blocksRef.current
      if (!supported || list === null || list.length === 0) return
      const safeBlock = Math.min(Math.max(0, blockIndex), list.length - 1)
      const safeChar = Math.min(
        Math.max(0, charOffset),
        Math.max(0, (list[safeBlock]?.text.length ?? 0) - 1)
      )
      window.speechSynthesis.cancel()
      pendingNextRef.current = false
      blockRef.current = safeBlock
      setSpeaking(true)
      speakingRef.current = true
      setPaused(false)
      speakBlock(safeBlock, safeChar)
    },
    [speakBlock, supported]
  )

  const stop = useCallback(() => {
    if (supported) window.speechSynthesis.cancel()
    speakingRef.current = false
    pendingNextRef.current = false
    setSpeaking(false)
    setPaused(false)
    stopTimers()
    clearHighlight()
  }, [stopTimers, supported])

  const resume = useCallback(() => {
    if (!supported) return
    if (pendingNextRef.current || !speakingRef.current) {
      start()
      return
    }
    window.speechSynthesis.resume()
    setPaused(false)
    speakingRef.current = true
  }, [speaking, start, supported])

  const toggle = useCallback(() => {
    onUserAction?.()
    if (speakingRef.current) {
      window.speechSynthesis.pause()
      setPaused(true)
      speakingRef.current = false
      stopTimers()
      return
    }
    if (paused) {
      resume()
      return
    }
    start()
  }, [onUserAction, paused, resume, start, stopTimers])

  /* 换书 / 卸载：立刻停声，避免上一本继续念 */
  useEffect(() => {
    return () => {
      if (supported) window.speechSynthesis.cancel()
      stopTimers()
      clearHighlight()
    }
  }, [bookId, supported, stopTimers])

  /*
   * 章末跨章：父组件负责 `jumpToChapter`，但新章 blocks 是异步回来的。
   * 等「章号已经变成下一章 + blocks 已就位」再接着念第一块。
   */
  useEffect(() => {
    if (!pendingNextRef.current || blocks === null || blocks.length === 0) return
    pendingNextRef.current = false
    const timer = window.setTimeout(() => {
      if (!speakingRef.current) return
      speakBlock(0)
    }, 240)
    return () => window.clearTimeout(timer)
  }, [blocks, chapterRef, speakBlock])

  /* 同一章内容变化（重排/懒加载）时，保持高亮跟着当前块，不清空朗读队列 */
  useEffect(() => {
    if (!speakingRef.current) return
    if (highlightRef.current) mark(blockRef.current, 0)
  }, [blocks, mark])

  const setRate = useCallback((value: number) => {
    const next = Math.min(2, Math.max(0.5, Math.round(value * 10) / 10))
    setRateState(next)
    write('lumenprism.tts.rate', String(next))
  }, [])

  const setVoice = useCallback((uri: string) => {
    setVoiceUriState(uri)
    write('lumenprism.tts.voice', uri)
    // 下一块生效；正在念的这一块不打断，避免调音色时反复吞字
  }, [])

  const setHighlight = useCallback((value: boolean) => {
    setHighlightState(value)
    write('lumenprism.tts.highlight', String(value))
    if (!value) clearHighlight()
  }, [])

  return {
    supported,
    speaking: speaking && !paused,
    paused,
    rate,
    voiceUri,
    voices: voicesMemo,
    highlight,
    engineLabel: supported ? t('novel.tts.voice-system') : t('novel.tts.unsupported'),
    toggle,
    startAt,
    stop,
    resume,
    setRate,
    setVoice,
    setHighlight
  }
}
