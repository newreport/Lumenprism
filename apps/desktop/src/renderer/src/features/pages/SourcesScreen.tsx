import { useState } from 'react'
import type { SourceRecord } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatRelative } from '@/lib/format'
import { Button, Icon } from '@/ui'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { EmptyPanel, PageCard, PageScaffold } from './PageKit'

/** 书库 → 来源 → 管理书源：实例的增删改查与扫描状态都在这里。 */
export function SourcesScreen(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const scanning = useAppStore((state) => state.scanning)
  const scanBySource = useAppStore((state) => state.scanBySource)
  const pausedSources = useAppStore((state) => state.pausedSources)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const rescanAll = useAppStore((state) => state.rescanAll)
  const scanSource = useAppStore((state) => state.scanSource)
  const pauseScan = useAppStore((state) => state.pauseScan)
  const resumeScan = useAppStore((state) => state.resumeScan)
  const removeSource = useAppStore((state) => state.removeSource)
  const testSource = useAppStore((state) => state.testSource)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const pushToast = useAppStore((state) => state.pushToast)
  const [dialog, setDialog] = useState<{ source?: SourceRecord } | null>(null)
  const [confirm, setConfirm] = useState<SourceRecord | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const countOf = (sourceId: string): number => books.filter((book) => book.sourceId === sourceId).length

  const test = async (source: SourceRecord): Promise<void> => {
    setBusy(`test:${source.id}`)
    try {
      const result = await testSource(source.id)
      pushToast(t('p1.sources.test-ok', { count: result.entries, ms: result.elapsedMs }), 'success')
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <PageScaffold
      title={t('p1.sources.title')}
      subtitle={t('p1.sources.desc', { count: sources.length })}
      testid="sources-page"
      actions={
        <>
          <Button variant="secondary" size="sm" icon="plus" onClick={() => void mountLocal()}>
            {t('p1.sources.add-local')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            data-testid="source-add-remote"
            onClick={() => setDialog({})}
          >
            {t('p1.sources.add-remote')}
          </Button>
          <Button variant="primary" size="sm" loading={scanning} onClick={() => void rescanAll()}>
            {t('p1.sources.rescan-all')}
          </Button>
        </>
      }
    >
      {sources.length === 0 ? (
        <EmptyPanel
          title={t('p1.sources.empty')}
          body={t('p1.sources.empty-body')}
          action={
            <div className="flex gap-2">
              <Button variant="primary" size="sm" onClick={() => void mountLocal()}>
                {t('p1.sources.add-local')}
              </Button>
              <Button variant="secondary" size="sm" data-testid="source-add-remote" onClick={() => setDialog({})}>
                {t('p1.sources.add-remote')}
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="sources-grid">
          {sources.map((source) => {
            const progress = scanBySource[source.id]
            const paused = pausedSources.includes(source.id)
            const active = progress !== undefined && !paused
            return (
              <PageCard key={source.id} className="flex flex-col p-4" testid="source-card">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sub border-2 border-ink-900 bg-c4">
                    <Icon name={source.kind === 'local' ? 'folder' : 'settings'} size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-body font-semibold text-ink-900">{source.label}</p>
                      <span className="shrink-0 rounded-pill border border-ink-900 bg-cream px-2 py-0.5 text-caption font-semibold text-ink-700">
                        {t(`p1.sources.kind.${source.kind}`)}
                      </span>
                      {paused ? (
                        <span className="shrink-0 rounded-pill border border-ink-900 bg-c2 px-2 py-0.5 text-caption font-semibold text-ink-900">
                          {t('p1.sources.paused')}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-footnote text-ink-500" title={source.uri}>
                      {source.uri}
                    </p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-sub border-2 border-ink-900/15 bg-cream/60 px-3 py-2 text-center">
                  <Fact label={t('p1.sources.books')} value={String(countOf(source.id))} />
                  <Fact
                    label={t('p1.sources.last-scan')}
                    value={source.lastScanAt === undefined ? t('p1.sources.never') : formatRelative(source.lastScanAt)}
                  />
                  <Fact
                    label={t('p1.sources.status')}
                    value={active ? t('p1.sources.scanning') : paused ? t('p1.sources.paused') : t('p1.sources.idle')}
                  />
                </div>

                {active && progress !== undefined ? (
                  <div className="mt-2">
                    <div className="h-2 overflow-hidden rounded-pill border border-ink-900 bg-surface">
                      <div
                        className="h-full bg-accent"
                        style={{ width: `${progress.total === 0 ? 0 : Math.round((progress.scanned / progress.total) * 100)}%` }}
                      />
                    </div>
                    <p className="mt-1 text-caption tabular-nums text-ink-400">
                      {t('p1.sources.progress', { done: progress.scanned, total: progress.total })}
                    </p>
                  </div>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setLibraryScope({ kind: 'source', id: source.id })}
                  >
                    {t('p1.sources.browse')}
                  </Button>
                  {/* 本地目录没有「连接」可测：那只是 fs.stat，点了只会让人以为挂载是网络连接 */}
                  {source.kind === 'local' ? null : (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid={`source-test-${source.id}`}
                      loading={busy === `test:${source.id}`}
                      onClick={() => void test(source)}
                    >
                      {t('p1.sources.test')}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => (paused ? void resumeScan(source.id) : void pauseScan(source.id))}
                  >
                    {paused ? t('p1.sources.resume') : t('p1.sources.pause')}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void scanSource(source.id)}>
                    {t('p1.sources.rescan')}
                  </Button>
                  {source.kind === 'local' ? null : (
                    <Button variant="quiet" size="sm" onClick={() => setDialog({ source })}>
                      {t('common.edit')}
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    size="sm"
                    className="ml-auto text-red-700"
                    onClick={() => setConfirm(source)}
                  >
                    {t('p1.sources.remove')}
                  </Button>
                </div>
              </PageCard>
            )
          })}
        </div>
      )}

      <p className="mt-5 rounded-card border-2 border-dashed border-dash bg-cream px-4 py-3 text-footnote leading-relaxed text-ink-500">
        {t('p1.sources.note')}
      </p>

      {dialog !== null ? <RemoteMountDialog onClose={() => setDialog(null)} source={dialog.source} /> : null}
      {confirm !== null ? (
        <ConfirmDialog
          title={t('p1.sources.remove-title', { label: confirm.label })}
          message={t('p1.sources.remove-body')}
          confirmLabel={t('p1.sources.remove')}
          danger
          testId="source-remove-confirm"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const target = confirm
            setConfirm(null)
            void removeSource(target.id)
          }}
        />
      ) : null}
    </PageScaffold>
  )
}

function Fact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <p className="text-caption text-ink-400">{label}</p>
      <p className={cn('text-callout font-semibold text-ink-900', value.length > 8 && 'truncate')} title={value}>
        {value}
      </p>
    </div>
  )
}



