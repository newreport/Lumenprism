import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { SourceRecord } from '@reader/core'
import {
  ACCENTS,
  COMIC_BRIGHTNESS_MAX,
  COMIC_BRIGHTNESS_MIN,
  COMIC_WARMTH_MAX,
  COMIC_WARMTH_MIN,
  accentOf,
  comicFilterCss,
  parseFolderName,
  themeModeOf,
  type AppTheme
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { formatDate, formatRelative, truncateMiddle } from '@/lib/format'
import { useResolvedTheme } from '@/lib/useTheme'
import {
  COVER_KB_MAX,
  COVER_KB_MIN,
  COVER_WIDTH_MAX,
  COVER_WIDTH_MIN,
  loadCoverDisplayPrefs,
  saveCoverDisplayPrefs
} from '@/lib/coverDisplay'
import { useNarrowViewport } from '@/lib/useViewport'
import { BlurFade } from '@/components/magic/BlurFade'
import { ShimmerButton } from '@/components/magic/ShimmerButton'
import { DataSection } from '@/components/DataSection'
import { CacheSection } from '@/components/CacheSection'
import { BackupSection } from '@/components/BackupSection'
import { SyncSection } from '@/components/SyncSection'
import { AppLockSection } from '@/components/AppLockSection'
import { ImageEnhanceSettings } from '@/components/ImageEnhanceSettings'
import { LogSection } from '@/components/LogSection'
import { PluginSettingsSection } from '@/components/PluginSettingsSection'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { PageTurnAnimationControl } from '@/components/PageTurnAnimationControl'
import { ReaderTextRulesSection } from '@/components/ReaderTextRulesSection'
import { FontLibrarySection } from '@/components/FontLibrarySection'
import { AiDictionarySection, DictionarySettingsSection } from '@/components/AiDictionarySection'
import { LanguageSection } from '@/components/LanguageSection'
import { InteropSettingsSection, TtsSettingsSection } from '@/components/InteropSettingsSection'
import {
  SETTINGS_LEAF_GROUPS,
  SettingsDock,
  SettingsLeafNav,
  defaultLeafOf,
  groupOfLeaf,
  type SettingsDockKey,
  type SettingsLeafKey
} from '@/components/SettingsDock'
import {
  loadComicSpread,
  loadComicSpreadGap,
  loadComicPageGap,
  loadNovelFlow,
  loadNovelPageTurn,
  saveComicSpread,
  saveComicSpreadGap,
  saveComicPageGap,
  saveNovelFlow,
  saveNovelPageTurn,
  type ComicSpread,
  type NovelFlow
} from './reader/shared/preferences'
import {
  ChevronLeftIcon,
  CloudIcon,
  FolderIcon,
  NetworkIcon,
  PencilIcon,
  RefreshIcon,
  ServerIcon,
  TrashIcon
} from '@/components/icons'
import { t } from '@/lib/i18n'

const EASE = [0.22, 1, 0.36, 1] as const
const APP_VERSION = '0.1.0'

/** 明暗四选一；顺序即展示顺序，「跟随系统」放最后（它是兜底选项，不是首选）。 */
const APP_THEME_OPTIONS: ReadonlyArray<{ key: AppTheme; label: string }> = [
  { key: 'light', get label() { return t('theme.light') } },
  { key: 'dark', get label() { return t('theme.dark') } },
  { key: 'black', get label() { return t('theme.black') } },
  { key: 'system', get label() { return t('theme.system') } }
]

/** 目录名识别的演示样本：与用户给的例子一致，用来实时预览规则效果。 */
const FOLDER_NAME_SAMPLE = '[连载][作者甲][作者乙]样例书名 副标题' // i18n:locked 目录名解析的演示数据，故意用中文示例
/** 点「填入示例」写入的规则：状态 + 最多三个作者 + 书名。 */
const FOLDER_NAME_SAMPLE_PATTERN =
  '^\\[(?<status>[^\\]]+)\\](?:\\[(?<author1>[^\\]]+)\\])?(?:\\[(?<author2>[^\\]]+)\\])?(?:\\[(?<author3>[^\\]]+)\\])?\\s*(?<title>.+)$'

/** 分组小标题：全站统一的 11px 大写字距标签。 */
function GroupHeading({ children }: { children: string }): JSX.Element {
  return (
    <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
      {children}
    </h2>
  )
}

/** 设置卡片：白底 + 极轻阴影，与书架、阅读器面板同一套语言。 */
function SettingCard({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      className="rounded-card border-2 border-ink-900 bg-surface p-5 shadow-hard"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '320px' }}
    >
      {children}
    </div>
  )
}

/**
 * 只挂载当前叶子：非当前叶子的设置子树不进 DOM。
 * 设置组件里有 IO / 订阅（日志、AI 状态、扫描进度），全部挂着会白跑。
 */
function Shown({ when, children }: { when: boolean; children: ReactNode }): JSX.Element | null {
  return when ? <>{children}</> : null
}

function SourceGlyph({ kind }: { kind: SourceRecord['kind'] }): JSX.Element {
  if (kind === 'smb') return <NetworkIcon size={16} />
  if (kind === 'webdav') return <CloudIcon size={16} />
  if (kind === 'ftp') return <ServerIcon size={16} />
  return <FolderIcon size={16} />
}

const MOUNT_LABEL: Record<SourceRecord['kind'], string> = {
  get local() { return t('sidebar.local-folder') },
  get smb() { return t('sources.kind.smb') },
  webdav: 'WebDAV',
  ftp: 'FTP'
}

export function SettingsView(): JSX.Element {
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
  /** 跨本连续阅读范围（REQ-05.8） */
  const continuousScope = useAppStore((state) => state.continuousScope)
  /** 漫画翻页方向（REQ-06） */
  const comicDirection = useAppStore((state) => state.comicDirection)
  /** 小说方向 / 字号 / 主题（与小说阅读器共用 settings.json） */
  const novelDirection = useAppStore((state) => state.novelDirection)
  const novelFontSize = useAppStore((state) => state.novelFontSize)
  const novelTheme = useAppStore((state) => state.novelTheme)
  const autoReadComicIntervalMs = useAppStore((state) => state.autoReadComicIntervalMs)
  const autoReadNovelIntervalMs = useAppStore((state) => state.autoReadNovelIntervalMs)
  const setAutoReadComicInterval = useAppStore((state) => state.setAutoReadComicInterval)
  const setAutoReadNovelInterval = useAppStore((state) => state.setAutoReadNovelInterval)
  /** 封面尺寸模式（REQ-18）：统一大小 / 按第一页大小 */
  const coverSizeMode = useAppStore((state) => state.coverSizeMode)
  const setCoverSizeMode = useAppStore((state) => state.setCoverSizeMode)
  const reduceMotion = useAppStore((state) => state.reduceMotion)
  const setReduceMotion = useAppStore((state) => state.setReduceMotion)
  const updateSettings = useAppStore((state) => state.updateSettings)
  /** 外观主题（明暗 / 主题色 / 漫画滤镜） */
  const appTheme = useAppStore((state) => state.appTheme)
  const accentColor = useAppStore((state) => state.accentColor)
  const comicWarmth = useAppStore((state) => state.comicWarmth)
  const comicBrightness = useAppStore((state) => state.comicBrightness)
  const resolvedTheme = useResolvedTheme()
  const pageFilter = comicFilterCss(comicWarmth, comicBrightness)
  /** 目录名正则（settings.json）；编辑中的草稿与落盘值分开，避免每敲一个字就写盘 */
  const folderNamePattern = useAppStore((state) => state.folderNamePattern)
  const [folderPatternDraft, setFolderPatternDraft] = useState(folderNamePattern)
  const [folderPatternSaved, setFolderPatternSaved] = useState(false)
  const folderPreview = parseFolderName(FOLDER_NAME_SAMPLE, folderPatternDraft)

  // 设置是异步读回来的：草稿要跟上落盘值，否则首次进设置页看到的是一条空规则。
  useEffect(() => {
    setFolderPatternDraft(folderNamePattern)
  }, [folderNamePattern])
  /**
   * 阅读器顶栏用 localStorage 的两组纯视图偏好。
   * 设置页读写**同一个键**，所以「阅读器里改了，设置页显示新值」是自然成立的。
   */
  const [comicSpread, setComicSpread] = useState<ComicSpread>(loadComicSpread)
  const [comicSpreadGap, setComicSpreadGap] = useState(loadComicSpreadGap)
  const [comicPageGap, setComicPageGap] = useState(loadComicPageGap)
  const [novelFlow, setNovelFlow] = useState<NovelFlow>(loadNovelFlow)
  const [novelPageTurn, setNovelPageTurn] = useState(loadNovelPageTurn)
  /**
   * 封面显示档（第二层缓存）：存储是 localStorage，这里用 state 只是为了
   * 拖动滑杆时数字立刻跟着变；存值函数已经做夹紧。
   */
  const [coverDisplay, setCoverDisplay] = useState(loadCoverDisplayPrefs)

  const narrow = useNarrowViewport()

  /**
   * 当前栏目。默认 reading：日常最常改的是翻页方向。
   * 只放组件内 state —— 不落盘（不新增 settings 键），重开应用回到默认栏目。
   */
  const [active, setActive] = useState<SettingsDockKey>('reading')
  /** 当前叶子；切组时落到该组第一片叶子。 */
  const [leaf, setLeaf] = useState<SettingsLeafKey>(defaultLeafOf('reading'))

  function changeGroup(next: SettingsDockKey): void {
    setActive(next)
    setLeaf(defaultLeafOf(next))
  }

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

  /** 挂载后的连接自检：新建连接、列一次根目录，结果直接告诉用户目录是否可见。 */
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

  /** 外观：明暗与主题色 + 封面尺寸 + 书架卡片大小说明（滑杆在书架工具栏上）。 */
  function renderAppearance(current: SettingsLeafKey): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <Shown when={current === 'look.font'}>
          <LanguageSection />
          <section className="space-y-2">
            <GroupHeading>{t('settings.fonts.title')}</GroupHeading>
            <SettingCard>
              <FontLibrarySection />
            </SettingCard>
          </section>
        </Shown>
        <Shown when={current === 'look.theme'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.appearance.title')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.appearance.mode')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.appearance.mode-desc')}</p>
            <div
              role="radiogroup"
              aria-label={t('settings.appearance.theme')}
              data-testid="app-theme"
              className="mt-3 flex flex-wrap gap-2"
            >
              {APP_THEME_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={appTheme === option.key}
                  data-theme-choice={option.key}
                  onClick={() => void updateSettings({ appTheme: option.key })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    appTheme === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <p className="mt-6 text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.appearance.accent')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.appearance.accent-desc')}</p>
            <div
              role="radiogroup"
              aria-label={t('settings.appearance.accent')}
              data-testid="accent-swatches"
              className="mt-3 flex flex-wrap gap-2.5"
            >
              {ACCENTS.map((accent) => {
                const active = accentColor === accent.id
                return (
                  <button
                    key={accent.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={t('settings.appearance.accent-aria', { label: accent.label })}
                    title={`${accent.label}（${accent.en}）`}
                    data-accent={accent.id}
                    onClick={() => void updateSettings({ accentColor: accent.id })}
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-full border transition-transform',
                      active
                        ? 'border-ink-900 ring-2 ring-accent-soft scale-110'
                        : 'border-ink-900/10 hover:scale-110'
                    )}
                    style={{ backgroundColor: accentOf(accent.id)[themeModeOf(resolvedTheme)] }}
                  >
                    {active ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-accent-contrast" aria-hidden="true" />
                    ) : null}
                  </button>
                )
              })}
            </div>

            <p className="mt-6 text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.comic.title')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.comic.desc')}</p>
            <div className="mt-3 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>{t('settings.comic.warmth')}</span>
                  <span className="tabular-nums text-ink-700">
                    {comicWarmth === 0 ? t('common.off') : `${comicWarmth}%`}
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="comic-warmth"
                  min={COMIC_WARMTH_MIN}
                  max={COMIC_WARMTH_MAX}
                  step={5}
                  value={comicWarmth}
                  aria-label={t('settings.comic.warmth-aria')}
                  onChange={(event) => void updateSettings({ comicWarmth: Number(event.target.value) })}
                  className="lp-range mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>{t('settings.comic.brightness')}</span>
                  <span className="tabular-nums text-ink-700">{comicBrightness}%</span>
                </div>
                <input
                  type="range"
                  data-testid="comic-brightness"
                  min={COMIC_BRIGHTNESS_MIN}
                  max={COMIC_BRIGHTNESS_MAX}
                  step={5}
                  value={comicBrightness}
                  aria-label={t('settings.comic.brightness-aria')}
                  onChange={(event) => void updateSettings({ comicBrightness: Number(event.target.value) })}
                  className="lp-range mt-1.5 w-full"
                />
              </div>
              {/* 实时预览：用同一份 filter 字符串，所见即阅读器所得 */}
              <div
                className="mt-3 flex items-center gap-3"
                data-testid="comic-filter-preview"
                data-filter={pageFilter}
              >
                <span className="h-10 w-16 shrink-0 overflow-hidden rounded-lg border border-ink-900/10 bg-paper-200">
                  <span
                    className="block h-full w-full"
                    style={{
                      filter: pageFilter === 'none' ? undefined : pageFilter,
                      background:
                        'linear-gradient(135deg, #ffffff 0%, #dbe9ff 38%, #b9c6d6 62%, #ffffff 100%)'
                    }}
                  />
                </span>
                <span className="text-[11px] leading-relaxed text-ink-400">
                  {pageFilter === 'none' ? t('settings.comic.no-filter') : t('settings.comic.filter', { pageFilter: pageFilter })}
                </span>
              </div>
            </div>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'look.shelf'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.cover.title')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.cover.title')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.cover.desc')}</p>
            <div
              role="radiogroup"
              aria-label={t('settings.cover.title')}
              data-testid="cover-size-mode"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  {
                    key: 'uniform',
                    label: t('settings.cover.uniform'),
                    hint: t('settings.cover.uniform-hint')
                  },
                  {
                    key: 'firstPage',
                    label: t('settings.cover.first-page'),
                    hint: t('settings.cover.first-page-hint')
                  }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={coverSizeMode === option.key}
                  data-testid={`cover-size-${option.key === 'uniform' ? 'uniform' : 'first-page'}`}
                  title={option.hint}
                  onClick={() => setCoverSizeMode(option.key)}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    coverSizeMode === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
              {coverSizeMode === 'uniform'
                ? t('settings.cover.summary-uniform')
                : t('settings.cover.summary-first-page')}
            </p>
          </SettingCard>

          <SettingCard>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                  {t('settings.motion.reduce')}
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                  {t('settings.motion.reduce-desc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={reduceMotion}
                data-testid="reduce-motion-toggle"
                onClick={() => setReduceMotion(!reduceMotion)}
                className={cn(
                  'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                  reduceMotion ? 'bg-ink-900' : 'bg-ink-200'
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow-sm transition-transform',
                    reduceMotion ? 'translate-x-[22px]' : 'translate-x-0.5'
                  )}
                />
              </button>
            </div>
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.cover.quality')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.cover.quality-desc')}</p>
            <div className="mt-3 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>{t('settings.cover.width')}</span>
                  <span className="tabular-nums text-ink-700">{coverDisplay.maxWidth}px</span>
                </div>
                <input
                  type="range"
                  data-testid="cover-display-width"
                  min={COVER_WIDTH_MIN}
                  max={COVER_WIDTH_MAX}
                  step={20}
                  value={coverDisplay.maxWidth}
                  aria-label={t('settings.cover.width-aria')}
                  onChange={(event) =>
                    setCoverDisplay(saveCoverDisplayPrefs({ maxWidth: Number(event.target.value) }))
                  }
                  className="lp-range mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>{t('settings.cover.bytes')}</span>
                  <span className="tabular-nums text-ink-700">{coverDisplay.maxKb}KB</span>
                </div>
                <input
                  type="range"
                  data-testid="cover-display-kb"
                  min={COVER_KB_MIN}
                  max={COVER_KB_MAX}
                  step={10}
                  value={coverDisplay.maxKb}
                  aria-label={t('settings.cover.bytes-aria')}
                  onChange={(event) =>
                    setCoverDisplay(saveCoverDisplayPrefs({ maxKb: Number(event.target.value) }))
                  }
                  className="lp-range mt-1.5 w-full"
                />
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
              {t('settings.cover.quality-hint')}</p>
          </SettingCard>
        </section>

        <section className="space-y-2">
          <GroupHeading>{t('settings.shelf-cards.title')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">{t('settings.shelf-cards.size')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.shelf-cards.desc')}</p>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
              {t('settings.shelf-cards.hint')}</p>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'look.motion'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.look.motion')}</GroupHeading>
            <SettingCard>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                    {t('settings.motion.reduce')}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                    {t('settings.motion.reduce-desc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={reduceMotion}
                  data-testid="reduce-motion-toggle"
                  onClick={() => setReduceMotion(!reduceMotion)}
                  className={cn(
                    'relative h-6 w-11 shrink-0 rounded-full border-2 border-ink-900 transition-colors',
                    reduceMotion ? 'bg-ink-900' : 'bg-surface'
                  )}
                >
                  <span
                    className={cn(
                      'absolute top-0.5 h-4.5 w-4.5 rounded-full border-2 border-ink-900 bg-surface transition-transform',
                      reduceMotion ? 'translate-x-5' : 'translate-x-0.5'
                    )}
                  />
                </button>
              </div>
            </SettingCard>
          </section>
        </Shown>
      </div>
    )
  }
  /** 阅读：按叶子只挂载一组控件；漫画 / 小说仍读写阅读器同一份值。 */
  function renderReading(current: SettingsLeafKey): JSX.Element {
    if (current === 'read.pdf') {
      return (
        <div className="flex flex-col gap-7">
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.read.pdf')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.leaf.read.pdf')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.leaf.read.pdf-note')}
              </p>
            </SettingCard>
          </section>
        </div>
      )
    }
    if (current === 'read.auto') {
      return (
        <div className="flex flex-col gap-7">
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.read.auto')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.auto-read.comic')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.auto-read.comic-desc')}
              </p>
              <input
                type="range"
                data-testid="settings-comic-auto-interval"
                data-interval-ms={autoReadComicIntervalMs}
                aria-label={t('settings.auto-read.comic-aria')}
                min={0.1}
                max={60}
                step={0.1}
                value={Number((autoReadComicIntervalMs / 1000).toFixed(1))}
                onChange={(event) => setAutoReadComicInterval(Number(event.target.value) * 1000)}
                className="lp-range mt-3 w-full"
              />
            </SettingCard>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.auto-read.novel')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.auto-read.novel-desc')}
              </p>
              <input
                type="range"
                data-testid="settings-novel-auto-interval"
                data-interval-ms={autoReadNovelIntervalMs}
                aria-label={t('settings.auto-read.novel-aria')}
                min={0.1}
                max={60}
                step={0.1}
                value={Number((autoReadNovelIntervalMs / 1000).toFixed(1))}
                onChange={(event) => setAutoReadNovelInterval(Number(event.target.value) * 1000)}
                className="lp-range mt-3 w-full"
              />
            </SettingCard>
            <p className="px-1 text-[11px] leading-relaxed text-ink-300">
              {t('settings.auto-read.scope-note')}
            </p>
          </section>
        </div>
      )
    }
    return (
      <div className="flex flex-col gap-7">
        <Shown when={current === 'read.comic'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.section.comic')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.reading.direction-title')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.reading.direction-desc')}</p>

            <div className="mt-4 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-ink-300">
                  {t('reader.comic.direction')}</p>
                <div
                  role="radiogroup"
                  aria-label={t('reader.comic.direction')}
                  data-testid="comic-direction"
                  className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-paper-100/80 p-1"
                >
                  {(
                    [
                      { key: 'ttb', label: t('reader.comic.direction-ttb'), hint: t('settings.reading.ttb-hint') },
                      { key: 'ltr', label: t('reader.comic.direction-ltr'), hint: t('reader.comic.direction-ltr-hint') },
                      { key: 'rtl', label: t('reader.comic.direction-rtl'), hint: t('settings.reading.rtl-hint') }
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={comicDirection === option.key}
                      data-testid={`comic-direction-${option.key}`}
                      title={option.hint}
                      onClick={() => updateSettings({ comicDirection: option.key })}
                      className={cn(
                        'flex h-8 items-center justify-center rounded-lg px-2 text-[12px] font-medium transition-colors',
                        comicDirection === option.key
                          ? 'bg-surface text-ink-900 shadow-card'
                          : 'text-ink-500 hover:text-ink-900'
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-300">
                  {comicDirection === 'ttb'
                    ? t('settings.reading.ttb-hint')
                    : comicDirection === 'ltr'
                      ? t('reader.comic.direction-ltr-hint')
                      : t('settings.reading.rtl-hint')}
                </p>
              </div>

              <div className="lg:border-l lg:border-ink-100 lg:pl-6">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-ink-300">
                  {t('settings.reading.layout-label')}</p>
                <div
                  role="radiogroup"
                  aria-label={t('settings.reading.spread')}
                  data-testid="settings-comic-spread"
                  data-spread={comicSpread}
                  className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-paper-100/80 p-1"
                >
                  {(
                    [
                      { key: 'single', label: t('reader.comic.single'), hint: t('settings.reading.single-hint') },
                      { key: 'double', label: t('reader.comic.double'), hint: t('settings.reading.double-hint') }
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={comicSpread === option.key}
                      data-testid={`settings-comic-spread-${option.key}`}
                      title={option.hint}
                      onClick={() => {
                        setComicSpread(option.key)
                        saveComicSpread(option.key)
                      }}
                      className={cn(
                        'flex h-8 items-center justify-center rounded-lg px-2 text-[12px] font-medium transition-colors',
                        comicSpread === option.key
                          ? 'bg-surface text-ink-900 shadow-card'
                          : 'text-ink-500 hover:text-ink-900'
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-500">
                  <span className="shrink-0">{t('reader.comic.gutter')}</span>
                  <input
                    type="range"
                    data-testid="settings-comic-spread-gap"
                    aria-label={t('reader.comic.gutter-aria')}
                    min={-40}
                    max={40}
                    step={1}
                    value={comicSpreadGap}
                    disabled={comicSpread !== 'double'}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      setComicSpreadGap(next)
                      saveComicSpreadGap(next)
                    }}
                    className="h-1 min-w-0 flex-1 accent-ink-900 disabled:opacity-40"
                  />
                  <span className="w-10 shrink-0 text-right tabular-nums text-ink-700">{comicSpreadGap}px</span>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-100/70 pt-4 text-[11.5px] text-ink-500">
              <span className="shrink-0">{t('settings.reading.page-gap')}</span>
              <input
                type="range"
                data-testid="settings-comic-page-gap"
                aria-label={t('reader.comic.gap-aria')}
                min={-40}
                max={40}
                step={1}
                value={comicPageGap}
                disabled={comicDirection !== 'ttb'}
                onDoubleClick={() => {
                  setComicPageGap(0)
                  saveComicPageGap(0)
                }}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  setComicPageGap(next)
                  saveComicPageGap(next)
                }}
                className="h-1 min-w-0 flex-1 accent-ink-900 disabled:opacity-40"
              />
              <span className="w-10 shrink-0 text-right tabular-nums text-ink-700">{comicPageGap}px</span>
              <span className="w-full text-[10.5px] text-ink-300 sm:w-auto">{t('settings.reading.gap-only-ttb')}</span>
            </div>
          </SettingCard>

          <SettingCard>
            <PageTurnAnimationControl horizontal={comicDirection !== 'ttb'} />
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.auto-read.comic')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.auto-read.comic-desc')}</p>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                data-testid="settings-comic-auto-interval"
                data-interval-ms={autoReadComicIntervalMs}
                aria-label={t('settings.auto-read.comic-aria')}
                min={0.1}
                max={60}
                step={0.1}
                value={Number((autoReadComicIntervalMs / 1000).toFixed(1))}
                onChange={(event) =>
                  setAutoReadComicInterval(Number(event.target.value) * 1000)
                }
                className="h-1 flex-1 accent-ink-900"
              />
              <span className="w-12 text-right text-[12px] tabular-nums text-ink-700">
                {(autoReadComicIntervalMs / 1000).toFixed(1)}s
              </span>
            </div>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'read.novel'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.section.novel')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.novel.mode-title')}</p>
            <div
              role="radiogroup"
              aria-label={t('settings.novel.mode')}
              data-testid="settings-novel-flow"
              data-flow={novelFlow}
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'scroll', label: t('reader.comic.direction-ttb'), hint: t('settings.novel.scroll-hint') },
                  { key: 'paged', label: t('novel.mode.paged'), hint: t('settings.novel.paged-hint') }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={novelFlow === option.key}
                  data-testid={`settings-novel-flow-${option.key}`}
                  onClick={() => {
                    setNovelFlow(option.key)
                    saveNovelFlow(option.key)
                  }}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    novelFlow === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div
              role="radiogroup"
              aria-label={t('settings.novel.direction')}
              data-testid="settings-novel-direction"
              className="mt-2 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'ltr', label: t('reader.comic.direction-ltr') },
                  { key: 'rtl', label: t('reader.comic.direction-rtl') }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={novelDirection === option.key}
                  data-testid={`settings-novel-direction-${option.key}`}
                  onClick={() => updateSettings({ novelDirection: option.key })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    novelDirection === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.novel.typography')}</p>
            <div className="mt-3 flex items-center gap-3">
              <span className="text-[11.5px] text-ink-500">{t('novel.font-size')}</span>
              <input
                type="range"
                data-testid="settings-novel-font-size"
                data-font-size={novelFontSize}
                aria-label={t('settings.novel.font-size')}
                min={12}
                max={40}
                step={1}
                value={novelFontSize}
                onChange={(event) =>
                  updateSettings({ novelFontSize: Number(event.target.value) })
                }
                className="h-1 flex-1 accent-ink-900"
              />
              <span className="w-10 text-right text-[12px] tabular-nums text-ink-700">
                {novelFontSize}px
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label={t('settings.novel.theme')}
              data-testid="settings-novel-theme"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'light', label: t('theme.light') },
                  { key: 'sepia', label: t('theme.sepia') },
                  { key: 'dark', label: t('theme.dark') }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={novelTheme === option.key}
                  data-testid={`settings-novel-theme-${option.key}`}
                  onClick={() => updateSettings({ novelTheme: option.key })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    novelTheme === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingCard>

          <SettingCard>
            <PageTurnAnimationControl
              horizontal={novelFlow === 'paged'}
              mode={novelPageTurn}
              scope="novel-page-turn-animation"
              onChange={(next) => {
                setNovelPageTurn(next)
                saveNovelPageTurn(next)
              }}
            />
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.auto-read.novel')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.auto-read.novel-desc')}</p>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                data-testid="settings-novel-auto-interval"
                data-interval-ms={autoReadNovelIntervalMs}
                aria-label={t('settings.auto-read.novel-aria')}
                min={0.1}
                max={60}
                step={0.1}
                value={Number((autoReadNovelIntervalMs / 1000).toFixed(1))}
                onChange={(event) =>
                  setAutoReadNovelInterval(Number(event.target.value) * 1000)
                }
                className="h-1 flex-1 accent-ink-900"
              />
              <span className="w-12 text-right text-[12px] tabular-nums text-ink-700">
                {(autoReadNovelIntervalMs / 1000).toFixed(1)}s
              </span>
            </div>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'read.rules'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.rules.title')}</GroupHeading>
          <SettingCard>
            <ReaderTextRulesSection />
          </SettingCard>
        </section>

        <section className="space-y-2">
          <GroupHeading>{t('settings.folder-pattern.title')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.folder-pattern.subtitle')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.folder-pattern.desc')}</p>
            <textarea
              value={folderPatternDraft}
              onChange={(event) => {
                setFolderPatternDraft(event.target.value)
                setFolderPatternSaved(false)
              }}
              rows={3}
              spellCheck={false}
              data-testid="folder-name-pattern"
              placeholder={t('settings.folder-pattern.placeholder')}
              className="mt-3 w-full resize-y rounded-xl border border-ink-100 bg-surface/80 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-ink-700 outline-none transition-colors focus:border-accent/50"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="folder-name-pattern-sample"
                onClick={() => {
                  setFolderPatternDraft(FOLDER_NAME_SAMPLE_PATTERN)
                  setFolderPatternSaved(false)
                }}
                className="rounded-full border border-ink-100 bg-surface/70 px-3 py-1 text-[11.5px] text-ink-500 transition-colors hover:border-ink-300 hover:text-ink-700"
              >
                {t('settings.folder-pattern.apply-sample')}</button>
              <button
                type="button"
                data-testid="folder-name-pattern-save"
                onClick={() => {
                  setFolderPatternSaved(true)
                  // 先等设置真的落盘再重扫：扫描器读的是主进程 settings，
                  // 两个 IPC 并发发出去时扫描可能先到，规则对这次扫描就不生效。
                  void updateSettings({ folderNamePattern: folderPatternDraft.trim() }).then(() =>
                    rescanAll()
                  )
                }}
                className="rounded-full bg-ink-900 px-3.5 py-1 text-[11.5px] font-medium text-paper-100 transition-opacity hover:opacity-90"
              >
                {t('settings.folder-pattern.save-rescan')}</button>
              <button
                type="button"
                onClick={() => {
                  setFolderPatternDraft('')
                  updateSettings({ folderNamePattern: '' })
                  setFolderPatternSaved(true)
                }}
                className="rounded-full px-2.5 py-1 text-[11.5px] text-ink-400 transition-colors hover:bg-paper-100 hover:text-ink-700"
              >
                {t('settings.folder-pattern.disable')}</button>
              {folderPatternSaved ? (
                <span className="text-[11px] text-emerald-600">{t('settings.folder-pattern.saved')}</span>
              ) : null}
            </div>
            <div className="mt-3 rounded-xl bg-paper-100/70 px-3 py-2.5">
              <p className="truncate text-[11px] text-ink-400" title={FOLDER_NAME_SAMPLE}>
                {t('settings.folder-pattern.sample', { FOLDER_NAME_SAMPLE: FOLDER_NAME_SAMPLE })}</p>
              {folderPreview === null ? (
                <p className="mt-1 text-[11px] text-ink-400">
                  {folderPatternDraft.trim() === ''
                    ? t('settings.folder-pattern.empty')
                    : t('settings.folder-pattern.no-match')}
                </p>
              ) : (
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-600">
                  <span>{t('settings.folder-pattern.status', { status: folderPreview.status ?? '—' })}</span>
                  <span>{t('settings.folder-pattern.authors', { count: folderPreview.authors.length > 0 ? folderPreview.authors.join(' / ') : '—' })}</span>
                  <span>{t('settings.folder-pattern.title-label', { title: folderPreview.title ?? '—' })}</span>
                  <span>{t('settings.folder-pattern.series', { series: folderPreview.series ?? '—' })}</span>
                </p>
              )}
            </div>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'read.common'}>
        <section className="space-y-2">
          <GroupHeading>{t('settings.continuous.title')}</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.continuous.scope')}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              {t('settings.continuous.desc')}</p>
            <div
              role="radiogroup"
              aria-label={t('settings.continuous.scope')}
              data-testid="continuous-scope"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'group', label: t('settings.continuous.group'), hint: t('settings.continuous.group-hint') },
                  { key: 'queue', label: t('settings.continuous.queue'), hint: t('settings.continuous.queue-hint') }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={continuousScope === option.key}
                  data-testid={`continuous-scope-${option.key}`}
                  title={option.hint}
                  onClick={() => updateSettings({ continuousScope: option.key })}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    continuousScope === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingCard>
        </section>
        </Shown>

        <Shown when={current === 'read.audio'}>
          <TtsSettingsSection />
        </Shown>

        <Shown when={current === 'read.aids'}>
          <DictionarySettingsSection />
        </Shown>
      </div>
    )
  }

  /** 智能与扩展：AI / 图像 / OCR / 插件 / 导出，一片叶子只挂一个来源。 */
  function renderPlugins(current: SettingsLeafKey): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <Shown when={current === 'smart.ai'}>
          <AiDictionarySection showDictionary={false} />
        </Shown>
        <Shown when={current === 'smart.img'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.smart.img')}</GroupHeading>
            <SettingCard>
              <ImageEnhanceSettings />
            </SettingCard>
          </section>
        </Shown>
        <Shown when={current === 'smart.ocr'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.smart.ocr')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.leaf.smart.ocr')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.leaf.smart.ocr-note')}
              </p>
            </SettingCard>
          </section>
        </Shown>
        <Shown when={current === 'smart.plugins'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.dock.plugins')}</GroupHeading>
            <PluginSettingsSection />
          </section>
        </Shown>
        <Shown when={current === 'smart.export'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.smart.export')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.leaf.smart.export')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.leaf.smart.export-note')}
              </p>
              <button
                type="button"
                onClick={() => pushRoute({ name: 'notes', view: 'export' })}
                className="mt-3 flex h-9 items-center gap-1.5 rounded-card border-2 border-ink-900 bg-c2 px-3.5 text-[12.5px] font-semibold shadow-hard-sm"
              >
                {t('p1.notes.export-now')}
              </button>
            </SettingCard>
          </section>
        </Shown>
      </div>
    )
  }

  /** 书库：扫描 / 网络 / 共享 / 文件四片叶子；挂载源本体在「书库 → 管理书源」。 */
  function renderSources(current: SettingsLeafKey): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <Shown when={current === 'lib.scan'}>
        <section className="space-y-2">
          <div className="flex items-baseline justify-between px-1">
            <GroupHeading>{t('common.source')}</GroupHeading>
            <span className="text-[11px] text-ink-300">{t('plugins.count', { count: sources.length })}</span>
          </div>

          <div className="overflow-hidden rounded-xl2 border border-surface/70 bg-surface/70 shadow-card backdrop-blur-sm">
            {sources.length === 0 ? (
              <p className="px-5 py-8 text-center text-[13px] text-ink-300">
                {t('settings.sources.empty')}</p>
            ) : (
              sources.map((source, index) => {
                const count = books.filter((book) => book.sourceId === source.id).length
                const progress = scanBySource[source.id]
                const active =
                  progress !== undefined &&
                  progress.phase !== 'done' &&
                  progress.phase !== 'failed'
                const paused = pausedSources.includes(source.id)
                const total = progress?.total ?? 0
                const scanned = progress?.scanned ?? 0
                const percent = total > 0 ? Math.min(100, Math.round((scanned / total) * 100)) : 0
                return (
                  <BlurFade key={source.id} delay={index * 0.04} y={6}>
                    <div
                      className={cn(
                        'flex items-center gap-3 px-4 py-3.5',
                        index > 0 && 'border-t border-ink-100/70'
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                        <SourceGlyph kind={source.kind} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink-900">
                          <span className="truncate">{source.label}</span>
                          <span className="shrink-0 rounded-full bg-paper-100 px-1.5 py-[1px] text-[10px] font-normal text-ink-500">
                            {MOUNT_LABEL[source.kind]}
                          </span>
                        </p>
                        <p
                          className="mt-0.5 truncate text-[11.5px] text-ink-300"
                          title={source.uri}
                        >
                          {truncateMiddle(source.uri, 58)}
                        </p>
                        {active ? (
                          <div
                            data-testid={`source-progress-${source.id}`}
                            data-paused={paused}
                            className="mt-1.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                              <span className={paused ? 'font-medium text-amber-600' : 'text-accent'}>
                                {paused
                                  ? t('settings.sources.paused')
                                  : total > 0
                                    ? t('settings.sources.scanning', { count: scanned })
                                    : t('scan.phase.reading')}
                              </span>
                              <span className="shrink-0 text-ink-300">
                                {total > 0 ? `${scanned} / ${total}` : t('settings.sources.recognized', { count: count })}
                              </span>
                            </div>
                            <div className="h-1 overflow-hidden rounded-full bg-ink-100">
                              <div
                                className={cn(
                                  'h-full rounded-full transition-[width] duration-300',
                                  paused ? 'bg-amber-400' : 'bg-accent'
                                )}
                                style={{ width: `${Math.max(percent, paused ? 0 : 3)}%` }}
                              />
                            </div>
                            {progress?.currentPath ? (
                              <p
                                className="truncate text-[10px] text-ink-300"
                                title={progress.currentPath}
                              >
                                {truncateMiddle(progress.currentPath, 52)}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <p className="mt-0.5 text-[10.5px] text-ink-300">
                            {t('settings.sources.stat', {
                              count,
                              lastScanAt: formatRelative(source.lastScanAt),
                              createdAt: source.createdAt
                                ? t('settings.sources.mounted-suffix', { createdAt: formatDate(source.createdAt) })
                                : ''
                            })}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {active ? (
                          <button
                            type="button"
                            data-testid={`source-pause-${source.id}`}
                            onClick={() =>
                              void (paused ? resumeScan(source.id) : pauseScan(source.id))
                            }
                            className={cn(
                              'flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] transition-colors',
                              paused
                                ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                : 'text-ink-500 hover:bg-paper-100 hover:text-ink-900'
                            )}
                          >
                            {paused ? t('common.continue') : t('common.pause')}
                          </button>
                        ) : null}
                        {source.kind !== 'local' ? (
                          <button
                            type="button"
                            data-testid={`source-test-${source.id}`}
                            onClick={() => void handleTestSource(source)}
                            disabled={testingSourceId !== null}
                            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:cursor-wait disabled:opacity-50"
                          >
                            <NetworkIcon
                              size={12}
                              className={cn(testingSourceId === source.id && 'animate-pulse')}
                            />
                            {testingSourceId === source.id ? t('settings.sources.testing') : t('settings.sources.test')}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void scanSource(source.id)}
                          disabled={active}
                          className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-40"
                        >
                          <RefreshIcon size={12} className={cn(active && 'animate-spin')} />
                          {active ? t('shelf.scan.scanning') : t('settings.sources.scan')}
                        </button>
                        {source.kind !== 'local' ? (
                          <button
                            type="button"
                            data-testid={`source-edit-${source.id}`}
                            onClick={() => setEditing(source)}
                            title={t('settings.sources.edit-hint')}
                            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                          >
                            <PencilIcon size={12} />
                            {t('common.edit')}</button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setPending(source)}
                          className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep"
                        >
                          <TrashIcon size={12} />
                          {t('common.remove')}</button>
                      </div>
                    </div>
                  </BlurFade>
                )
              })
            )}
          </div>
          <p className="px-1 text-[11px] leading-relaxed text-ink-300">
            {t('settings.sources.desc')}</p>
        </section>
        </Shown>

        <Shown when={current === 'lib.net'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.lib.net')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.leaf.lib.net')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.leaf.lib.net-note')}
              </p>
              <button
                type="button"
                onClick={() => {
                  setLibraryScope({ kind: 'network' })
                  setView('shelf')
                }}
                className="mt-3 flex h-9 items-center gap-1.5 rounded-card border-2 border-ink-900 bg-c2 px-3.5 text-[12.5px] font-semibold shadow-hard-sm"
              >
                {t('p1.sources.net-open')}
              </button>
            </SettingCard>
          </section>
        </Shown>

        <Shown when={current === 'lib.share'}>
          <InteropSettingsSection />
        </Shown>

        <Shown when={current === 'lib.files'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.leaf.lib.files')}</GroupHeading>
            <SettingCard>
              <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
                {t('settings.leaf.lib.files')}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
                {t('settings.leaf.lib.files-note')}
              </p>
            </SettingCard>
          </section>
        </Shown>
      </div>
    )
  }
  /** 数据与安全：一片叶子只挂一个后端分区，避免进缓存页也去拉备份 / 同步。 */
  function renderData(current: SettingsLeafKey): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <Shown when={current === 'data.loc'}>
          <DataSection part="location" />
        </Shown>
        <Shown when={current === 'data.cache'}>
          <CacheSection />
        </Shown>
        <Shown when={current === 'data.backup'}>
          <BackupSection />
        </Shown>
        <Shown when={current === 'data.sync'}>
          <SyncSection />
        </Shown>
        <Shown when={current === 'data.lock'}>
          <AppLockSection />
        </Shown>
        <Shown when={current === 'data.logs'}>
          <LogSection />
        </Shown>
        <Shown when={current === 'data.about'}>
          <section className="space-y-2">
            <GroupHeading>{t('settings.about.title')}</GroupHeading>
            <SettingCard>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold tracking-tight text-ink-900">{t('app.title')}</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-300">{t('settings.about.version', { APP_VERSION: APP_VERSION })}</p>
                </div>
                <span className="shrink-0 rounded-card border-2 border-ink-900 bg-c4 px-2.5 py-1 text-[10.5px] font-semibold">
                  Electron
                </span>
              </div>
              <div className="mt-4 h-px bg-ink-100/80" />
              <ul className="mt-3 space-y-2 text-[12px] leading-relaxed text-ink-500">
                <li className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                  {t('settings.about.s0')}</li>
                <li className="flex items-center gap-2 text-ink-300">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
                  {t('settings.about.s1')}</li>
                <li className="flex items-center gap-2 text-ink-300">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
                  {t('settings.about.s2')}</li>
              </ul>
            </SettingCard>
          </section>
          <p className="text-center text-[10.5px] leading-relaxed text-ink-300">
            {t('settings.about.security')}</p>
        </Shown>
      </div>
    )
  }

  /** 只渲染当前叶子：切组先落默认叶子，旧的一级 key 只作为组存在。 */
  function renderPane(): JSX.Element {
    if (active === 'appearance') return renderAppearance(leaf)
    if (active === 'plugins') return renderPlugins(leaf)
    if (active === 'sources') return renderSources(leaf)
    if (active === 'data') return renderData(leaf)
    return renderReading(leaf)
  }

  return (
    <div
      className={cn(
        'h-full bg-paper-50',
        // 窄屏整页纵向滚动；桌面端锁高度，让右侧内容区独立滚动
        narrow ? 'overflow-y-auto overflow-x-hidden' : 'overflow-hidden'
      )}
    >
      <div
        className={cn(
          'mx-auto flex w-full max-w-[960px] flex-col',
          narrow ? 'px-5 pb-16 pt-6' : 'h-full px-8 pt-6'
        )}
      >
        <div className="flex shrink-0 flex-col gap-1">
          <nav
            aria-label={t('settings.breadcrumb.aria-label')}
            className="flex items-center gap-1.5 text-[11.5px] text-ink-400"
          >
            <span>{t('common.settings')}</span>
            <span aria-hidden="true">›</span>
            <span>{t(SETTINGS_LEAF_GROUPS.find((item) => item.key === active)?.labelKey ?? 'common.settings')}</span>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-ink-900">
              {t(
                SETTINGS_LEAF_GROUPS.find((item) => item.key === active)?.leaves.find((item) => item.key === leaf)
                  ?.labelKey ?? 'common.settings'
              )}
            </span>
          </nav>
          <h1 className="text-[28px] font-extrabold tracking-tight text-ink-900">{t('common.settings')}</h1>
        </div>

        <div className={cn(narrow ? 'mt-5 flex min-w-0 flex-col' : 'mt-6 flex min-h-0 flex-1 gap-4')}>
          <SettingsDock active={active} onChange={changeGroup} narrow={narrow} />
          <SettingsLeafNav group={active} active={leaf} onChange={setLeaf} narrow={narrow} />

          <div
            data-testid="settings-pane"
            data-pane-key={active}
            data-leaf-key={leaf}
            className={cn(
              // min-w-0：flex 子项默认 min-width:auto，长路径 / 长目录名会把内容区撑出横向滚动条
              narrow
                ? 'mt-4 min-w-0'
                : 'min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pb-12 pr-1'
            )}
          >
            {renderPane()}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {pending ? (
          <motion.div
            key="confirm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 backdrop-blur-[2px]"
            onClick={() => setPending(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[360px] rounded-xl3 border border-surface/70 bg-surface/95 p-5 shadow-lift backdrop-blur-xl"
            >
              <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">{t('settings.sources.remove-title')}</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                {t('settings.sources.remove-desc', { label: pending.label })}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  {t('common.cancel')}</button>
                <ShimmerButton
                  tone="dark"
                  size="sm"
                  onClick={() => void confirmRemove()}
                  disabled={removing}
                >
                  {removing ? t('settings.sources.removing') : t('settings.sources.confirm-remove')}
                </ShimmerButton>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {editing !== null ? (
        <RemoteMountDialog source={editing} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  )
}
