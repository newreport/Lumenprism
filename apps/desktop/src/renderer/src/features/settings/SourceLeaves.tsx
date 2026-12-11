import type { SourceRecord } from '@reader/core'
import { formatDate, formatRelative, truncateMiddle } from '@/lib/format'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Button } from '@/ui'
import { CloudIcon, FolderIcon, NetworkIcon, PencilIcon, RefreshIcon, ServerIcon, TrashIcon } from '@/components/icons'
import { InteropSettingsSection } from '@/components/InteropSettingsSection'
import { WebAccessSettingsSection } from '@/components/WebAccessSettingsSection'
import { useSettings } from './model'
import { SettingsCard, SettingsCardTitle, SettingsDivider, SettingsSection } from './kit'

function SourceGlyph({ kind }: { kind: SourceRecord['kind'] }): JSX.Element {
  if (kind === 'smb') return <NetworkIcon size={16} />
  if (kind === 'webdav') return <CloudIcon size={16} />
  if (kind === 'ftp') return <ServerIcon size={16} />
  return <FolderIcon size={16} />
}

const MOUNT_LABEL: Record<SourceRecord['kind'], string> = {
  get local() {
    return t('sidebar.local-folder')
  },
  get smb() {
    return t('sources.kind.smb')
  },
  webdav: 'WebDAV',
  ftp: 'FTP'
}

export function LibScanLeaf(): JSX.Element {
  const {
    sources,
    books,
    scanBySource,
    pausedSources,
    pauseScan,
    resumeScan,
    scanSource,
    testingSourceId,
    handleTestSource,
    setEditing,
    setPending
  } = useSettings()

  return (
    <SettingsSection
      title={t('common.source')}
      aside={t('plugins.count', { count: sources.length })}
    >
      <SettingsCard>
        {sources.length === 0 ? (
          <p className="py-8 text-center text-callout text-ink-400">{t('settings.sources.empty')}</p>
        ) : (
          <ul className="divide-y-2 divide-dashed divide-dash">
            {sources.map((source) => {
              const count = books.filter((book) => book.sourceId === source.id).length
              const progress = scanBySource[source.id]
              const active =
                progress !== undefined && progress.phase !== 'done' && progress.phase !== 'failed'
              const paused = pausedSources.includes(source.id)
              const total = progress?.total ?? 0
              const scanned = progress?.scanned ?? 0
              const percent = total > 0 ? Math.min(100, Math.round((scanned / total) * 100)) : 0
              return (
                <li key={source.id} className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control border-2 border-ink-900 bg-c2 text-ink-900">
                    <SourceGlyph kind={source.kind} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-callout font-semibold text-ink-900">
                      <span className="truncate">{source.label}</span>
                      <span className="shrink-0 rounded-pill border border-ink-900 px-2 py-0.5 text-caption font-normal text-ink-700">
                        {MOUNT_LABEL[source.kind]}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-footnote text-ink-400" title={source.uri}>
                      {truncateMiddle(source.uri, 58)}
                    </p>
                    {active ? (
                      <div
                        data-testid={`source-progress-${source.id}`}
                        data-paused={paused}
                        className="mt-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-footnote tabular-nums">
                          <span className={paused ? 'font-semibold text-amber-600' : 'text-accent-deep'}>
                            {paused
                              ? t('settings.sources.paused')
                              : total > 0
                                ? t('settings.sources.scanning', { count: scanned })
                                : t('scan.phase.reading')}
                          </span>
                          <span className="shrink-0 text-ink-400">
                            {total > 0
                              ? `${String(scanned)} / ${String(total)}`
                              : t('settings.sources.recognized', { count })}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-pill border border-ink-900 bg-cream">
                          <div
                            className={cn('h-full', paused ? 'bg-amber-400' : 'bg-accent')}
                            style={{ width: `${String(Math.max(percent, paused ? 0 : 3))}%` }}
                          />
                        </div>
                        {progress?.currentPath ? (
                          <p className="truncate text-footnote text-ink-500" title={progress.currentPath}>
                            {truncateMiddle(progress.currentPath, 52)}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <p className="mt-1 text-footnote text-ink-400">
                        {t('settings.sources.stat', {
                          count,
                          lastScanAt: formatRelative(source.lastScanAt),
                          createdAt: source.createdAt
                            ? t('settings.sources.mounted-suffix', {
                                createdAt: formatDate(source.createdAt)
                              })
                            : ''
                        })}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {active ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid={`source-pause-${source.id}`}
                        onClick={() => void (paused ? resumeScan(source.id) : pauseScan(source.id))}
                      >
                        {paused ? t('common.continue') : t('common.pause')}
                      </Button>
                    ) : null}
                    {source.kind !== 'local' ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        data-testid={`source-test-${source.id}`}
                        disabled={testingSourceId !== null}
                        onClick={() => void handleTestSource(source)}
                        icon="network"
                      >
                        {testingSourceId === source.id
                          ? t('settings.sources.testing')
                          : t('settings.sources.test')}
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={active}
                      onClick={() => void scanSource(source.id)}
                      icon="refresh"
                    >
                      {active ? t('shelf.scan.scanning') : t('settings.sources.scan')}
                    </Button>
                    {source.kind !== 'local' ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        data-testid={`source-edit-${source.id}`}
                        onClick={() => setEditing(source)}
                        title={t('settings.sources.edit-hint')}
                      >
                        <PencilIcon size={12} />
                        {t('common.edit')}
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() => setPending(source)}
                      className="text-c1"
                    >
                      <TrashIcon size={12} />
                      {t('common.remove')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </SettingsCard>
      <p className="px-1 text-footnote leading-relaxed text-ink-400">{t('settings.sources.desc')}</p>
    </SettingsSection>
  )
}

export function LibNetLeaf(): JSX.Element {
  const { setLibraryScope, setView } = useSettings()
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.leaf.lib.net')}
        description={t('settings.leaf.lib.net-note')}
      />
      <Button
        variant="primary"
        className="mt-4"
        onClick={() => {
          setLibraryScope({ kind: 'network' })
          setView('shelf')
        }}
      >
        {t('p1.sources.net-open')}
      </Button>
    </SettingsCard>
  )
}

export function LibShareLeaf(): JSX.Element {
  return (
    <SettingsSection title={t('settings.leaf.lib.share')}>
      <WebAccessSettingsSection />
      <InteropSettingsSection />
    </SettingsSection>
  )
}

export function LibFilesLeaf(): JSX.Element {
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.leaf.lib.files')}
        description={t('settings.leaf.lib.files-note')}
      />
      <SettingsDivider />
      <p className="text-callout text-ink-500">{t('settings.leaf.lib.files-note')}</p>
    </SettingsCard>
  )
}
