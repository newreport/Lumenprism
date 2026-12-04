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
import { useAppStore } from '@/store/appStore'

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
  /** 当前实际引擎：system 走 Web Speech；edge / openai 走主进程合成 */
  engineKind: 'system' | 'edge' | 'openai'
  /** 合成失败等可展示错误；没有错误为 null */
  lastError: string | null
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
  const engineKind = useAppStore((state) => state.ttsEngine)
  const [engineLabel, setEngineLabel] = useState(
    engineKind === 'system' ? t('novel.tts.voice-system') : engineKind === 'edge' ? 'Edge TTS' : 'OpenAI TTS'
  )
  const [lastError, setLastError] = useState<string | null>(null)
  /**
   * Chromium 在部分 Windows 机器上完全不暴露 SAPI：getVoices() 恒为空，
   * speak() 直接报 synthesis-failed。此时保持“系统语音”选项不变，但实际
   * 改走 Edge 在线合成，并在错误条里说明，避免整条听书链路看起来是坏的。
   */
  const [systemDown, setSystemDown] = useState(false)
  const systemDownRef = useRef(false)
  const markSystemDown = useCallback(() => {
    if (systemDownRef.current) return
    systemDownRef.current = true
    setSystemDown(true)
    setLastError(t('novel.tts.system-fallback'))
  }, [])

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
  const engineRef = useRef(engineKind)
  engineRef.current = engineKind
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const synthTokenRef = useRef(0)
  /** 系统语音的取消/开始令牌：cancel 与 speak 同 tick 会偶发静音 */
  const speechTokenRef = useRef(0)
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const serverTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    window.reader.tts
      .status()
      .then((status) => {
        if (!cancelled) setEngineLabel(status.message)
      })
      .catch(() => {
        if (!cancelled) {
          setEngineLabel(engineKind === 'system' ? t('novel.tts.voice-system') : engineKind === 'edge' ? 'Edge TTS' : 'OpenAI TTS')
        }
      })
    return () => {
      cancelled = true
    }
  }, [engineKind])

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

  const speakServerBlock = useCallback(
    (index: number, fromChar = 0, engineOverride?: 'system' | 'edge' | 'openai') => {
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
      const text = list[index]?.text ?? ''
      if (text.trim().length === 0) {
        window.setTimeout(() => speakServerBlock(index + 1), 0)
        return
      }
      blockRef.current = index
      const token = synthTokenRef.current + 1
      synthTokenRef.current = token
      setLastError(null)
      setSpeaking(true)
      speakingRef.current = true
      if (serverTimerRef.current !== null) {
        window.clearInterval(serverTimerRef.current)
        serverTimerRef.current = null
      }
      audioRef.current?.pause()
      audioRef.current = null
      const engine =
        engineOverride ?? (engineRef.current === 'openai' ? 'openai' : 'edge')
      void window.reader.tts
        .synthesize(text.slice(fromChar), engine)
        .then((result) => {
          if (token !== synthTokenRef.current || !speakingRef.current) return
          const audio = new Audio(result.audio)
          audio.playbackRate = rateRef.current
          audioRef.current = audio
          const startedAt = performance.now()
          const total = Math.max(1, text.length - fromChar)
          const markTimer = window.setInterval(() => {
            if (!speakingRef.current || audioRef.current !== audio) return
            const duration = Number.isFinite(audio.duration) ? audio.duration : 0
            const ratio = duration > 0 ? audio.currentTime / duration : (performance.now() - startedAt) / Math.max(1000, total * 75)
            if (highlightRef.current) mark(index, fromChar + Math.min(total - 1, Math.floor(ratio * total)))
          }, 120)
          serverTimerRef.current = markTimer
          const finish = (): void => {
            window.clearInterval(markTimer)
            if (serverTimerRef.current === markTimer) serverTimerRef.current = null
            if (audioRef.current === audio) audioRef.current = null
            if (highlightRef.current) clearHighlight()
            if (!speakingRef.current) return
            speakServerBlock(index + 1)
          }
          audio.onended = finish
          audio.onerror = () => {
            window.clearInterval(markTimer)
            setLastError(t('novel.tts.synth-play-failed'))
            setSpeaking(false)
            speakingRef.current = false
          }
          if (highlightRef.current) mark(index, fromChar)
          void audio.play().catch((reason: unknown) => {
            setLastError(reason instanceof Error ? reason.message : String(reason))
            setSpeaking(false)
            speakingRef.current = false
          })
        })
        .catch((reason: unknown) => {
          if (token !== synthTokenRef.current) return
          if (engine === 'system' && !systemDownRef.current) {
            // 系统 SAPI 在非 Windows / 精简系统上可能没有声音，降级到 Edge，
            // 保留同一个朗读位置，不让听书停在这一段。
            markSystemDown()
            speakServerBlockRef.current(index, fromChar, 'edge')
            return
          }
          setLastError(reason instanceof Error ? reason.message : String(reason))
          setSpeaking(false)
          speakingRef.current = false
          stopTimers()
          clearHighlight()
        })
    },
    [mark, markSystemDown, onNextChapter, stopTimers]
  )
  const speakServerBlockRef = useRef(speakServerBlock)
  speakServerBlockRef.current = speakServerBlock

  const speakBlock = useCallback(
    (index: number, fromChar = 0) => {
      if (engineRef.current === 'system' && !systemDownRef.current) {
        // Chromium 的 speechSynthesis 在这台 Windows 上拿不到 SAPI voice，
        // 系统语音改由主进程直接调 System.Speech 合成 WAV（仍然是本机离线声音）。
        speakServerBlock(index, fromChar, 'system')
        return
      }
      if (engineRef.current !== 'system' || systemDownRef.current) {
        speakServerBlock(index, fromChar)
        return
      }
      if (!supported) {
        markSystemDown()
        speakServerBlock(index, fromChar)
        return
      }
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
      const speechToken = speechTokenRef.current + 1
      speechTokenRef.current = speechToken
      window.speechSynthesis.cancel()
      blockRef.current = index
      const utterance = new SpeechSynthesisUtterance(text.slice(fromChar))
      utterance.rate = rateRef.current
      utterance.volume = 1
      const voices = window.speechSynthesis.getVoices()
      if (voices.length === 0) {
        markSystemDown()
        speakServerBlock(index, fromChar)
        return
      }
      const selected =
        voices.find((voice) => voice.voiceURI === voiceRef.current) ??
        voices.find((voice) => /zh|cmn|Chinese/i.test(voice.lang)) ??
        voices[0]
      if (selected !== undefined) {
        utterance.voice = selected
        utterance.lang = selected.lang
      } else {
        utterance.lang = document.documentElement.lang.length > 0 ? document.documentElement.lang : 'zh-CN'
      }
      utteranceRef.current = utterance
      lastBoundaryRef.current = performance.now()
      let boundarySeen = false
      let started = false
      let startTimer: number | null = null

      utterance.onstart = () => {
        started = true
        if (startTimer !== null) {
          window.clearTimeout(startTimer)
          startTimer = null
        }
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
        if (startTimer !== null) {
          window.clearTimeout(startTimer)
          startTimer = null
        }
        if (speechToken !== speechTokenRef.current) return
        if (!speakingRef.current) return
        if (fallbackTimer.current !== null) {
          window.clearInterval(fallbackTimer.current)
          fallbackTimer.current = null
        }
        if (highlightRef.current) clearHighlight()
        speakBlock(index + 1)
      }
      utterance.onerror = (event) => {
        if (startTimer !== null) {
          window.clearTimeout(startTimer)
          startTimer = null
        }
        if (speechToken !== speechTokenRef.current) return
        // 系统语音整条链路不可用（synthesis-failed / 无 voice / 根本不开始）时
        // 自动改走 Edge，而不是把听书停在一个看不懂的错误上。
        if (event.error === 'synthesis-failed' || event.error === 'not-allowed' || !started) {
          window.speechSynthesis.cancel()
          markSystemDown()
          speakServerBlock(index, fromChar)
          return
        }
        setLastError(t('novel.tts.synth-play-failed') + ` (${event.error ?? 'unknown'})`)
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

      /*
       * cancel 与 speak 同一 tick 时，Chromium 有已知的「speak 被吞掉」问题：
       * 句柄在念，音频不出，也不报错。把 speak 挪到下一拍，并 resume 一次；
       * 令牌保证用户快速停止 / 切换段时，迟到的 speak 不会再响。
       */
      window.setTimeout(() => {
        if (speechToken !== speechTokenRef.current || !speakingRef.current) return
        window.speechSynthesis.speak(utterance)
        window.speechSynthesis.resume()
      }, 20)
      // 有的环境 speak() 不报错也不出声；1.8s 没收到 onstart 就判定系统语音不可用。
      startTimer = window.setTimeout(() => {
        startTimer = null
        if (started || speechToken !== speechTokenRef.current || !speakingRef.current) return
        window.speechSynthesis.cancel()
        markSystemDown()
        speakServerBlock(index, fromChar)
      }, 1800)
      void boundarySeen
      void started
      followRaf.current = window.requestAnimationFrame(() => {
        followRaf.current = null
        if (highlightRef.current) mark(index, fromChar)
      })
    },
    [mark, markSystemDown, onNextChapter, stopTimers, supported, speakServerBlock]
  )

  const start = useCallback(() => {
    if (!supported || blocksRef.current === null) return
    speechTokenRef.current += 1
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
      speechTokenRef.current += 1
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
    synthTokenRef.current += 1
    speechTokenRef.current += 1
    utteranceRef.current = null
    if (supported) window.speechSynthesis.cancel()
    if (serverTimerRef.current !== null) {
      window.clearInterval(serverTimerRef.current)
      serverTimerRef.current = null
    }
    if (audioRef.current !== null) {
      audioRef.current.pause()
      audioRef.current.removeAttribute('src')
      audioRef.current = null
    }
    speakingRef.current = false
    pendingNextRef.current = false
    setSpeaking(false)
    setPaused(false)
    stopTimers()
    clearHighlight()
  }, [stopTimers, supported])

  const resume = useCallback(() => {
    if (!supported && audioRef.current === null) return
    if (pendingNextRef.current || !speakingRef.current) {
      start()
      return
    }
    if (audioRef.current !== null) {
      void audioRef.current.play().catch(() => undefined)
      setPaused(false)
      speakingRef.current = true
      return
    }
    window.speechSynthesis.resume()
    setPaused(false)
    speakingRef.current = true
  }, [speaking, start, supported])

  const toggle = useCallback(() => {
    onUserAction?.()
    if (speakingRef.current) {
      if (audioRef.current !== null) audioRef.current.pause()
      else window.speechSynthesis.pause()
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
      synthTokenRef.current += 1
      speechTokenRef.current += 1
      utteranceRef.current = null
      if (supported) window.speechSynthesis.cancel()
      if (serverTimerRef.current !== null) window.clearInterval(serverTimerRef.current)
      if (audioRef.current !== null) {
        audioRef.current.pause()
        audioRef.current = null
      }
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
    if (audioRef.current !== null) audioRef.current.playbackRate = next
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
    engineLabel: systemDown ? t('novel.tts.system-fallback-label') : engineLabel,
    engineKind,
    lastError,
    toggle,
    startAt,
    stop,
    resume,
    setRate,
    setVoice,
    setHighlight
  }
}
