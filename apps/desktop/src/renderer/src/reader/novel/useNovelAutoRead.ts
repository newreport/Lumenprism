import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AUTO_READ_MIN_INTERVAL_MS,
  clampNovelFontSize,
  nextNovelScrollTop,
  trackAutoReadStall,
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  READING_RULER_HEIGHT,
  rulerTopForPointer,
  type PageTurnAnimation,
  type AutoReadAdvanceResult,
  type AutoReadStallState
} from '@reader/core'
import type { Annotation, AnnotationColor, AnnotationKind, BookItem, NovelDirection } from '@reader/core'
import { ANNOTATION_COLORS, locateNovelOffset, novelBlockSpans } from '@reader/core'
import type { CustomFontInfo, NovelChapterResult, NovelOpenResult } from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { useResolvedTheme } from '@/lib/useTheme'
import { useThemeStyleValue } from '@/lib/themeStyle'
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons'
import { NovelChapterBody } from './NovelChapter'
import {
  BLOCK_PAGE,
  ChapterSkeleton,
  ReaderNotice,
  clamp01,
  flashSearchTarget,
  makeLoaded,
  measureVerticalFlowItems,
  type LoadedChapter
} from './NovelReaderParts'
import { NovelAnnotationsPanel } from './NovelAnnotationsPanel'
import { AudioHub } from './AudioHub'
import { NovelSearchPanel } from './NovelSearchPanel'
import { NovelTocContent } from './NovelToc'
import {
  NovelPagedBar,
  NovelSettingsPanel,
  NovelTopBar,
  NovelTtsMenu,
  type NovelTopBarProps
} from './NovelReaderChrome'
import { NovelHudBar } from './NovelHudBar'
import { AiPanel, type AiInitialRequest } from '../shared/AiPanel'
import { DictionaryPanel } from '../shared/DictionaryPanel'
import { MindMapDialog } from '../shared/MindMapDialog'
import { BatchTranslateDialog } from '../shared/BatchTranslateDialog'
import { ReaderPanelHost } from '@/features/reader-shell/ReaderPanelHost'
import { ExcerptCardDialog } from '../shared/ExcerptCardDialog'
import { readableError } from '../shared/hooks'
import { useTouchGestures } from '../shared/useTouchGestures'
import { useAutoRead } from '../shared/autoRead'
import { useNovelTts } from './useNovelTts'
import { playSimulatedTurn } from '../shared/pageTurnFx'
import {
  loadNovelFlow,
  loadNovelLayout,
  loadNovelPageTurn,
  loadNovelReadingRuler,
  loadNovelTextAlign,
  loadNovelVerticalAlign,
  novelFontStack,
  novelLineHeight,
  novelPageMargin,
  saveNovelFlow,
  saveNovelLayout,
  saveNovelPageTurn,
  saveNovelReadingRuler,
  saveNovelTextAlign,
  saveNovelVerticalAlign,
  DEFAULT_NOVEL_LAYOUT,
  type NovelFlow,
  type NovelFontFamily,
  type NovelLayoutPrefs,
  type NovelLineSpacing,
  type NovelPageMargin,
  type NovelSpread
} from '../shared/preferences'
import { EdgeHintBar, useContinuousReading } from '../shared/useContinuousReading'
import {
  NOVEL_TOKENS,
  isVerticalWriting,
  novelChapterTitleStyle,
  novelDirectionStyle,
  pagedMirrorX,
  verticalPageOffsets,
  type VerticalFlowItem,
  type NovelTextAlign,
  type NovelTheme,
  type NovelTokens,
  type NovelVerticalAlign
} from './novelTheme'
import { t } from '@/lib/i18n'

import {
  SAVE_THROTTLE_MS, CACHE_LIMIT, APPEND_THRESHOLD_PX, PREPEND_THRESHOLD_PX,
  MAX_LOADED_CHAPTERS, DWELL_MS, EDGE_POLL_MS, EASE, NOVEL_SLIDE_MS, NOVEL_SIMULATE_MS, NOVEL_FADE_MS,
  THEME_OPTIONS,
  type NovelReaderProps, type PendingTarget, type TtsMenuState, type SelectionDraft,
  type NovelLeftTab, type NovelRightTab
} from './NovelReaderHelpers'

import type { ChapterWindowCtx } from './useNovelChapterWindow'
import type { useNovelChapterWindow } from './useNovelChapterWindow'
export type AutoReadCtx = ChapterWindowCtx & ReturnType<typeof useNovelChapterWindow>

export function useNovelAutoRead(ctx: AutoReadCtx) {
  const {
    appendingRef,
    book,
    chaptersRef,
    ensureNext,
    flow,
    flowRef,
    meta,
    pagedFlipRef,
    pagedHoldRef,
    scrollRef,
  } = ctx

  /* ---------------------------- 自动阅读（REQ-21） ---------------------------- */

  /**
   * 接章停滞计数（跨拍保留）。
   *
   * 每次「已经滚到底、需要接下一章」时更新一次。
   * 进度键 = 已加载的最后一章的序号（单调递增，见 core 的注释）。
   */
  const autoReadStallRef = useRef<AutoReadStallState | null>(null)

  /**
   * 连续滚动的运行标记 / 句柄。
   *
   * 与漫画同一套思路：rAF 每帧推进 `scrollTop`，速度 = 0.9 屏 / 间隔。
   * 定时器不再负责「滚一屏」，只负责维持自动阅读状态（见 autoAdvance 顶部）。
   */
  const autoContinuousRef = useRef(false)
  const autoRafRef = useRef<number | null>(null)
  /** 下一次尝试接章的时间（performance.now），避免每一帧都发 IPC */
  const autoNextAttemptRef = useRef(0)
  /** 到底后开始等待接章的时间；超过 3s 还没长出新章节就熔断 */
  const autoStallSinceRef = useRef<number | null>(null)
  /** rAF 循环里用的最新回调 / 数据；放在 ref 里，避免依赖变化重建循环丢帧 */
  const autoEnsureNextRef = useRef(ensureNext)
  const autoFinishRef = useRef<(reason?: 'end' | 'stall') => void>(() => undefined)
  const autoIntervalRef = useRef(6000)
  const autoTotalRef = useRef(0)

  /**
   * 自动阅读：滚一屏。
   *
   * 口径（主理人裁定 / PRD §5 Q2）：**每 N 秒滚一屏**；
   * 「一屏」= **0.9 × 滚动容器的 `clientHeight`**。
   *
   * ⚠️ 分母是**滚动容器**（`scrollRef`）的高度，**不是 `window.innerHeight`** ——
   * 顶栏 / 底部工具条占掉的高度不能算进去，用 window 的会滚过头。
   * ⚠️ 是**比例**不是固定像素：字号 / 主题 / 窗口大小变了，节奏依然稳定。
   *
   * 到底了怎么办：
   *  - 还有下一章 → 把下一章**接上来**（`ensureNext`）并继续（不是「跳章」，
   *    只是让内容跟上滚动）；
   *  - 已经是最后一章 → 停止并提示（`reason: 'end'`）；
   *  - 接章一直失败 → 熔断停止（`reason: 'stall'`）。
   */
  const autoAdvance = useCallback((): AutoReadAdvanceResult => {
    /**
     * 左右翻页模式（2026-11-22）：定时器每一拍翻一页。
     * 翻页实现挂在 ref 上（见 pagedFlipRef 的注释），这里只做路由。
     */
    if (flowRef.current === 'paged') {
      if (pagedHoldRef.current) {
        pagedHoldRef.current = false
        return { ok: true }
      }
      return pagedFlipRef.current(1)
    }
    /**
     * 连续滚动模式（2026-11-22）：推进由下面的 rAF 负责。
     * 定时器保留只是为了维持 `running` 状态与兜底，不再自己跳 0.9 屏。
     */
    if (autoContinuousRef.current) return { ok: true }
    const scroller = scrollRef.current
    if (scroller === null) return { ok: false, reason: 'end' }
    const max = scroller.scrollHeight - scroller.clientHeight
    if (scroller.scrollTop < max - 1) {
      // ★「滚一屏」= 0.9 屏（算法在 core 里，是纯函数，便于单测）
      scroller.scrollTop = nextNovelScrollTop(
        scroller.scrollTop,
        scroller.clientHeight,
        scroller.scrollHeight
      )
      // 有进展（滚动了）⇒ 清掉停滞计数
      autoReadStallRef.current = null
      return { ok: true }
    }
    const loaded = chaptersRef.current
    const last = loaded[loaded.length - 1]
    if (last === undefined) return { ok: false, reason: 'end' }
    const total = meta?.chapters.length ?? 0
    if (last.result.index >= total - 1) {
      // 真的是最后一章 ⇒ 到末尾了（停 + 提示，不循环）
      autoReadStallRef.current = null
      return { ok: false, reason: 'end' }
    }
    /**
     * 还有下一章 ⇒ 接上来。
     *
     * ★ 这一拍返回 `ok: true` 但**实际没滚动**：
     * `ensureNext()` 是异步的（IPC → 解析 → setState → DOM 重新布局），
     * 内容要等下一拍才长出来。
     *
     * ⇒ 「连着两拍返回 true 但实际没动」**确实会发生**（正常 1–2 拍）。
     * 但要区分两种「没动」：
     *  - **还在飞**（`appendingRef.current === true`，加载请求没回来）
     *    ⇒ 正常等待，**不算停滞**；
     *  - **已落地但进度没变**（加载回来了、章节序号却没变）
     *    ⇒ 接章**失败**（解析不出来 / 文件损坏），
     *      此时若不熔断，定时器会**永远空转** ⇒ 连续 3 拍判停滞，停止。
     */
    const progress = trackAutoReadStall({
      prev: autoReadStallRef.current,
      progressKey: last.result.index,
      pending: appendingRef.current
    })
    autoReadStallRef.current = progress.state
    if (progress.stalled) return { ok: false, reason: 'stall' }
    void ensureNext()
    return { ok: true }
  }, [ensureNext, meta])

  const autoRead = useAutoRead({
    bookId: book.id,
    kind: 'novel',
    advance: autoAdvance
  })

  // rAF 循环只建一次（见下面的 effect）：这些值每帧都该读最新的，但不该触发重建。
  autoEnsureNextRef.current = ensureNext
  autoFinishRef.current = autoRead.finish
  autoIntervalRef.current = autoRead.intervalMs
  autoTotalRef.current = meta?.chapters.length ?? 0

  /**
   * 自动阅读是否处于「开启」状态（用 ref 读，避免重建边缘判定回调）。
   *
   * ★ 开启期间**屏蔽跨书切换**：自动滚到末章 → 末尾哨兵进入视口 →
   * 停留 800ms → 触发「读完」→ 切下一本。用户开的是「自动读这一本」，
   * 不是「自动读下一本」—— 自动滚动绝不能被判定成「用户读完」。
   */
  const autoReadEnabledRef = useRef(false)
  autoReadEnabledRef.current = autoRead.enabled

  /** 连续滚动是否应当运行（暂停 / 停止 / 关闭都会让它归 false） */
  const autoContinuousActive =
    flow === 'scroll' && autoRead.enabled && autoRead.running && !autoRead.paused && !autoRead.stopped

  /**
   * 连续自动滚动（2026-11-22 用户口径：小说也要「上下连续滚动」，不是每几秒跳一屏）。
   *
   * 速度沿用旧口径的**语义**：`0.9 × 容器高 / 间隔`，即「一个间隔约过一屏」；
   * 但画面是连续移动的。到底后：
   *  - 还有下一章 ⇒ 静默接章，内容长出来后自动继续（不用重新点开关）；
   *  - 最后一章 ⇒ `finish('end')`；
   *  - 接章 3 秒没长出新内容 ⇒ `finish('stall')`（与旧熔断语义一致）。
   */
  useEffect(() => {
    autoContinuousRef.current = autoContinuousActive
    if (autoRafRef.current !== null) {
      window.cancelAnimationFrame(autoRafRef.current)
      autoRafRef.current = null
    }
    if (!autoContinuousActive) {
      autoStallSinceRef.current = null
      autoNextAttemptRef.current = 0
      return
    }
    if (scrollRef.current === null) return
    let lastTs: number | null = null

    const frame = (timestamp: number): void => {
      if (!autoContinuousRef.current) return
      const element = scrollRef.current
      if (element === null) return
      const max = Math.max(0, element.scrollHeight - element.clientHeight)
      const interval = Math.max(AUTO_READ_MIN_INTERVAL_MS, autoIntervalRef.current)
      const speed = Math.max(1, ((element.clientHeight * 0.9) / interval) * 1000)
      const dt = lastTs === null ? 0 : Math.min(50, Math.max(0, timestamp - lastTs))
      lastTs = timestamp

      // scrollTop 会被浏览器按设备像素钳到非整数（如 13453.33 / max 13454），
      // 0.5px 阈值下会永远差 0.67px：既到不了 else 的「末章结束」，又每帧
      // 都在原地写同一个值。留 2px 容差，避免末尾 0.x 像素导致停不下来。
      if (element.scrollTop < max - 2) {
        if (dt > 0) element.scrollTop = Math.min(max, element.scrollTop + (speed * dt) / 1000)
        autoStallSinceRef.current = null
        // 提前两屏接章：不要等真的贴到底才发 IPC，否则接章那一下必然停顿。
        const distanceBottom = max - element.scrollTop
        if (distanceBottom < Math.max(480, element.clientHeight * 2)) {
          const now = performance.now()
          if (!appendingRef.current && now - autoNextAttemptRef.current > 120) {
            autoNextAttemptRef.current = now
            void autoEnsureNextRef.current()
          }
        } else {
          autoNextAttemptRef.current = 0
        }
      } else {
        const loaded = chaptersRef.current
        const tail = loaded[loaded.length - 1]
        const total = autoTotalRef.current
        if (tail === undefined || tail.result.index >= total - 1) {
          autoFinishRef.current('end')
          return
        }
        const now = performance.now()
        if (autoStallSinceRef.current === null) autoStallSinceRef.current = now
        // 接章在飞：这是**正常等待**，不计入停滞，也不停 rAF。
        if (!appendingRef.current && now - autoNextAttemptRef.current > 250) {
          autoNextAttemptRef.current = now
          void autoEnsureNextRef.current()
        }
        if (!appendingRef.current && now - autoStallSinceRef.current > 3000) {
          autoFinishRef.current('stall')
          return
        }
      }
      autoRafRef.current = window.requestAnimationFrame(frame)
    }
    autoRafRef.current = window.requestAnimationFrame(frame)
    return () => {
      autoContinuousRef.current = false
      if (autoRafRef.current !== null) {
        window.cancelAnimationFrame(autoRafRef.current)
        autoRafRef.current = null
      }
    }
    // 只依赖「是否应当滚动」：间隔 / 章节数 / 接章回调都从 ref 读，
    // 依赖它们会让每一拍都重建 rAF，重建的第一帧 dt=0 —— 看起来就是定时器顿一下。
  }, [autoContinuousActive])
  return {
    autoAdvance,
    autoContinuousActive,
    autoContinuousRef,
    autoEnsureNextRef,
    autoFinishRef,
    autoIntervalRef,
    autoNextAttemptRef,
    autoRafRef,
    autoRead,
    autoReadEnabledRef,
    autoReadStallRef,
    autoStallSinceRef,
    autoTotalRef,
  }
}
