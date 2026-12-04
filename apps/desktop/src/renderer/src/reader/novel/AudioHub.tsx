/**
 * B12 听书面板：本地音轨 + EPUB3 Media Overlays。
 *
 * 不做大而全的播放器：
 *  - 本地音轨用它自己的 <audio>，支持进度 / 倍速 / Media Session（系统媒体键）；
 *  - Media Overlays 按 SMIL cue 逐段播放，cue 的文字命中当前章段落时加高亮；
 *  - 当前章没有可用 cue 就明确显示「按纯文本阅读」，不假装能播。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NovelOverlayCue } from '@reader/core'
import type { AudioTrack } from '../../../../shared/ipc'
import { epubAudioUrl } from '../../../../shared/ipc'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import type { NovelTokens } from './novelTheme'

interface Props {
  open: boolean
  bookId: string
  bookTitle: string
  tokens: NovelTokens
  currentIndex: number
  chapterTitle: string
  overlayCues: NovelOverlayCue[]
  overlayChapters: number[]
  onClose(): void
  onJumpChapter(index: number): void
}

type Mode = 'idle' | 'track' | 'overlay'

interface SavedAudioState {
  trackId?: string
  time?: number
  rate?: number
}

const RATES = [0.75, 1, 1.25, 1.5, 2] as const
const STORAGE_PREFIX = 'lumenprism.audio.'

function loadSaved(bookId: string): SavedAudioState {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${bookId}`)
    if (raw === null) return {}
    const parsed = JSON.parse(raw) as SavedAudioState
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function saveState(bookId: string, state: SavedAudioState): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${bookId}`, JSON.stringify(state))
  } catch {
    // 偏好丢失不影响播放
  }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, '').replace(/[「」『』“”"'’,，。！？!?；;：:]/g, '').slice(0, 80)
}

export function AudioHub(props: Props): JSX.Element | null {
  const { open, bookId, bookTitle, tokens, currentIndex, chapterTitle, overlayCues, overlayChapters, onClose, onJumpChapter } = props
  const [tab, setTab] = useState<'tracks' | 'overlay'>('tracks')
  const [tracks, setTracks] = useState<AudioTrack[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('idle')
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null)
  const [activeCue, setActiveCue] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const [audioError, setAudioError] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const modeRef = useRef<Mode>('idle')
  const cueRef = useRef<number | null>(null)
  const overlayCuesRef = useRef(overlayCues)
  const activeTrackRef = useRef<string | null>(null)
  const savedRef = useRef<SavedAudioState>(loadSaved(bookId))
  const bookIdRef = useRef(bookId)

  modeRef.current = mode
  cueRef.current = activeCue
  overlayCuesRef.current = overlayCues
  activeTrackRef.current = activeTrackId
  bookIdRef.current = bookId

  const hasOverlay = overlayChapters.length > 0
  const currentHasOverlay = overlayChapters.includes(currentIndex) && overlayCues.length > 0

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError(null)
    window.reader.audio
      .list(bookId)
      .then((list) => {
        if (!cancelled) setTracks(list)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, bookId])

  useEffect(() => {
    if (!open) return
    const saved = loadSaved(bookId)
    savedRef.current = saved
    if (typeof saved.rate === 'number' && RATES.includes(saved.rate as (typeof RATES)[number])) {
      setRate(saved.rate)
    }
  }, [open, bookId])

  const stop = useCallback(() => {
    const audio = audioRef.current
    if (audio !== null) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setPlaying(false)
    setMode('idle')
    setActiveCue(null)
    setActiveTrackId(null)
    setCurrentTime(0)
    setDuration(0)
    setAudioError(null)
  }, [])

  useEffect(() => {
    if (!open) stop()
  }, [open, stop])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  const persist = useCallback(() => {
    const audio = audioRef.current
    if (audio === null) return
    if (modeRef.current === 'track' && activeTrackRef.current !== null) {
      saveState(bookIdRef.current, {
        trackId: activeTrackRef.current,
        time: audio.currentTime,
        rate,
      })
    }
  }, [rate])

  useEffect(() => {
    const timer = window.setInterval(persist, 2500)
    return () => window.clearInterval(timer)
  }, [persist])

  const prepareAudio = useCallback((src: string) => {
    const audio = audioRef.current
    if (audio === null) return
    audio.pause()
    audio.src = src
    audio.load()
    audio.playbackRate = rate
  }, [rate])

  const playTrack = useCallback(
    (track: AudioTrack, resume: boolean) => {
      if (modeRef.current === 'overlay') setActiveCue(null)
      setMode('track')
      setActiveTrackId(track.id)
      setAudioError(null)
      prepareAudio(track.url)
      const audio = audioRef.current
      if (audio !== null) {
        const shouldResume = resume && savedRef.current.trackId === track.id
        const start = shouldResume && typeof savedRef.current.time === 'number' ? savedRef.current.time : 0
        const seek = (): void => {
          audio.currentTime = Math.max(0, Math.min(start, Number.isFinite(audio.duration) ? audio.duration : start))
          void audio.play().catch((reason: unknown) => {
            setAudioError(reason instanceof Error ? reason.message : String(reason))
          })
        }
        if (audio.readyState >= 1) seek()
        else audio.addEventListener('loadedmetadata', seek, { once: true })
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.name,
          album: bookTitle,
          artist: 'Lumenprism',
        })
      }
    },
    [bookTitle, prepareAudio]
  )

  const playCue = useCallback(
    (index: number) => {
      const cue = overlayCuesRef.current[index]
      if (cue === undefined) return
      const audio = audioRef.current
      if (audio === null) return
      setMode('overlay')
      setActiveCue(index)
      setAudioError(null)
      prepareAudio(epubAudioUrl(bookIdRef.current, cue.audio))
      const seek = (): void => {
        audio.currentTime = Math.max(0, cue.clipBegin)
        void audio.play().catch((reason: unknown) => {
          setAudioError(reason instanceof Error ? reason.message : String(reason))
        })
      }
      if (audio.readyState >= 1) seek()
      else audio.addEventListener('loadedmetadata', seek, { once: true })
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: cue.text.length > 0 ? cue.text.slice(0, 80) : chapterTitle,
          album: bookTitle,
          artist: 'Lumenprism',
        })
      }
    },
    [bookTitle, chapterTitle, prepareAudio]
  )

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (audio === null) return
    if (modeRef.current === 'idle') {
      if (tab === 'overlay' && currentHasOverlay) playCue(0)
      else if (tracks.length > 0) {
        const first = tracks.find((track) => track.id === savedRef.current.trackId) ?? tracks[0]
        if (first !== undefined) playTrack(first, true)
      }
      return
    }
    if (audio.paused) {
      void audio.play().catch((reason: unknown) => {
        setAudioError(reason instanceof Error ? reason.message : String(reason))
      })
    } else {
      audio.pause()
    }
  }, [currentHasOverlay, playCue, playTrack, tab, tracks])

  const onTimeUpdate = useCallback(() => {
    const audio = audioRef.current
    if (audio === null) return
    setCurrentTime(audio.currentTime)
    setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
    if (modeRef.current !== 'overlay') return
    const index = cueRef.current
    if (index === null) return
    const cue = overlayCuesRef.current[index]
    if (cue === undefined) return
    if (cue.clipEnd > cue.clipBegin && audio.currentTime >= cue.clipEnd - 0.03) {
      audio.pause()
      if (index + 1 < overlayCuesRef.current.length) playCue(index + 1)
      else setPlaying(false)
    }
  }, [playCue])

  // Media Session：系统媒体键在应用失焦时也走这里
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const audio = audioRef.current
    if (audio === null) return
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => void audio.play().catch(() => undefined)],
      ['pause', () => audio.pause()],
      ['seekbackward', () => { audio.currentTime = Math.max(0, audio.currentTime - 15) }],
      ['seekforward', () => { audio.currentTime = Math.min(audio.duration || audio.currentTime + 15, audio.currentTime + 15) }],
      ['seekto', (details) => { if (typeof details.seekTime === 'number') audio.currentTime = details.seekTime }],
      ['previoustrack', () => {
        if (modeRef.current === 'overlay' && cueRef.current !== null && cueRef.current > 0) playCue(cueRef.current - 1)
        else if (tracks.length > 0) {
          const at = tracks.findIndex((track) => track.id === activeTrackRef.current)
          const prev = tracks[Math.max(0, at - 1)]
          if (prev !== undefined) playTrack(prev, false)
        }
      }],
      ['nexttrack', () => {
        if (modeRef.current === 'overlay' && cueRef.current !== null && cueRef.current + 1 < overlayCuesRef.current.length) playCue(cueRef.current + 1)
        else if (tracks.length > 0) {
          const at = tracks.findIndex((track) => track.id === activeTrackRef.current)
          const next = tracks[Math.min(tracks.length - 1, at + 1)]
          if (next !== undefined) playTrack(next, false)
        }
      }],
    ]
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch {
        // 某些动作在旧 Chromium 不支持，忽略即可
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null)
        } catch {
          // ignore
        }
      }
    }
  }, [playCue, playTrack, tracks])

  // Media Overlays 高亮：按 cue 文字找当前章的段落
  useEffect(() => {
    if (!open || mode !== 'overlay' || activeCue === null) return
    const cue = overlayCues[activeCue]
    if (cue === undefined) return
    const needle = normalizeText(cue.text)
    if (needle.length === 0) return
    const root = document.querySelector<HTMLElement>(`[data-lp-reader-book="${CSS.escape(bookId)}"]`)
    const chapter = root?.querySelector<HTMLElement>(`[data-novel-chapter="${currentIndex}"]`)
    if (chapter === null || chapter === undefined) return
    const blocks = Array.from(chapter.querySelectorAll<HTMLElement>('[data-novel-block]'))
    const hit = blocks.find((block) => normalizeText(block.textContent ?? '').includes(needle))
    if (hit === undefined) return
    hit.classList.add('lp-overlay-active')
    hit.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return () => hit.classList.remove('lp-overlay-active')
  }, [activeCue, bookId, currentIndex, mode, open, overlayCues])

  const totalPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
  const overlayPosition = useMemo(() => {
    if (activeCue === null) return 0
    return overlayCues.length === 0 ? 0 : ((activeCue + 1) / overlayCues.length) * 100
  }, [activeCue, overlayCues.length])

  if (!open) return null

  const panelStyle = { background: tokens.panel, borderColor: tokens.line, color: tokens.text }
  const subtle = { color: tokens.sub }

  return (
    <aside
      role="dialog"
      aria-label={t('audio.title')}
      data-testid="novel-audio-panel"
      className="absolute right-3 top-16 z-30 flex w-[350px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-2xl border shadow-lift backdrop-blur-2xl"
      style={{ ...panelStyle, maxHeight: 'calc(100% - 96px)' }}
    >
      <div className="flex items-center gap-1 border-b px-3 py-2" style={{ borderColor: tokens.line }}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold">{t('audio.title')}</p>
          <p className="truncate text-[10.5px]" style={subtle}>{bookTitle}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-full text-[15px]"
          style={{ background: tokens.control }}
          aria-label={t('audio.close')}
        >
          ×
        </button>
      </div>

      <div className="flex gap-1 px-3 pt-2">
        <button
          type="button"
          onClick={() => setTab('tracks')}
          className="h-7 rounded-full px-3 text-[11px] font-medium"
          style={{ background: tab === 'tracks' ? tokens.controlHover : tokens.control, color: tokens.text }}
        >
          {t('audio.tracks')}
        </button>
        {hasOverlay ? (
          <button
            type="button"
            onClick={() => setTab('overlay')}
            className="h-7 rounded-full px-3 text-[11px] font-medium"
            style={{ background: tab === 'overlay' ? tokens.controlHover : tokens.control, color: tokens.text }}
          >
            {t('audio.overlay')}
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {error !== null ? <p className="mb-2 text-[11px]" style={{ color: '#d9534f' }}>{error}</p> : null}

        {tab === 'tracks' ? (
          <div className="space-y-1.5">
            {loading ? <p className="text-[11px]" style={subtle}>{t('audio.loading')}</p> : null}
            {!loading && tracks.length === 0 ? (
              <p className="rounded-xl border border-dashed p-3 text-[11px] leading-relaxed" style={{ ...subtle, borderColor: tokens.line }}>
                {t('audio.empty')}
              </p>
            ) : null}
            {tracks.map((track) => (
              <div
                key={track.id}
                className="flex items-center gap-2 rounded-xl px-2 py-1.5"
                style={{ background: activeTrackId === track.id ? tokens.controlHover : 'transparent' }}
              >
                <button
                  type="button"
                  onClick={() => playTrack(track, true)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-[11.5px] font-medium">{track.name}</p>
                  <p className="text-[10px]" style={subtle}>
                    {track.duration > 0 ? formatTime(track.duration) : t('audio.duration-unknown')}
                    {track.size > 0 ? ` · ${(track.size / 1024 / 1024).toFixed(1)} MB` : ''}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (activeTrackId === track.id) stop()
                    void window.reader.audio.remove(bookId, track.id).then(setTracks)
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[14px]"
                  style={{ color: tokens.sub }}
                  aria-label={t('audio.remove')}
                  title={t('audio.remove')}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                window.reader.audio
                  .add(bookId)
                  .then(setTracks)
                  .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
                  .finally(() => setLoading(false))
              }}
              className="mt-1 flex h-8 w-full items-center justify-center rounded-full border border-dashed text-[11px]"
              style={{ borderColor: tokens.line, color: tokens.sub }}
            >
              {t('audio.add')}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[10.5px] leading-relaxed" style={subtle}>
              {t('audio.overlay-hint')}
            </p>
            {currentHasOverlay ? (
              <>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playCue(activeCue ?? 0)}
                    className="flex h-8 flex-1 items-center justify-center rounded-full text-[11.5px] font-medium"
                    style={{ background: '#101014', color: '#fff' }}
                  >
                    {activeCue === null ? t('audio.play-chapter') : t('audio.replay-cue')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const index = activeCue ?? 0
                      if (index > 0) playCue(index - 1)
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full"
                    style={{ background: tokens.control }}
                    aria-label={t('audio.previous-cue')}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const index = activeCue ?? -1
                      if (index + 1 < overlayCues.length) playCue(index + 1)
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full"
                    style={{ background: tokens.control }}
                    aria-label={t('audio.next-cue')}
                  >
                    ›
                  </button>
                </div>
                <div className="h-1 overflow-hidden rounded-full" style={{ background: tokens.control }}>
                  <div className="h-full rounded-full" style={{ width: `${overlayPosition}%`, background: tokens.text }} />
                </div>
                <p className="text-[10.5px]" style={subtle}>
                  {activeCue === null
                    ? t('audio.cue-count', { count: overlayCues.length })
                    : t('audio.cue-progress', { current: activeCue + 1, total: overlayCues.length })}
                </p>
                {overlayCues[activeCue ?? 0]?.text ? (
                  <p
                    className="max-h-24 overflow-y-auto rounded-xl p-2 text-[11px] leading-relaxed"
                    style={{ background: tokens.control, color: tokens.text }}
                  >
                    {overlayCues[activeCue ?? 0]?.text}
                  </p>
                ) : null}
              </>
            ) : (
              <div className="rounded-xl border border-dashed p-3" style={{ borderColor: tokens.line }}>
                <p className="text-[11.5px] font-medium">{t('audio.no-overlay')}</p>
                <p className="mt-1 text-[10.5px] leading-relaxed" style={subtle}>
                  {t('audio.no-overlay-hint')}
                </p>
                {hasOverlay ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = overlayChapters.find((index) => index > currentIndex) ?? overlayChapters[0]
                      if (next !== undefined) onJumpChapter(next)
                    }}
                    className="mt-2 h-7 rounded-full px-3 text-[10.5px]"
                    style={{ background: tokens.control, color: tokens.text }}
                  >
                    {t('audio.jump-overlay-chapter')}
                  </button>
                ) : null}
              </div>
            )}
            <p className="text-[10px]" style={subtle}>
              {t('audio.current-chapter', { index: currentIndex + 1, title: chapterTitle })}
            </p>
          </div>
        )}
      </div>

      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={onTimeUpdate}
        onLoadedMetadata={() => {
          const audio = audioRef.current
          if (audio === null) return
          setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
          if (modeRef.current === 'track') {
            const trackId = activeTrackRef.current
            if (trackId !== null && Number.isFinite(audio.duration) && audio.duration > 0) {
              void window.reader.audio.update(bookId, trackId, { duration: audio.duration }).then(setTracks).catch(() => undefined)
            }
          }
        }}
        onError={() => setAudioError(t('audio.play-failed'))}
        hidden
      />

      {mode !== 'idle' ? (
        <div className="border-t px-3 py-2.5" style={{ borderColor: tokens.line }}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px]"
              style={{ background: tokens.text, color: tokens.bg }}
              aria-label={playing ? t('audio.pause') : t('audio.play')}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <div className="min-w-0 flex-1">
              <input
                type="range"
                min={0}
                max={Math.max(1, duration || 1)}
                step={0.1}
                value={Math.min(currentTime, duration || currentTime)}
                onChange={(event) => {
                  const audio = audioRef.current
                  const value = Number(event.target.value)
                  if (audio !== null) audio.currentTime = value
                  setCurrentTime(value)
                }}
                className="h-1 w-full accent-current"
                aria-label={t('audio.seek')}
                disabled={mode === 'overlay'}
              />
              <div className="mt-0.5 flex justify-between text-[9.5px] tabular-nums" style={subtle}>
                <span>{formatTime(currentTime)}</span>
                <span>{mode === 'overlay' ? t('audio.overlay') : formatTime(duration)}</span>
              </div>
            </div>
            <select
              value={rate}
              onChange={(event) => {
                const next = Number(event.target.value)
                setRate(next)
                if (audioRef.current !== null) audioRef.current.playbackRate = next
                saveState(bookId, { ...loadSaved(bookId), rate: next })
              }}
              className="h-7 rounded-full border-0 px-2 text-[10.5px]"
              style={{ background: tokens.control, color: tokens.text }}
              aria-label={t('audio.speed')}
            >
              {RATES.map((value) => (
                <option key={value} value={value}>{value}×</option>
              ))}
            </select>
            <button
              type="button"
              onClick={stop}
              className="h-7 rounded-full px-2 text-[10.5px]"
              style={{ background: tokens.control, color: tokens.sub }}
            >
              {t('audio.stop')}
            </button>
          </div>
          {audioError !== null ? <p className="mt-1 text-[10px]" style={{ color: '#d9534f' }}>{audioError}</p> : null}
          <div className="mt-1 h-0.5 overflow-hidden rounded-full" style={{ background: tokens.control }}>
            <div className="h-full rounded-full" style={{ width: `${totalPercent}%`, background: tokens.text }} />
          </div>
        </div>
      ) : null}
    </aside>
  )
}
