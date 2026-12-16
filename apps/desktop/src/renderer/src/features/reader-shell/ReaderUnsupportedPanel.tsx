import { InfoIcon } from '@/components/icons'
import { Button } from '@/ui'
import { t } from '@/lib/i18n'

export function ReaderUnsupportedPanel({ onBack }: { onBack(): void }): JSX.Element {

  return (
    <div className="flex h-full items-center justify-center bg-paper-50 px-6">
      <div className="max-w-[340px] rounded-card border-2 border-ink-900 bg-surface p-6 text-center shadow-hard">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-pill bg-cream text-ink-700">
          <InfoIcon size={22} />
        </div>
        <h2 className="mt-3 text-headline text-ink-900">{t('reader.error.title')}</h2>
        <p className="mt-1.5 text-footnote leading-relaxed text-ink-500">
          {t('reader.error.no-kernel')}</p>
        <Button variant="primary" size="md" icon="chevron-left" className="mt-4" onClick={onBack}>
          {t('reader.back-to-shelf')}
        </Button>
      </div>
    </div>
  )
}

