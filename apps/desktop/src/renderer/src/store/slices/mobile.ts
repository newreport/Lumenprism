/**
 * Slice：双树之间共享的「移动壳」状态（第十一批）。
 *
 * 两棵树（desktop / mobile）切换时会卸载整棵 React 树，凡是只活在组件 state 里的
 * 东西都会丢。这个 slice 专门装那些必须跨树活下来的少量状态：
 *
 * - `mobileTripleView`：三合一页（笔记 / 整理 / 统计）当前停在哪一页；
 * - `mobileSettingsGroup`：手机设置停在哪一组（null = 组列表根屏）；
 * - `scrollMemory`：按路由 key 记滚动位置，切树后按同一个 key 还原；
 * - `readerMirror`：阅读器当前页码镜像。进度落库是 800ms 防抖 + 异步，
 *   切树瞬间新树重挂载可能读到旧进度，所以额外在内存里留一份同步镜像。
 *
 * 这里不做持久化：`scrollMemory` / `readerMirror` 是会话内状态，重启后由数据库
 * 里的真实进度决定，不需要写进 settings.json。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'

/** 三合一里的三页，与 Route 的 name 一一对应。 */
export type MobileTripleView = 'notes' | 'organize' | 'stats'
export const MOBILE_TRIPLE_VIEWS: readonly MobileTripleView[] = ['notes', 'organize', 'stats']

/** 设置七组。与 `SettingsDock` 的 `SettingsDockKey` 同集合；这里不 import 组件，避免 store 依赖 UI。 */
export type MobileSettingsGroup =
  | 'appearance'
  | 'reading'
  | 'plugins'
  | 'data'
  | 'lan'
  | 'transfer'
  | 'about'

export interface ReaderMirror {
  bookId: string
  pageIndex: number
  /** 章内进度 0–1（小说这类连续滚动阅读器用；漫画恒 undefined）。 */
  ratio?: number
}

export interface MobileSlice {
  mobileTripleView: MobileTripleView
  setMobileTripleView: (view: MobileTripleView) => void
  /** null = 设置组列表根屏（QQ 式入口）；有值 = 该组详情页。 */
  mobileSettingsGroup: MobileSettingsGroup | null
  setMobileSettingsGroup: (group: MobileSettingsGroup | null) => void
  /** key 用 `routeScrollKey()` 生成（见 `features/mobile/scrollMemory.ts`）。 */
  scrollMemory: Record<string, number>
  rememberScroll: (key: string, top: number) => void
  readerMirror: ReaderMirror | null
  setReaderMirror: (bookId: string, pageIndex: number, ratio?: number) => void
  clearReaderMirror: () => void
}

export const createMobileSlice: StateCreator<AppState, [], [], MobileSlice> = (set, get) => ({
  mobileTripleView: 'notes',
  setMobileTripleView(view) {
    if (get().mobileTripleView === view) return
    set({ mobileTripleView: view })
  },

  mobileSettingsGroup: null,
  setMobileSettingsGroup(group) {
    if (get().mobileSettingsGroup === group) return
    set({ mobileSettingsGroup: group })
  },

  scrollMemory: {},
  rememberScroll(key, top) {
    const previous = get().scrollMemory
    // 只在变化超过 1px 时写，避免滚动事件把 store 刷成高频渲染源。
    if (Math.abs((previous[key] ?? 0) - top) < 1) return
    set({ scrollMemory: { ...previous, [key]: top } })
  },

  readerMirror: null,
  setReaderMirror(bookId, pageIndex, ratio) {
    const previous = get().readerMirror
    // 同书同页同进度视为无变化，别把滚动事件刷成高频渲染源。
    if (
      previous?.bookId === bookId &&
      previous.pageIndex === pageIndex &&
      (ratio === undefined || Math.abs((previous.ratio ?? 0) - ratio) < 0.002)
    ) {
      return
    }
    set({ readerMirror: { bookId, pageIndex, ratio } })
  },
  clearReaderMirror() {
    if (get().readerMirror === null) return
    set({ readerMirror: null })
  }
})
