import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { SourceRecord } from '@reader/core'
import { comicFilterCss, parseFolderName } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useResolvedTheme } from '@/lib/useTheme'
import { useNarrowViewport } from '@/lib/useViewport'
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
import { t } from '@/lib/i18n'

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
  const testSource = useAppStore((state) => state.testSource)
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
  const comicWarmth = useAppStore((state) => state.comicWarmth)
  const comicBrightness = useAppStore((state) => state.comicBrightness)
  const resolvedTheme = useResolvedTheme()
  const pageFilter = comicFilterCss(comicWarmth, comicBrightness)
  const folderNamePattern = useAppStore((state) => state.folderNamePattern)
  const [folderPatternDraft, setFolderPatternDraft] = useState(folderNamePattern)
  const [folderPatternSaved, setFolderPatternSaved] = useState(false)
  const folderPreview = parseFolderName(FOLDER_NAME_SAMPLE, folderPatternDraft)

  useEffect(() => {
    setFolderPatternDraft(folderNamePattern)
  }, [folderNamePattern])

  const [comicSpread, setComicSpread] = useState<ComicSpread>(loadComicSpread)
  const [comicSpreadGap, setComicSpreadGap] = useState(loadComicSpreadGap)
  const [comicPageGap, setComicPageGap] = useState(loadComicPageGap)
  const [novelFlow, setNovelFlow] = useState<NovelFlow>(loadNovelFlow)
  const [novelPageTurn, setNovelPageTurn] = useState(loadNovelPageTurn)
  const [coverDisplay, setCoverDisplay] = useState(loadCoverDisplayPrefs)

  const narrow = useNarrowViewport()

  const [pending, setPending] = useState<SourceRecord | null>(null)
  const [editing, setEditing] = useState<SourceRecord | null>(null)
  const [removing, setRemoving] = useState(false)
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null)

  async function confirmRemove(): Promise<void> {
    if (!pending) return
    setRemoving(true)
    await removeSource(pending.id)
    setRemoving(false)
    setPending(null)
  }

  async function handleTestSource(source: SourceRecord): Promise<void> {
    if (source.kind === 'local') return
    setTestingSourceId(source.id)
    try {
      const result = await testSource(source.id)
      pushToast(
        t('settings.connection.ok', { label: source.label, entries: result.entries, elapsedMs: result.elapsedMs }),
        'success'
      )
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setTestingSourceId(null)
    }
  }

  return {
    sources,
    books,
    scanning,
    scanBySource,
    pausedSources,
    pauseScan,
    resumeScan,
    setView,
    pushRoute,
    setLibraryScope,
    scanSource,
    rescanAll,
    removeSource,
    testSource,
    pushToast,
    continuousScope,
    comicDirection,
    novelDirection,
    novelFontSize,
    novelTheme,
    autoReadComicIntervalMs,
    autoReadNovelIntervalMs,
    setAutoReadComicInterval,
    setAutoReadNovelInterval,
    coverSizeMode,
    setCoverSizeMode,
    shelfPageSize,
    setShelfPageSize,
    shelfSceneQuality,
    explodedGroupBy,
    reduceMotion,
    setReduceMotion,
    updateSettings,
    appTheme,
    accentColor,
    comicWarmth,
    comicBrightness,
    resolvedTheme,
    pageFilter,
    folderNamePattern,
    folderPatternDraft,
    setFolderPatternDraft,
    folderPatternSaved,
    setFolderPatternSaved,
    folderPreview,
    comicSpread,
    setComicSpread,
    comicSpreadGap,
    setComicSpreadGap,
    comicPageGap,
    setComicPageGap,
    novelFlow,
    setNovelFlow,
    novelPageTurn,
    setNovelPageTurn,
    coverDisplay,
    setCoverDisplay,
    narrow,
    pending,
    setPending,
    editing,
    setEditing,
    removing,
    testingSourceId,
    confirmRemove,
    handleTestSource,
    saveComicSpread,
    saveComicSpreadGap,
    saveComicPageGap,
    saveNovelFlow,
    saveNovelPageTurn,
    saveCoverDisplayPrefs
  }
}

export type SettingsModel = ReturnType<typeof useSettingsModel>

const SettingsContext = createContext<SettingsModel | null>(null)

export function SettingsProvider({
  value,
  children
}: {
  value: SettingsModel
  children: ReactNode
}): JSX.Element {
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsModel {
  const value = useContext(SettingsContext)
  if (value === null) throw new Error('useSettings must be used inside SettingsProvider')
  return value
}
