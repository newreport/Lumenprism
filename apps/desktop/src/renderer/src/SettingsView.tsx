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
import { LogSection } from '@/components/LogSection'
import { PluginSettingsSection } from '@/components/PluginSettingsSection'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { PageTurnAnimationControl } from '@/components/PageTurnAnimationControl'
import { SettingsDock, type SettingsDockKey } from '@/components/SettingsDock'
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

const EASE = [0.22, 1, 0.36, 1] as const
const APP_VERSION = '0.1.0'

/** 明暗四选一；顺序即展示顺序，「跟随系统」放最后（它是兜底选项，不是首选）。 */
const APP_THEME_OPTIONS: ReadonlyArray<{ key: AppTheme; label: string }> = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'black', label: '纯黑' },
  { key: 'system', label: '跟随系统' }
]

/** 目录名识别的演示样本：与用户给的例子一致，用来实时预览规则效果。 */
const FOLDER_NAME_SAMPLE = '[连载][作者甲][作者乙]样例书名 副标题'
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
    <div className="rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
      {children}
    </div>
  )
}

function SourceGlyph({ kind }: { kind: SourceRecord['kind'] }): JSX.Element {
  if (kind === 'smb') return <NetworkIcon size={16} />
  if (kind === 'webdav') return <CloudIcon size={16} />
  if (kind === 'ftp') return <ServerIcon size={16} />
  return <FolderIcon size={16} />
}

const MOUNT_LABEL: Record<SourceRecord['kind'], string> = {
  local: '本地目录',
  smb: 'SMB 共享',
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
        `「${source.label}」连接正常 · 根目录 ${result.entries} 项 · ${result.elapsedMs}ms`,
        'success'
      )
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setTestingSourceId(null)
    }
  }

  /** 外观：明暗与主题色 + 封面尺寸 + 书架卡片大小说明（滑杆在书架工具栏上）。 */
  function renderAppearance(): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <section className="space-y-2">
          <GroupHeading>外观主题</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">明暗</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              纯黑模式下界面底色是真正的黑色，OLED 屏幕不发光，夜里更护眼。
              「跟随系统」会随操作系统的浅色 / 深色实时切换。
            </p>
            <div
              role="radiogroup"
              aria-label="应用外观"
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

            <p className="mt-6 text-[13.5px] font-semibold tracking-tight text-ink-900">主题色</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              选中的颜色用在链接、选中态、按钮与收藏角标之外的强调处；整站统一，不逐处覆盖。
            </p>
            <div
              role="radiogroup"
              aria-label="主题色"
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
                    aria-label={`${accent.label}主题色`}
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

            <p className="mt-6 text-[13.5px] font-semibold tracking-tight text-ink-900">漫画显示</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              只作用于阅读器里的整页图（漫画 / PDF），书架封面不受影响。
              暖色把画面往纸黄偏一点，夜里看降低蓝光；亮度往下压，纯黑夜里整页白底不再刺眼。
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>暖色</span>
                  <span className="tabular-nums text-ink-700">
                    {comicWarmth === 0 ? '关' : `${comicWarmth}%`}
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="comic-warmth"
                  min={COMIC_WARMTH_MIN}
                  max={COMIC_WARMTH_MAX}
                  step={5}
                  value={comicWarmth}
                  aria-label="漫画暖色强度"
                  onChange={(event) => void updateSettings({ comicWarmth: Number(event.target.value) })}
                  className="lp-range mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>亮度</span>
                  <span className="tabular-nums text-ink-700">{comicBrightness}%</span>
                </div>
                <input
                  type="range"
                  data-testid="comic-brightness"
                  min={COMIC_BRIGHTNESS_MIN}
                  max={COMIC_BRIGHTNESS_MAX}
                  step={5}
                  value={comicBrightness}
                  aria-label="漫画亮度"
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
                  {pageFilter === 'none' ? '当前不滤镜，按原图显示' : `当前滤镜：${pageFilter}`}
                </span>
              </div>
            </div>
          </SettingCard>
        </section>

        <section className="space-y-2">
          <GroupHeading>封面尺寸</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">封面尺寸</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              统一大小：所有封面按同一个比例裁切，整架书看起来齐整。
              按第一页大小：封面框按第一页的真实比例撑开，封面完整显示、不裁切，不同比例的书高度不同。
            </p>
            <div
              role="radiogroup"
              aria-label="封面尺寸"
              data-testid="cover-size-mode"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  {
                    key: 'uniform',
                    label: '统一大小',
                    hint: '默认。所有封面按 2:3 裁切填满，整架书视觉齐整'
                  },
                  {
                    key: 'firstPage',
                    label: '按第一页大小',
                    hint: '封面完整显示第一页、不裁切；卡片高度按第一页比例变化'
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
                ? '统一大小：默认。所有封面按同一比例裁切，占位一致。'
                : '按第一页大小：封面框按第一页比例撑开，完整显示、不裁切。'}
            </p>
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">封面清晰度</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              书架同时显示几百张封面时，真正占内存的是解码后的位图。
              这里限制显示宽度和单张体积，主进程会按参数压一档并缓存，第二次直接读文件；
              切网格/列表不会再让整批大图重新解码。
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>显示宽度上限</span>
                  <span className="tabular-nums text-ink-700">{coverDisplay.maxWidth}px</span>
                </div>
                <input
                  type="range"
                  data-testid="cover-display-width"
                  min={COVER_WIDTH_MIN}
                  max={COVER_WIDTH_MAX}
                  step={20}
                  value={coverDisplay.maxWidth}
                  aria-label="封面显示宽度上限"
                  onChange={(event) =>
                    setCoverDisplay(saveCoverDisplayPrefs({ maxWidth: Number(event.target.value) }))
                  }
                  className="lp-range mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                  <span>单张体积上限</span>
                  <span className="tabular-nums text-ink-700">{coverDisplay.maxKb}KB</span>
                </div>
                <input
                  type="range"
                  data-testid="cover-display-kb"
                  min={COVER_KB_MIN}
                  max={COVER_KB_MAX}
                  step={10}
                  value={coverDisplay.maxKb}
                  aria-label="封面单张体积上限"
                  onChange={(event) =>
                    setCoverDisplay(saveCoverDisplayPrefs({ maxKb: Number(event.target.value) }))
                  }
                  className="lp-range mt-1.5 w-full"
                />
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
              调小更快、更省内存；调大更清晰。建议 280–360px / 60–100KB。
              已缓存的档位不会重复编码，改回来立即复用。
            </p>
          </SettingCard>
        </section>

        <section className="space-y-2">
          <GroupHeading>书架卡片</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">卡片大小</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              书架卡片的大小用书架顶部工具栏的滑杆调，拖一下就能看到实时效果，所以没有在这里再放一份。
              这里的「封面尺寸」决定封面怎么裁切，卡片大小只决定它占多大格子。
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
              回到书架后点顶部的「视图」就能找到大小滑杆；设置会记住，下次打开还是这个样子。
            </p>
          </SettingCard>
        </section>
      </div>
    )
  }

  /** 阅读：漫画阅读 + 小说阅读两组，全部与阅读器顶栏读写同一份值。 */
  function renderReading(): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <section className="space-y-2">
          <GroupHeading>漫画阅读</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              阅读方向与单双页
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              「从左向右」「从右向左」是整页横向翻动；「从右向左」是日式漫画的翻法，第一页落在屏幕最右侧。
              阅读器顶栏也能随时切换，切换不会丢当前页。
            </p>
            <div
              role="radiogroup"
              aria-label="漫画阅读方向"
              data-testid="comic-direction"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'ttb', label: '上下滚动', hint: '纵向无缝滚动，滚过末页继续下拉进入下一本' },
                  { key: 'ltr', label: '从左向右', hint: '整页横向翻动：← 上一页、→ 下一页' },
                  { key: 'rtl', label: '从右向左', hint: '日式翻法：→ 上一页、← 下一页，第一页在最右侧' }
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
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    comicDirection === option.key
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
              aria-label="漫画单页或双页"
              data-testid="settings-comic-spread"
              data-spread={comicSpread}
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'single', label: '单页', hint: '一屏一页' },
                  { key: 'double', label: '双页', hint: '一屏两页，按 1-2、3-4 成对' }
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={comicSpread === option.key}
                  data-testid={`settings-comic-spread-${option.key}`}
                  onClick={() => {
                    setComicSpread(option.key)
                    saveComicSpread(option.key)
                  }}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                    comicSpread === option.key
                      ? 'border-ink-900 bg-ink-900 text-paper-100'
                      : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700'
                  )}
                >
                  {option.label}
                </button>
              ))}
              <label className="ml-1 flex items-center gap-2 text-[11.5px] text-ink-500">
                中缝
                <input
                  type="range"
                  data-testid="settings-comic-spread-gap"
                  aria-label="双页中缝间距"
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
                  className="h-1 w-24 accent-ink-900 disabled:opacity-40"
                />
                <span className="w-10 tabular-nums text-ink-700">{comicSpreadGap}px</span>
              </label>
            </div>

            <div className="mt-3 flex items-center gap-2 text-[11.5px] text-ink-500">
              <span>上下页间距</span>
              <input
                type="range"
                data-testid="settings-comic-page-gap"
                aria-label="上下滚动页间距"
                min={-40}
                max={40}
                step={1}
                value={comicPageGap}
                disabled={comicDirection !== 'ttb'}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  setComicPageGap(next)
                  saveComicPageGap(next)
                }}
                className="h-1 w-24 accent-ink-900 disabled:opacity-40"
              />
              <span className="w-10 tabular-nums text-ink-700">{comicPageGap}px</span>
              <span className="text-[10.5px] text-ink-300">仅上下滚动模式生效</span>
            </div>
          </SettingCard>

          <SettingCard>
            <PageTurnAnimationControl horizontal={comicDirection !== 'ttb'} />
          </SettingCard>

          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              自动翻页间隔
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              与漫画阅读器顶栏的自动阅读控件共用同一个值；改这里，阅读器里也会变。
            </p>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                data-testid="settings-comic-auto-interval"
                data-interval-ms={autoReadComicIntervalMs}
                aria-label="漫画自动翻页间隔"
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

        <section className="space-y-2">
          <GroupHeading>小说阅读</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              阅读方式与方向
            </p>
            <div
              role="radiogroup"
              aria-label="小说阅读方式"
              data-testid="settings-novel-flow"
              data-flow={novelFlow}
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'scroll', label: '上下滚动', hint: '连续纵向滚动，到章末自动接下一章' },
                  { key: 'paged', label: '左右翻页', hint: '按列横向翻页' }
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
              aria-label="小说排版方向"
              data-testid="settings-novel-direction"
              className="mt-2 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'ltr', label: '从左向右' },
                  { key: 'rtl', label: '从右向左' }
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
              字号、主题与排版
            </p>
            <div className="mt-3 flex items-center gap-3">
              <span className="text-[11.5px] text-ink-500">字号</span>
              <input
                type="range"
                data-testid="settings-novel-font-size"
                data-font-size={novelFontSize}
                aria-label="小说字号"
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
              aria-label="小说主题"
              data-testid="settings-novel-theme"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'light', label: '浅色' },
                  { key: 'sepia', label: '米黄' },
                  { key: 'dark', label: '深色' }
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
              自动滚动间隔
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              与小说顶栏「自动阅读」共用同一个值；手动滚动会暂停，再点开关从当前位置继续。
            </p>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                data-testid="settings-novel-auto-interval"
                data-interval-ms={autoReadNovelIntervalMs}
                aria-label="小说自动滚动间隔"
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

        <section className="space-y-2">
          <GroupHeading>目录名识别</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              从原始目录名解析状态 / 作者 / 书名
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              用一条正则解析书的目录名（TXT 也会看文件名）。命名捕获组：
              status（状态）、author1…author3 或 authors（作者）、title（书名）、
              series（合集名，不填则用书名）、seriesIndex（卷号）。
              保存后重新扫描才会应用到已有书库。
            </p>
            <textarea
              value={folderPatternDraft}
              onChange={(event) => {
                setFolderPatternDraft(event.target.value)
                setFolderPatternSaved(false)
              }}
              rows={3}
              spellCheck={false}
              data-testid="folder-name-pattern"
              placeholder="留空 = 不识别。点下方「填入示例规则」可直接套用。"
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
                填入示例规则
              </button>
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
                保存并重新扫描
              </button>
              <button
                type="button"
                onClick={() => {
                  setFolderPatternDraft('')
                  updateSettings({ folderNamePattern: '' })
                  setFolderPatternSaved(true)
                }}
                className="rounded-full px-2.5 py-1 text-[11.5px] text-ink-400 transition-colors hover:bg-paper-100 hover:text-ink-700"
              >
                关闭识别
              </button>
              {folderPatternSaved ? (
                <span className="text-[11px] text-emerald-600">已保存</span>
              ) : null}
            </div>
            <div className="mt-3 rounded-xl bg-paper-100/70 px-3 py-2.5">
              <p className="truncate text-[11px] text-ink-400" title={FOLDER_NAME_SAMPLE}>
                示例：{FOLDER_NAME_SAMPLE}
              </p>
              {folderPreview === null ? (
                <p className="mt-1 text-[11px] text-ink-400">
                  {folderPatternDraft.trim() === ''
                    ? '未填写规则：目录名会原样作为书名 / 合集名。'
                    : '这条规则没有识别出示例，检查命名捕获组是否写对。'}
                </p>
              ) : (
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-600">
                  <span>状态：{folderPreview.status ?? '—'}</span>
                  <span>作者：{folderPreview.authors.length > 0 ? folderPreview.authors.join(' / ') : '—'}</span>
                  <span>书名：{folderPreview.title ?? '—'}</span>
                  <span>合集名：{folderPreview.series ?? '—'}</span>
                </p>
              )}
            </div>
          </SettingCard>
        </section>

        <section className="space-y-2">
          <GroupHeading>连续阅读</GroupHeading>
          <SettingCard>
            <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
              跨本连续阅读范围
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              读完一本后，在最后一页继续下拉就会进入下一本。下面的顺序跟着书架当前的排序走。
            </p>
            <div
              role="radiogroup"
              aria-label="跨本连续阅读范围"
              data-testid="continuous-scope"
              className="mt-3 flex flex-wrap gap-2"
            >
              {(
                [
                  { key: 'group', label: '仅同分组', hint: '读完跳到同目录/同标签的下一本；到本组末尾会提示「本目录已读完」' },
                  { key: 'queue', label: '整个队列', hint: '读完直接跳到当前排序结果里的下一本，可以跨目录' }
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
      </div>
    )
  }

  /** 插件：正式实现由插件框架提供，这里只挂载。 */
  function renderPlugins(): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <section className="space-y-2">
          <GroupHeading>插件</GroupHeading>
          <PluginSettingsSection />
        </section>
      </div>
    )
  }

  /** 挂载源：源列表 + 扫描 / 移除 + 移除确认弹窗。 */
  function renderSources(): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <section className="space-y-2">
          <div className="flex items-baseline justify-between px-1">
            <GroupHeading>挂载源</GroupHeading>
            <span className="text-[11px] text-ink-300">{sources.length} 个</span>
          </div>

          <div className="overflow-hidden rounded-xl2 border border-surface/70 bg-surface/70 shadow-card backdrop-blur-sm">
            {sources.length === 0 ? (
              <p className="px-5 py-8 text-center text-[13px] text-ink-300">
                还没有挂载源，回到书架点「挂载本地目录」。
              </p>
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
                                  ? '已暂停，已识别的书可以直接看'
                                  : total > 0
                                    ? `正在扫描 · 第 ${scanned} 本`
                                    : '正在读取目录'}
                              </span>
                              <span className="shrink-0 text-ink-300">
                                {total > 0 ? `${scanned} / ${total}` : `已识别 ${count}`}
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
                            {count} 本 · 上次扫描 {formatRelative(source.lastScanAt)}
                            {source.createdAt ? ` · 挂载于 ${formatDate(source.createdAt)}` : ''}
                          </p>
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
                            {paused ? '继续' : '暂停'}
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
                            {testingSourceId === source.id ? '测试中' : '测试连接'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void scanSource(source.id)}
                          disabled={active}
                          className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:opacity-40"
                        >
                          <RefreshIcon size={12} className={cn(active && 'animate-spin')} />
                          {active ? '扫描中' : '扫描'}
                        </button>
                        {source.kind !== 'local' ? (
                          <button
                            type="button"
                            data-testid={`source-edit-${source.id}`}
                            onClick={() => setEditing(source)}
                            title="修改地址 / 路径"
                            className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                          >
                            <PencilIcon size={12} />
                            编辑
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setPending(source)}
                          className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep"
                        >
                          <TrashIcon size={12} />
                          移除
                        </button>
                      </div>
                    </div>
                  </BlurFade>
                )
              })
            )}
          </div>
          <p className="px-1 text-[11px] leading-relaxed text-ink-300">
            移除源只会断开挂载与索引，不会删除磁盘上的任何文件。扫描在后台进行，可随时暂停；
            暂停后已识别的书能直接阅读，远程封面会边扫边缓存到本地。
          </p>
        </section>
      </div>
    )
  }

  /** 数据与缓存：数据位置迁移、封面缓存清理、版本信息。 */
  function renderData(): JSX.Element {
    return (
      <div className="flex flex-col gap-7">
        <DataSection />

        <CacheSection />

        <LogSection />

        <section className="space-y-2">
          <GroupHeading>关于</GroupHeading>
          <SettingCard>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold tracking-tight text-ink-900">棱光 · 阅读</p>
                <p className="mt-0.5 text-[11.5px] text-ink-300">版本 {APP_VERSION} · 桌面端 S0</p>
              </div>
              <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-[10.5px] font-medium text-accent-deep">
                Electron
              </span>
            </div>
            <div className="mt-4 h-px bg-ink-100/80" />
            <ul className="mt-3 space-y-2 text-[12px] leading-relaxed text-ink-500">
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                S0 桌面端：本地目录挂载、漫画 / PDF / EPUB / TXT 阅读、封面缓存、数据位置迁移
              </li>
              <li className="flex items-center gap-2 text-ink-300">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
                S1 Android：规划中，复用同一套 @reader/core 契约
              </li>
              <li className="flex items-center gap-2 text-ink-300">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
                S2 iOS：规划中
              </li>
            </ul>
          </SettingCard>
        </section>

        <p className="text-center text-[10.5px] leading-relaxed text-ink-300">
          渲染进程不接触文件系统，所有读写经由主进程代理。
        </p>
      </div>
    )
  }

  /** 只渲染当前栏目：切换即换内容，形式状态都在 store 里，卸载无副作用。 */
  function renderPane(): JSX.Element {
    if (active === 'appearance') return renderAppearance()
    if (active === 'plugins') return renderPlugins()
    if (active === 'sources') return renderSources()
    if (active === 'data') return renderData()
    return renderReading()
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
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setView('shelf')}
              className="flex h-8 items-center gap-1 rounded-full border border-ink-100 bg-surface/70 pl-2 pr-3 text-[12.5px] font-medium text-ink-500 transition-colors hover:text-ink-900"
            >
              <ChevronLeftIcon size={14} />
              书架
            </button>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">设置</h1>
          </div>
          <button
            type="button"
            onClick={() => void rescanAll()}
            disabled={scanning || sources.length === 0}
            className="flex h-8 items-center gap-1.5 rounded-full border border-ink-100 bg-surface/70 px-3 text-[12.5px] text-ink-500 transition-colors hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshIcon size={13} className={cn(scanning && 'animate-spin')} />
            全部重新扫描
          </button>
        </div>

        <div className={cn(narrow ? 'mt-5 flex min-w-0 flex-col' : 'mt-6 flex min-h-0 flex-1 gap-6')}>
          <SettingsDock active={active} onChange={setActive} narrow={narrow} />

          <div
            data-testid="settings-pane"
            data-pane-key={active}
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
              <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">移除这个源？</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                「{pending.label}」的书目索引会从书架移除，磁盘文件保持原样。
                之后可以重新挂载同一目录。
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  取消
                </button>
                <ShimmerButton
                  tone="dark"
                  size="sm"
                  onClick={() => void confirmRemove()}
                  disabled={removing}
                >
                  {removing ? '移除中…' : '确认移除'}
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
