import { useEffect, useState } from 'react'
import {
  ACCENTS,
  COMIC_BRIGHTNESS_MAX,
  COMIC_BRIGHTNESS_MIN,
  COMIC_WARMTH_MAX,
  COMIC_WARMTH_MIN,
  accentOf,
  themeModeOf,
  type AppTheme,
  type ExplodedGroupBy,
  type ShelfSceneQuality
} from '@reader/core'
import {
  COVER_KB_MAX,
  COVER_KB_MIN,
  COVER_WIDTH_MAX,
  COVER_WIDTH_MIN,
  saveCoverDisplayPrefs
} from '@/lib/coverDisplay'
import { t } from '@/lib/i18n'
import { Button, SegmentedControl, Slider, Toggle } from '@/ui'
import { Select } from '@/ui/Select'
import { FontLibrarySection } from '@/components/FontLibrarySection'
import { LanguageSection } from '@/components/LanguageSection'
import { useAppStore } from '@/store/appStore'
import { encodeThemeRef, type PluginThemeEntry } from '../../../../shared/pluginApi/theme'
import { useSettings } from './model'
import { SettingsCard, SettingsCardTitle, SettingsDivider } from './kit'

const THEME_OPTIONS: Array<{ value: AppTheme; label: string }> = [
  { value: 'light', get label() { return t('theme.light') } },
  { value: 'dark', get label() { return t('theme.dark') } },
  { value: 'black', get label() { return t('theme.black') } },
  { value: 'system', get label() { return t('theme.system') } }
]

/**
 * 插件主题选择器。
 *
 * 主题插件只声明「覆盖哪些 CSS 令牌」（契约见 shared/pluginApi/theme.ts），
 * 这里只做一件事：把启用中的主题列出来，选中后把 `pluginId::themeId` 写进设置。
 * 列表为空时给一句说明而不是一个空下拉 —— 空下拉看起来像功能坏了。
 */
function ThemePluginPicker(): JSX.Element {
  const { themePlugin, updateSettings } = useSettings()
  const [themes, setThemes] = useState<PluginThemeEntry[]>([])
  const locale = useAppStore((state) => state.locale)

  useEffect(() => {
    let alive = true
    void window.reader.plugins
      .themes()
      .then((list) => {
        if (alive) setThemes(list)
      })
      .catch(() => {
        if (alive) setThemes([])
      })
    return () => {
      alive = false
    }
  }, [])

  if (themes.length === 0) {
    return (
      <p className="mt-3 text-callout text-ink-500" data-testid="theme-plugin-empty">
        {t('settings.appearance.theme-plugin-empty')}
      </p>
    )
  }

  const options = [
    { value: '', label: t('settings.appearance.theme-plugin-builtin') },
    ...themes.map((theme) => ({
      value: encodeThemeRef(theme.pluginId, theme.id),
      label: `${theme.name[locale] ?? theme.name['zh-Hans']} · ${
        theme.pluginName[locale] ?? theme.pluginName['zh-Hans']
      }`
    }))
  ]

  return (
    <Select
      label={t('settings.appearance.theme-plugin')}
      value={themePlugin}
      options={options}
      onChange={(value) => void updateSettings({ themePlugin: value })}
      className="mt-3 max-w-[22rem]"
      data-testid="theme-plugin-select"
    />
  )
}

export function LookThemeLeaf(): JSX.Element {
  const {
    appTheme,
    accentColor,
    comicWarmth,
    comicBrightness,
    resolvedTheme,
    pageFilter,
    updateSettings
  } = useSettings()

  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.appearance.mode')}
          description={t('settings.appearance.mode-desc')}
        />
        <SegmentedControl
          value={appTheme}
          options={THEME_OPTIONS}
          onChange={(value) => void updateSettings({ appTheme: value })}
          label={t('settings.appearance.theme')}
          testId="app-theme"
          itemData={(value) => ({ 'data-theme-choice': value })}
          className="mt-4"
        />

        <SettingsDivider />

        <SettingsCardTitle
          title={t('settings.appearance.accent')}
          description={t('settings.appearance.accent-desc')}
        />
        <div
          role="radiogroup"
          aria-label={t('settings.appearance.accent')}
          data-testid="accent-swatches"
          className="mt-4 flex flex-wrap gap-2.5"
        >
          {ACCENTS.map((accent) => {
            const active = accentColor === accent.id
            return (
              <Button
                key={accent.id}
                variant={active ? 'primary' : 'secondary'}
                size="sm"
                role="radio"
                aria-checked={active}
                aria-label={t('settings.appearance.accent-aria', { label: accent.label })}
                title={`${accent.label}（${accent.en}）`}
                data-accent={accent.id}
                onClick={() => void updateSettings({ accentColor: accent.id })}
                className="h-9 w-9 rounded-pill px-0"
                style={{ backgroundColor: accentOf(accent.id)[themeModeOf(resolvedTheme)] }}
              >
                <span className="sr-only">{accent.label}</span>
              </Button>
            )
          })}
        </div>

        <SettingsDivider />

        <SettingsCardTitle
          title={t('settings.appearance.theme-plugin')}
          description={t('settings.appearance.theme-plugin-desc')}
        />
        <ThemePluginPicker />

        <SettingsDivider />

        <SettingsCardTitle title={t('settings.comic.title')} description={t('settings.comic.desc')} />
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Slider
            label={t('settings.comic.warmth')}
            testId="comic-warmth"
            min={COMIC_WARMTH_MIN}
            max={COMIC_WARMTH_MAX}
            step={5}
            value={comicWarmth}
            format={(value) => (value === 0 ? t('common.off') : `${String(value)}%`)}
            onChange={(value) => void updateSettings({ comicWarmth: value })}
          />
          <Slider
            label={t('settings.comic.brightness')}
            testId="comic-brightness"
            min={COMIC_BRIGHTNESS_MIN}
            max={COMIC_BRIGHTNESS_MAX}
            step={5}
            value={comicBrightness}
            format={(value) => `${String(value)}%`}
            onChange={(value) => void updateSettings({ comicBrightness: value })}
          />
        </div>
        <div
          className="mt-4 flex items-center gap-3"
          data-testid="comic-filter-preview"
          data-filter={pageFilter}
        >
          <span className="h-10 w-16 shrink-0 overflow-hidden rounded-control border-2 border-ink-900 bg-paper-200">
            <span
              className="block h-full w-full"
              style={{
                filter: pageFilter === 'none' ? undefined : pageFilter,
                background:
                  'linear-gradient(135deg, #ffffff 0%, #dbe9ff 38%, #b9c6d6 62%, #ffffff 100%)'
              }}
            />
          </span>
          <span className="text-footnote leading-relaxed text-ink-400">
            {pageFilter === 'none'
              ? t('settings.comic.no-filter')
              : t('settings.comic.filter', { pageFilter })}
          </span>
        </div>
      </SettingsCard>
    </div>
  )
}

export function LookFontLeaf(): JSX.Element {
  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <LanguageSection />
      </SettingsCard>
      <SettingsCard>
        <SettingsCardTitle title={t('settings.fonts.title')} />
        <SettingsDivider />
        <FontLibrarySection />
      </SettingsCard>
    </div>
  )
}

export function LookShelfLeaf(): JSX.Element {
  const {
    coverSizeMode,
    setCoverSizeMode,
    shelfPageSize,
    setShelfPageSize,
    coverDisplay,
    setCoverDisplay,
    shelfSceneQuality,
    explodedGroupBy,
    updateSettings
  } = useSettings()

  const qualityOptions: Array<{ value: ShelfSceneQuality; label: string }> = [
    { value: 'low', label: t('settings.shelf-scene.quality.low') },
    { value: 'medium', label: t('settings.shelf-scene.quality.medium') },
    { value: 'high', label: t('settings.shelf-scene.quality.high') }
  ]
  const groupOptions: Array<{ value: ExplodedGroupBy; label: string }> = [
    { value: 'auto', label: t('settings.shelf-scene.group.auto') },
    { value: 'directory', label: t('settings.shelf-scene.group.directory') },
    { value: 'tag', label: t('settings.shelf-scene.group.tag') },
    { value: 'collection', label: t('settings.shelf-scene.group.collection') },
    { value: 'author', label: t('settings.shelf-scene.group.author') },
    { value: 'series', label: t('settings.shelf-scene.group.series') }
  ]

  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle title={t('settings.cover.title')} description={t('settings.cover.desc')} />
        <SegmentedControl
          value={coverSizeMode}
          options={[
            { value: 'uniform', label: t('settings.cover.uniform') },
            { value: 'firstPage', label: t('settings.cover.first-page') }
          ]}
          onChange={setCoverSizeMode}
          label={t('settings.cover.title')}
          testId="cover-size-mode"
          itemData={(value) => ({
            'data-testid': value === 'uniform' ? 'cover-size-uniform' : 'cover-size-first-page',
            title: value === 'uniform' ? t('settings.cover.uniform-hint') : t('settings.cover.first-page-hint')
          })}
          className="mt-4"
        />
        <p className="mt-3 text-footnote leading-relaxed text-ink-400">
          {coverSizeMode === 'uniform'
            ? t('settings.cover.summary-uniform')
            : t('settings.cover.summary-first-page')}
        </p>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.shelf-page.title')}
          description={t('settings.shelf-page.desc')}
        />
        <SegmentedControl
          value={String(shelfPageSize)}
          options={['20', '50', '100'].map((value) => ({
            value,
            label: t('settings.shelf-page.option', { count: Number(value) })
          }))}
          onChange={(value) => setShelfPageSize(Number(value) as 20 | 50 | 100)}
          label={t('settings.shelf-page.title')}
          testId="shelf-page-size"
          itemData={(value) => ({ 'data-testid': `shelf-page-size-${value}` })}
          className="mt-4"
        />
        <p className="mt-3 text-footnote leading-relaxed text-ink-400">
          {t('settings.shelf-page.hint')}
        </p>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.cover.quality')}
          description={t('settings.cover.quality-desc')}
        />
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Slider
            label={t('settings.cover.width')}
            testId="cover-display-width"
            min={COVER_WIDTH_MIN}
            max={COVER_WIDTH_MAX}
            step={20}
            value={coverDisplay.maxWidth}
            format={(value) => `${String(value)}px`}
            onChange={(value) => setCoverDisplay(saveCoverDisplayPrefs({ maxWidth: value }))}
          />
          <Slider
            label={t('settings.cover.bytes')}
            testId="cover-display-kb"
            min={COVER_KB_MIN}
            max={COVER_KB_MAX}
            step={10}
            value={coverDisplay.maxKb}
            format={(value) => `${String(value)}KB`}
            onChange={(value) => setCoverDisplay(saveCoverDisplayPrefs({ maxKb: value }))}
          />
        </div>
        <p className="mt-3 text-footnote leading-relaxed text-ink-400">
          {t('settings.cover.quality-hint')}
        </p>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.shelf-scene.title')}
          description={t('settings.shelf-scene.desc')}
        />
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <label className="flex flex-col gap-2 text-footnote font-semibold text-ink-700">
            <span>{t('settings.shelf-scene.quality')}</span>
            <Select
              label={t('settings.shelf-scene.quality')}
              value={shelfSceneQuality}
              options={qualityOptions}
              onChange={(value) =>
                void updateSettings({ shelfSceneQuality: value as ShelfSceneQuality })
              }
              data-testid="shelf-scene-quality"
            />
          </label>
          <label className="flex flex-col gap-2 text-footnote font-semibold text-ink-700">
            <span>{t('settings.shelf-scene.group')}</span>
            <Select
              label={t('settings.shelf-scene.group')}
              value={explodedGroupBy}
              options={groupOptions}
              onChange={(value) => void updateSettings({ explodedGroupBy: value as ExplodedGroupBy })}
              data-testid="exploded-group-by"
            />
          </label>
        </div>
        <p className="mt-3 text-footnote leading-relaxed text-ink-400">
          {t('settings.shelf-scene.hint')}
        </p>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.shelf-cards.size')}
          description={t('settings.shelf-cards.desc')}
        />
        <p className="mt-2 text-footnote leading-relaxed text-ink-400">
          {t('settings.shelf-cards.hint')}
        </p>
      </SettingsCard>
    </div>
  )
}

export function LookMotionLeaf(): JSX.Element {
  const { reduceMotion, setReduceMotion } = useSettings()
  return (
    <SettingsCard>
      <Toggle
        checked={reduceMotion}
        onChange={setReduceMotion}
        label={t('settings.motion.reduce')}
        description={t('settings.motion.reduce-desc')}
        testId="reduce-motion-toggle"
      />
    </SettingsCard>
  )
}
