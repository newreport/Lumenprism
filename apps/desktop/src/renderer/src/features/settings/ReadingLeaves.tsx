import { t } from '@/lib/i18n'
import { Button, SegmentedControl, Slider, TextField } from '@/ui'
import { PageTurnAnimationControl } from '@/components/PageTurnAnimationControl'
import { ReaderTextRulesSection } from '@/components/ReaderTextRulesSection'
import { TtsSettingsSection } from '@/components/InteropSettingsSection'
import { DictionarySettingsSection } from '@/components/AiDictionarySection'
import { FOLDER_NAME_SAMPLE, FOLDER_NAME_SAMPLE_PATTERN, useSettings } from './model'
import { SettingsCard, SettingsCardTitle, SettingsDivider, SettingsSection } from './kit'

export function ReadCommonLeaf(): JSX.Element {
  const { continuousScope, updateSettings } = useSettings()
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.continuous.scope')}
        description={t('settings.continuous.desc')}
      />
      <SegmentedControl
        value={continuousScope}
        options={[
          { value: 'group', label: t('settings.continuous.group') },
          { value: 'queue', label: t('settings.continuous.queue') }
        ]}
        onChange={(value) => void updateSettings({ continuousScope: value })}
        label={t('settings.continuous.scope')}
        testId="continuous-scope"
        itemData={(value) => ({ 'data-testid': `continuous-scope-${value}` })}
        className="mt-4"
      />
    </SettingsCard>
  )
}

export function ReadComicLeaf(): JSX.Element {
  const {
    comicDirection,
    autoReadComicIntervalMs,
    setAutoReadComicInterval,
    comicSpread,
    setComicSpread,
    comicSpreadGap,
    setComicSpreadGap,
    comicPageGap,
    setComicPageGap,
    updateSettings,
    saveComicSpread,
    saveComicSpreadGap,
    saveComicPageGap
  } = useSettings()

  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.reading.direction-title')}
          description={t('settings.reading.direction-desc')}
        />
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-caption font-extrabold uppercase tracking-caption text-ink-400">
              {t('reader.comic.direction')}
            </p>
            <SegmentedControl
              value={comicDirection}
              options={[
                { value: 'ttb', label: t('reader.comic.direction-ttb') },
                { value: 'ltr', label: t('reader.comic.direction-ltr') },
                { value: 'rtl', label: t('reader.comic.direction-rtl') }
              ]}
              onChange={(value) => void updateSettings({ comicDirection: value })}
              label={t('reader.comic.direction')}
              testId="comic-direction"
              itemData={(value) => ({ 'data-testid': `comic-direction-${value}` })}
            />
          </div>
          <div>
            <p className="mb-2 text-caption font-extrabold uppercase tracking-caption text-ink-400">
              {t('settings.reading.layout-label')}
            </p>
            <SegmentedControl
              value={comicSpread}
              options={[
                { value: 'single', label: t('reader.comic.single') },
                { value: 'double', label: t('reader.comic.double') }
              ]}
              onChange={(value) => {
                setComicSpread(value)
                saveComicSpread(value)
              }}
              label={t('settings.reading.spread')}
              testId="settings-comic-spread"
              itemData={(value) => ({ 'data-testid': `settings-comic-spread-${value}` })}
            />
          </div>
        </div>

        <SettingsDivider />
        <div className="grid gap-4 lg:grid-cols-2">
          <Slider
            label={t('reader.comic.gutter')}
            testId="settings-comic-spread-gap"
            min={-40}
            max={40}
            step={1}
            value={comicSpreadGap}
            disabled={comicSpread !== 'double'}
            format={(value) => `${String(value)}px`}
            onChange={(value) => {
              setComicSpreadGap(value)
              saveComicSpreadGap(value)
            }}
          />
          <Slider
            label={t('settings.reading.page-gap')}
            testId="settings-comic-page-gap"
            min={-40}
            max={40}
            step={1}
            value={comicPageGap}
            disabled={comicDirection !== 'ttb'}
            format={(value) => `${String(value)}px`}
            onChange={(value) => {
              setComicPageGap(value)
              saveComicPageGap(value)
            }}
          />
        </div>
        <p className="mt-2 text-footnote text-ink-400">{t('settings.reading.gap-only-ttb')}</p>
      </SettingsCard>

      <SettingsCard>
        <PageTurnAnimationControl horizontal={comicDirection !== 'ttb'} />
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.auto-read.comic')}
          description={t('settings.auto-read.comic-desc')}
        />
        <Slider
          label={t('settings.auto-read.comic')}
          testId="settings-comic-auto-interval"
          min={0.1}
          max={60}
          step={0.1}
          value={Number((autoReadComicIntervalMs / 1000).toFixed(1))}
          format={(value) => `${value.toFixed(1)}s`}
          onChange={(value) => setAutoReadComicInterval(value * 1000)}
          className="mt-4"
        />
      </SettingsCard>
    </div>
  )
}

export function ReadNovelLeaf(): JSX.Element {
  const {
    novelFlow,
    setNovelFlow,
    novelDirection,
    novelFontSize,
    novelTheme,
    novelPageTurn,
    setNovelPageTurn,
    autoReadNovelIntervalMs,
    setAutoReadNovelInterval,
    updateSettings,
    saveNovelFlow,
    saveNovelPageTurn
  } = useSettings()

  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle title={t('settings.novel.mode-title')} />
        <div className="mt-3 flex flex-wrap gap-3">
          <SegmentedControl
            value={novelFlow}
            options={[
              { value: 'scroll', label: t('reader.comic.direction-ttb') },
              { value: 'paged', label: t('novel.mode.paged') }
            ]}
            onChange={(value) => {
              setNovelFlow(value)
              saveNovelFlow(value)
            }}
            label={t('settings.novel.mode')}
            testId="settings-novel-flow"
            itemData={(value) => ({ 'data-testid': `settings-novel-flow-${value}` })}
          />
          <SegmentedControl
            value={novelDirection}
            options={[
              { value: 'ltr', label: t('reader.comic.direction-ltr') },
              { value: 'rtl', label: t('reader.comic.direction-rtl') }
            ]}
            onChange={(value) => void updateSettings({ novelDirection: value })}
            label={t('settings.novel.direction')}
            testId="settings-novel-direction"
            itemData={(value) => ({ 'data-testid': `settings-novel-direction-${value}` })}
          />
        </div>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle title={t('settings.novel.typography')} />
        <Slider
          label={t('novel.font-size')}
          testId="settings-novel-font-size"
          min={12}
          max={40}
          step={1}
          value={novelFontSize}
          format={(value) => `${String(value)}px`}
          onChange={(value) => void updateSettings({ novelFontSize: value })}
          className="mt-4"
        />
        <SettingsDivider />
        <SegmentedControl
          value={novelTheme}
          options={[
            { value: 'light', label: t('theme.light') },
            { value: 'sepia', label: t('theme.sepia') },
            { value: 'dark', label: t('theme.dark') }
          ]}
          onChange={(value) => void updateSettings({ novelTheme: value })}
          label={t('settings.novel.theme')}
          testId="settings-novel-theme"
          itemData={(value) => ({ 'data-testid': `settings-novel-theme-${value}` })}
        />
      </SettingsCard>

      <SettingsCard>
        <PageTurnAnimationControl
          horizontal={novelFlow === 'paged'}
          mode={novelPageTurn}
          scope="novel-page-turn-animation"
          onChange={(next) => {
            setNovelPageTurn(next)
            saveNovelPageTurn(next)
          }}
        />
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.auto-read.novel')}
          description={t('settings.auto-read.novel-desc')}
        />
        <Slider
          label={t('settings.auto-read.novel')}
          testId="settings-novel-auto-interval"
          min={0.1}
          max={60}
          step={0.1}
          value={Number((autoReadNovelIntervalMs / 1000).toFixed(1))}
          format={(value) => `${value.toFixed(1)}s`}
          onChange={(value) => setAutoReadNovelInterval(value * 1000)}
          className="mt-4"
        />
      </SettingsCard>
    </div>
  )
}

export function ReadPdfLeaf(): JSX.Element {
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.leaf.read.pdf')}
        description={t('settings.leaf.read.pdf-note')}
      />
    </SettingsCard>
  )
}

export function ReadAutoLeaf(): JSX.Element {
  const {
    autoReadComicIntervalMs,
    autoReadNovelIntervalMs,
    setAutoReadComicInterval,
    setAutoReadNovelInterval
  } = useSettings()
  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.auto-read.comic')}
          description={t('settings.auto-read.comic-desc')}
        />
        <Slider
          label={t('settings.auto-read.comic')}
          min={0.1}
          max={60}
          step={0.1}
          value={Number((autoReadComicIntervalMs / 1000).toFixed(1))}
          format={(value) => `${value.toFixed(1)}s`}
          onChange={(value) => setAutoReadComicInterval(value * 1000)}
          className="mt-4"
        />
      </SettingsCard>
      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.auto-read.novel')}
          description={t('settings.auto-read.novel-desc')}
        />
        <Slider
          label={t('settings.auto-read.novel')}
          min={0.1}
          max={60}
          step={0.1}
          value={Number((autoReadNovelIntervalMs / 1000).toFixed(1))}
          format={(value) => `${value.toFixed(1)}s`}
          onChange={(value) => setAutoReadNovelInterval(value * 1000)}
          className="mt-4"
        />
      </SettingsCard>
      <p className="px-1 text-footnote leading-relaxed text-ink-400">
        {t('settings.auto-read.scope-note')}
      </p>
    </div>
  )
}

export function ReadRulesLeaf(): JSX.Element {
  const {
    folderPatternDraft,
    setFolderPatternDraft,
    folderPatternSaved,
    setFolderPatternSaved,
    folderPreview,
    updateSettings,
    rescanAll
  } = useSettings()

  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle title={t('settings.rules.title')} />
        <SettingsDivider />
        <ReaderTextRulesSection />
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.folder-pattern.subtitle')}
          description={t('settings.folder-pattern.desc')}
        />
        <div className="mt-4">
          <TextField
            label={t('settings.folder-pattern.title')}
            value={folderPatternDraft}
            onChange={(value) => {
              setFolderPatternDraft(value)
              setFolderPatternSaved(false)
            }}
            placeholder={t('settings.folder-pattern.placeholder')}
            data-testid="folder-name-pattern"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-testid="folder-name-pattern-sample"
            onClick={() => {
              setFolderPatternDraft(FOLDER_NAME_SAMPLE_PATTERN)
              setFolderPatternSaved(false)
            }}
          >
            {t('settings.folder-pattern.apply-sample')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-testid="folder-name-pattern-save"
            onClick={() => {
              setFolderPatternSaved(true)
              void updateSettings({ folderNamePattern: folderPatternDraft.trim() }).then(() =>
                rescanAll()
              )
            }}
          >
            {t('settings.folder-pattern.save-rescan')}
          </Button>
          <Button
            variant="quiet"
            size="sm"
            onClick={() => {
              setFolderPatternDraft('')
              void updateSettings({ folderNamePattern: '' })
              setFolderPatternSaved(true)
            }}
          >
            {t('settings.folder-pattern.disable')}
          </Button>
          {folderPatternSaved ? (
            <span className="text-footnote text-emerald-600">
              {t('settings.folder-pattern.saved')}
            </span>
          ) : null}
        </div>
        <div className="mt-3 rounded-control border-2 border-dashed border-dash bg-cream px-3 py-2.5">
          <p className="truncate text-footnote text-ink-400" title={FOLDER_NAME_SAMPLE}>
            {t('settings.folder-pattern.sample', { FOLDER_NAME_SAMPLE })}
          </p>
          {folderPreview === null ? (
            <p className="mt-1 text-footnote text-ink-400">
              {folderPatternDraft.trim() === ''
                ? t('settings.folder-pattern.empty')
                : t('settings.folder-pattern.no-match')}
            </p>
          ) : (
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-footnote text-ink-600">
              <span>{t('settings.folder-pattern.status', { status: folderPreview.status ?? '—' })}</span>
              <span>
                {t('settings.folder-pattern.authors', {
                  count: folderPreview.authors.length > 0 ? folderPreview.authors.join(' / ') : '—'
                })}
              </span>
              <span>{t('settings.folder-pattern.title-label', { title: folderPreview.title ?? '—' })}</span>
              <span>{t('settings.folder-pattern.series', { series: folderPreview.series ?? '—' })}</span>
            </p>
          )}
        </div>
      </SettingsCard>
    </div>
  )
}

export function ReadAudioLeaf(): JSX.Element {
  return (
    <SettingsSection title={t('settings.leaf.read.audio')}>
      <SettingsCard>
        <TtsSettingsSection />
      </SettingsCard>
    </SettingsSection>
  )
}

export function ReadAidsLeaf(): JSX.Element {
  return (
    <SettingsSection title={t('settings.leaf.read.aids')}>
      <SettingsCard>
        <DictionarySettingsSection />
      </SettingsCard>
    </SettingsSection>
  )
}
