import { Button, SegmentedControl, Slider, Toggle } from '@/ui'
import { t } from '@/lib/i18n'
import { ImageEnhanceSettings } from '@/components/ImageEnhanceSettings'
import { PageTurnAnimationControl } from '@/components/PageTurnAnimationControl'
import { ComicOcrDialog } from '@/reader/shared/ComicOcrDialog'
import type { ComicSpread } from '@/reader/shared/preferences'

export type ComicRightTab = 'display' | 'ocr' | 'enhance'

export const comicRightTabs: ReadonlyArray<{ key: ComicRightTab; label: string; testId: string }> = [
  { key: 'display', get label() { return t('reader.panel.display') }, testId: 'comic-right-tab-display' },
  { key: 'ocr', get label() { return t('reader.panel.ocr') }, testId: 'comic-right-tab-ocr' },
  { key: 'enhance', get label() { return t('reader.panel.enhance') }, testId: 'comic-right-tab-enhance' }
]

interface ReaderComicRightPanelProps {
  tab: ComicRightTab
  /** 传给翻页动画控件的 compact/horizontal 标记（原 `open.format !== 'pdf'`）。 */
  horizontal: boolean
  semantics: { horizontal: boolean }
  comicSplitSpreads: boolean
  applyComicSplitSpreads: (next: boolean) => void
  comicPanorama: boolean
  applyComicPanorama: (next: boolean) => void
  setChrome: React.Dispatch<React.SetStateAction<boolean>>
  comicPageGap: number
  applyComicPageGap: (next: number) => void
  comicSpread: ComicSpread
  applyComicSpread: (next: ComicSpread) => void
  comicSpreadGap: number
  applyComicSpreadGap: (next: number) => void
  doubleActive: boolean
  comicFirstPageSingle: boolean
  applyComicFirstPageSingle: (next: boolean) => void
  enhanceActive: boolean
  bookId: string
  pageIndex: number
  fileRevision: string
  ocrOpen: boolean
  setOcrOpen: React.Dispatch<React.SetStateAction<boolean>>
  bumpChrome: () => void
}

/**
 * 漫画右侧面板内容：显示（布局 / 翻页动画）、OCR、图像增强。
 * 从 ReaderShell.tsx 机械抽取；回调与状态仍由主组件提供。
 */
export function ReaderComicRightPanel({
  tab,
  horizontal,
  semantics,
  comicSplitSpreads,
  applyComicSplitSpreads,
  comicPanorama,
  applyComicPanorama,
  setChrome,
  comicPageGap,
  applyComicPageGap,
  comicSpread,
  applyComicSpread,
  comicSpreadGap,
  applyComicSpreadGap,
  doubleActive,
  comicFirstPageSingle,
  applyComicFirstPageSingle,
  enhanceActive,
  bookId,
  pageIndex,
  fileRevision,
  ocrOpen,
  setOcrOpen,
  bumpChrome
}: ReaderComicRightPanelProps): JSX.Element {

  const comicLayoutBody = (
    <>
      {!semantics.horizontal ? (
        <>
          <Toggle
            label={t('reader.comic.split-spreads')}
            description={t('reader.comic.split-spreads-hint')}
            checked={comicSplitSpreads}
            testId="comic-split-toggle"
            buttonData={{ 'data-active': comicSplitSpreads ? 'true' : 'false' }}
            onChange={(next) => {
              applyComicSplitSpreads(next)
              bumpChrome()
            }}
          />
          <Toggle
            label={t('reader.comic.panorama')}
            description={t('reader.comic.panorama-hint')}
            checked={comicPanorama}
            testId="comic-panorama-toggle"
            buttonData={{ 'data-active': comicPanorama ? 'true' : 'false' }}
            onChange={(next) => {
              applyComicPanorama(next)
              if (!next) setChrome(true)
            }}
          />
          <div
            data-testid="comic-page-gap"
            data-gap={comicPageGap}
            title={t('reader.comic.gap-reset-hint')}
            onDoubleClick={() => {
              applyComicPageGap(0)
              bumpChrome()
            }}
            className="rounded-sub border-2 border-dash px-3 py-2.5"
          >
            <Slider
              label={t('reader.comic.gap')}
              value={comicPageGap}
              min={-40}
              max={40}
              step={1}
              format={(value) => `${value}px`}
              onChange={(next) => {
                applyComicPageGap(next)
                bumpChrome()
              }}
            />
          </div>
        </>
      ) : (
        <>
          <div>
            <p className="mb-1.5 text-footnote font-semibold text-ink-700">{t('reader.comic.spread')}</p>
            <SegmentedControl
              label={t('reader.comic.spread')}
              testId="comic-page-mode"
              value={comicSpread}
              size="sm"
              className="w-full [&>button]:flex-1"
              containerData={{ 'data-page-mode': comicSpread }}
              options={[
                { value: 'single', label: t('reader.comic.single') },
                { value: 'double', label: t('reader.comic.double') }
              ]}
              itemData={(value) => ({ 'data-testid': `comic-page-mode-${value}` })}
              onChange={(next) => {
                applyComicSpread(next)
                bumpChrome()
              }}
            />
          </div>
          {comicSpread === 'double' ? (
            <div
              data-testid="comic-spread-gap"
              data-gap={comicSpreadGap}
              data-narrow={doubleActive ? 'false' : 'true'}
              className="rounded-sub border-2 border-dash px-3 py-2.5"
            >
              <Slider
                label={t('reader.comic.gutter')}
                value={comicSpreadGap}
                min={-40}
                max={40}
                step={1}
                disabled={!doubleActive}
                format={(value) => `${value}px`}
                onChange={(next) => {
                  applyComicSpreadGap(next)
                  bumpChrome()
                }}
              />
              {!doubleActive ? (
                <p data-testid="comic-spread-narrow-hint" className="mt-1 text-caption text-ink-400">
                  {t('reader.comic.narrow-single')}
                </p>
              ) : null}
            </div>
          ) : null}
          {comicSpread === 'double' ? (
            <Toggle
              label={t('reader.comic.first-single')}
              checked={comicFirstPageSingle}
              disabled={!doubleActive}
              testId="comic-first-page-single"
              buttonData={{ 'data-active': comicFirstPageSingle ? 'true' : 'false' }}
              onChange={(next) => {
                applyComicFirstPageSingle(next)
                bumpChrome()
              }}
            />
          ) : null}
        </>
      )}
    </>
  )

  const comicPanelBody = (
    <>
      <div data-testid="comic-panel-layout" className="flex flex-col gap-3">
        {comicLayoutBody}
      </div>

      <div className="mt-3 border-t-2 border-ink-900/15 pt-3">
        <PageTurnAnimationControl compact horizontal={horizontal} />
      </div>
    </>
  )
  const comicEnhanceBody = enhanceActive ? (
    <ImageEnhanceSettings previewBookId={bookId} previewPageIndex={pageIndex} />
  ) : (
    <p className="px-1 text-callout text-ink-400">{t('reader.panel.enhance-unavailable')}</p>
  )
  const comicOcrBody = (
    <div data-testid="comic-ocr-entry" className="space-y-3">
      <p className="text-callout text-ink-700">{t('reader.panel.ocr-hint')}</p>
      <Button variant="secondary" size="sm" fullWidth onClick={() => setOcrOpen(true)}>
        {t('reader.panel.ocr-open')}
      </Button>
      {ocrOpen ? (
        <ComicOcrDialog
          bookId={bookId}
          fileRevision={fileRevision}
          pageIndex={pageIndex}
          pageLabel={t('reader.panel.page-number', { PAGE: pageIndex + 1 })}
          onClose={() => setOcrOpen(false)}
        />
      ) : null}
    </div>
  )
  if (tab === 'display') return comicPanelBody
  if (tab === 'ocr') return comicOcrBody
  return comicEnhanceBody
}

