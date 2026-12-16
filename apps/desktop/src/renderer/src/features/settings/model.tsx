import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { SourceRecord } from '@reader/core'
import { comicFilterCss, parseFolderName } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useResolvedTheme } from '@/lib/useTheme'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { loadCoverDisplayPrefs, saveCoverDisplayPrefs } from '@/lib/coverDisplay'
import {
  loadComicPageGap,
  loadComicSpread,
  loadComicSpreadGap,
  loadNovelFlow,
  loadNovelPageTurn,
  saveComicPageGap,
  saveComicSpread,
  saveComicSpreadGap,
  saveNovelFlow,
  saveNovelPageTurn,
  type ComicSpread,
  type NovelFlow
} from '../../reader/shared/preferences'

/** 目录名识别的演示样本：与用户给的例子一致，用来实时预览规则效果。 */
export const FOLDER_NAME_SAMPLE = '[连载][作者甲][作者乙]样例书名 副标题' // i18n:locked 目录名解析的演示数据，故意用中文示例

/** 点「填入示例」写入的规则：状态 + 最多三个作者 + 书名。 */
export const FOLDER_NAME_SAMPLE_PATTERN =
  '^\\[(?<status>[^\\]]+)\\](?:\\[(?<author1>[^\\]]+)\\])?(?:\\[(?<author2>[^\\]]+)\\])?(?:\\[(?<author3>[^\\]]+)\\])?\\s*(?<title>.+)$'

/**
 * 设置页共享模型。
 *
 * 设置页有 29 片叶子，每片只挂载自己；但读写的都是同一份 store 与同一组
 * localStorage 偏好。状态集中在 `useSettingsModel`，叶子组件只消费。
 *
 * 渲染性能：模型拆成三段——
 * - `state`：叶子渲染需要的纯数据（memo，只有真实数据变化才换引用）；
 * - `actions`：全部动作（zustand action / setState / 模块级保存函数，
 *   均为稳定引用，`confirmRemove` 也用 useCallback 固定）；
 * - `shell`：只属于设置壳层的对话框 / 窄屏状态（删除确认、编辑挂载源、
 *   窄屏布局）。它们变化时 SettingsView 自己重渲，但不会让 Provider 里的
 *   叶子 context 换引用，避免「打开删除确认框 → 当前组所有叶子跟着重渲」。
 *
 * 叶子通过 `useSettings()` 拿到的字段名与类型与历史完全一致（state+actions
 * 合并）；`shell` 只给 SettingsView 用。
 */
export function useSettingsModel() {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const scanning = useAppStore((state) => state.scanning)
  const scanBySource = useAppStore((state) => state.scanBySource)
  const pausedSources = useAppStore((state) => state.pausedSources)
  const pauseScan = useAppStore((state) => state.pauseScan)
  const resumeScan = useAppStore((state) => state.resumeScan)
  const setView = useAppStore((state) => state.setView)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const scanSource = useAppStore((state) => state.scanSource)
  const rescanAll = useAppStore((state) => state.rescanAll)
  const removeSource = useAppStore((state) => state.removeSource)
  const pushToast = useAppStore((state) => state.pushToast)
  const continuousScope = useAppStore((state) => state.continuousScope)
  const comicDirection = useAppStore((state) => state.comicDirection)
  const novelDirection = useAppStore((state) => state.novelDirection)
  const novelFontSize = useAppStore((state) => state.novelFontSize)
  const novelTheme = useAppStore((state) => state.novelTheme)
  const autoReadComicIntervalMs = useAppStore((state) => state.autoReadComicIntervalMs)
  const autoReadNovelIntervalMs = useAppStore((state) => state.autoReadNovelIntervalMs)
  const setAutoReadComicInterval = useAppStore((state) => state.setAutoReadComicInterval)
  const setAutoReadNovelInterval = useAppStore((state) => state.setAutoReadNovelInterval)
  const coverSizeMode = useAppStore((state) => state.coverSizeMode)
  const setCoverSizeMode = useAppStore((state) => state.setCoverSizeMode)
  const shelfPageSize = useAppStore((state) => state.shelfPageSize)
  const setShelfPageSize = useAppStore((state) => state.setShelfPageSize)
  const shelfSceneQuality = useAppStore((state) => state.shelfSceneQuality)
  const explodedGroupBy = useAppStore((state) => state.explodedGroupBy)
  const reduceMotion = useAppStore((state) => state.reduceMotion)
  const setReduceMotion = useAppStore((state) => state.setReduceMotion)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const appTheme = useAppStore((state) => state.appTheme)
  const accentColor = useAppStore((state) => state.accentColor)
  const themePlugin = useAppStore((state) => state.themePlugin)
  const comicWarmth = useAppStore((state) => state.comicWarmth)
  const comicBrightness = useAppStore((state) => state.comicBrightness)
  const resolvedTheme = useResolvedTheme()
  const pageFilter = comicFilterCss(comicWarmth, comicBrightness)
  const folderNamePattern = useAppStore((state) => state.folderNamePattern)
  const [folderPatternDraft, setFolderPatternDraft] = useState(folderNamePattern)
  const [folderPatternSaved, setFolderPatternSaved] = useState(false)
  // parseFolderName 每次返回新对象，memo 住避免它让 state 引用每渲染必变。
  const folderPreview = useMemo(
    () => parseFolderName(FOLDER_NAME_SAMPLE, folderPatternDraft),
    [folderPatternDraft]
  )

  useEffect(() => {
    setFolderPatternDraft(folderNamePattern)
  }, [folderNamePattern])

  const [comicSpread, setComicSpread] = useState<ComicSpread>(loadComicSpread)
  const [comicSpreadGap, setComicSpreadGap] = useState(loadComicSpreadGap)
  const [comicPageGap, setComicPageGap] = useState(loadComicPageGap)
  const [novelFlow, setNovelFlow] = useState<NovelFlow>(loadNovelFlow)
  const [novelPageTurn, setNovelPageTurn] = useState(loadNovelPageTurn)
  const [coverDisplay, setCoverDisplay] = useState(loadCoverDisplayPrefs)

  // 结构级窄屏判断走三档断点：compact / medium 都用顶部横向 chip + 单列叶子列；
  // 旧的 720 只保留给列表列宽等「细节」，不再决定设置页结构（见 shared/responsive.ts）。
  const tier = useLayoutTier()
  const narrow = tier !== 'expanded'

  const [pending, setPending] = useState<SourceRecord | null>(null)
  const [editing, setEditing] = useState<SourceRecord | null>(null)
  const [removing, setRemoving] = useState(false)

  const confirmRemove = useCallback(async (): Promise<void> => {
    if (!pending) return
    setRemoving(true)
    await removeSource(pending.id)
    setRemoving(false)
    setPending(null)
  }, [pending, removeSource])

  const state = useMemo(
    () => ({
      sources,
      books,
      scanning,
      scanBySource,
      pausedSources,
      continuousScope,
      comicDirection,
      novelDirection,
      novelFontSize,
      novelTheme,
      autoReadComicIntervalMs,
      autoReadNovelIntervalMs,
      coverSizeMode,
      shelfPageSize,
      shelfSceneQuality,
      explodedGroupBy,
      reduceMotion,
      appTheme,
      accentColor,
      themePlugin,
      comicWarmth,
      comicBrightness,
      resolvedTheme,
      pageFilter,
      folderNamePattern,
      folderPatternDraft,
      folderPatternSaved,
      folderPreview,
      comicSpread,
      comicSpreadGap,
      comicPageGap,
      novelFlow,
      novelPageTurn,
      coverDisplay
    }),
    [
      sources,
      books,
      scanning,
      scanBySource,
      pausedSources,
      continuousScope,
      comicDirection,
      novelDirection,
      novelFontSize,
      novelTheme,
      autoReadComicIntervalMs,
      autoReadNovelIntervalMs,
      coverSizeMode,
      shelfPageSize,
      shelfSceneQuality,
      explodedGroupBy,
      reduceMotion,
      appTheme,
      accentColor,
      themePlugin,
      comicWarmth,
      comicBrightness,
      resolvedTheme,
      pageFilter,
      folderNamePattern,
      folderPatternDraft,
      folderPatternSaved,
      folderPreview,
      comicSpread,
      comicSpreadGap,
      comicPageGap,
      novelFlow,
      novelPageTurn,
      coverDisplay
    ]
  )

  const actions = useMemo(
    () => ({
      pauseScan,
      resumeScan,
      setView,
      pushRoute,
      setLibraryScope,
      scanSource,
      rescanAll,
      removeSource,
      pushToast,
      setAutoReadComicInterval,
      setAutoReadNovelInterval,
      setCoverSizeMode,
      setShelfPageSize,
      setReduceMotion,
      updateSettings,
      setFolderPatternDraft,
      setFolderPatternSaved,
      setComicSpread,
      setComicSpreadGap,
      setComicPageGap,
      setNovelFlow,
      setNovelPageTurn,
      setCoverDisplay,
      saveComicSpread,
      saveComicSpreadGap,
      saveComicPageGap,
      saveNovelFlow,
      saveNovelPageTurn,
      saveCoverDisplayPrefs
    }),
    [
      pauseScan,
      resumeScan,
      setView,
      pushRoute,
      setLibraryScope,
      scanSource,
      rescanAll,
      removeSource,
      pushToast,
      setAutoReadComicInterval,
      setAutoReadNovelInterval,
      setCoverSizeMode,
      setShelfPageSize,
      setReduceMotion,
      updateSettings,
      setFolderPatternDraft,
      setFolderPatternSaved,
      setComicSpread,
      setComicSpreadGap,
      setComicPageGap,
      setNovelFlow,
      setNovelPageTurn,
      setCoverDisplay,
      saveComicSpread,
      saveComicSpreadGap,
      saveComicPageGap,
      saveNovelFlow,
      saveNovelPageTurn,
      saveCoverDisplayPrefs
    ]
  )

  // 壳层状态只服务 SettingsView 的对话框 / 窄屏布局，不进叶子 context。
  const shell = useMemo(
    () => ({
      narrow,
      pending,
      setPending,
      editing,
      setEditing,
      removing,
      confirmRemove
    }),
    [narrow, pending, editing, removing, confirmRemove]
  )

  return { state, actions, shell }
}

export type SettingsModel = ReturnType<typeof useSettingsModel>
export type SettingsState = SettingsModel['state']
export type SettingsActions = SettingsModel['actions']
export type SettingsShell = SettingsModel['shell']
/** 叶子通过 useSettings 拿到的扁平值：字段名 / 类型与改造前一致。 */
export type SettingsLeafValue = SettingsState & SettingsActions

const SettingsStateContext = createContext<SettingsState | null>(null)
const SettingsActionsContext = createContext<SettingsActions | null>(null)

export function SettingsProvider({
  state,
  actions,
  children
}: {
  state: SettingsState
  actions: SettingsActions
  children: ReactNode
}): JSX.Element {
  return (
    <SettingsStateContext.Provider value={state}>
      <SettingsActionsContext.Provider value={actions}>{children}</SettingsActionsContext.Provider>
    </SettingsStateContext.Provider>
  )
}

export function useSettings(): SettingsLeafValue {
  const state = useContext(SettingsStateContext)
  const actions = useContext(SettingsActionsContext)
  // hook 顺序必须无条件；合并结果再 memo，避免消费方拿到新对象字面量。
  const merged = useMemo(
    () => (state !== null && actions !== null ? { ...state, ...actions } : null),
    [state, actions]
  )
  if (state === null || actions === null || merged === null) {
    throw new Error('useSettings must be used inside SettingsProvider')
  }
  return merged
}
