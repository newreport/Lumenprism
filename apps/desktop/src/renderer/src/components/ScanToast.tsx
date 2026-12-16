import { AnimatePresence, motion } from 'framer-motion'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { truncateMiddle } from '@/lib/format'
import type { ScanPhase } from '@reader/core'
import { t } from '@/lib/i18n'

const PHASE_LABEL: Record<ScanPhase, string> = {
  get listing() { return t('scan.phase.reading') },
  get probing() { return t('scan.phase.classifying') },
  get indexing() { return t('scan.phase.indexing') },
  get done() { return t('scan.phase.completed') },
  get failed() { return t('scan.phase.interrupted') }
}

const EASE = [0.22, 1, 0.36, 1] as const

export function ScanToast(): JSX.Element {
  const progress = useAppStore((state) => state.scanProgress)
  const pausedSources = useAppStore((state) => state.pausedSources)
  const pauseScan = useAppStore((state) => state.pauseScan)
  const resumeScan = useAppStore((state) => state.resumeScan)
  const visible = progress !== null
  const phase = progress?.phase ?? 'listing'
  const paused = progress !== null && pausedSources.includes(progress.sourceId)
  const running = phase !== 'done' && phase !== 'failed'
  const total = progress?.total ?? 0
  const scanned = progress?.scanned ?? 0
  const ratio = total > 0 ? Math.min(1, scanned / total) : phase === 'done' ? 1 : 0
  const percent = Math.round(ratio * 100)

  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          key="scan-toast"
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.35, ease: EASE }}
          className="lp-scan-toast fixed bottom-5 right-5 z-40 w-[286px] rounded-card border-2 border-ink-900 bg-surface p-3.5 shadow-l3 "
        >
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'relative flex h-6 w-6 items-center justify-center rounded-full',
                phase === 'failed' ? 'bg-rose-soft text-rose' : 'bg-accent-soft text-accent'
              )}
            >
              {phase === 'done' ? (
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d="m2 6.2 2.5 2.6L10 3.4"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
              ) : (
                <motion.span
                  className={cn(
                    'block h-2 w-2 rounded-full',
                    phase === 'failed' ? 'bg-rose' : 'bg-accent'
                  )}
                  animate={phase === 'failed' ? undefined : { opacity: [1, 0.35, 1] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-callout font-medium leading-tight text-ink-900">
                {paused && running ? t('scan.phase.paused') : PHASE_LABEL[phase]}
              </p>
              <p className="mt-0.5 text-caption tabular-nums leading-tight text-ink-300">
                {total > 0 ? t('scan.progress', { scanned: scanned, total: total }) : t('scan.progress-no-total', { count: scanned })}
                {progress?.counts ? t('scan.pending-suffix', { pending: progress.counts.pending }) : ''}
              </p>
            </div>
            <span className="text-caption font-medium tabular-nums text-ink-500">{percent}%</span>
          </div>

          <div className="mt-2.5 h-[3px] overflow-hidden rounded-full bg-ink-100">
            <motion.div
              className={cn('h-full rounded-full', phase === 'failed' ? 'bg-rose' : 'bg-accent')}
              initial={{ width: '0%' }}
              animate={{ width: `${Math.max(3, percent)}%` }}
              transition={{ duration: 0.4, ease: EASE }}
            />
          </div>

          {progress?.currentPath ? (
            <p className="mt-2 truncate text-caption leading-none text-ink-300" title={progress.currentPath}>
              {truncateMiddle(progress.currentPath, 44)}
            </p>
          ) : null}

          {/* 大目录扫描可能跑很久：给一个就地暂停，暂停后已落库的书就能直接读 */}
          {progress && running ? (
            <button
              type="button"
              data-testid="scan-toast-pause"
              onClick={() =>
                void (paused ? resumeScan(progress.sourceId) : pauseScan(progress.sourceId))
              }
              className={cn(
                'mt-2.5 w-full rounded-control border-2 border-ink-900 py-1.5 text-caption shadow-hard-sm transition-colors',
                paused
                  ? 'bg-amber-soft text-amber-deep hover:bg-amber-soft'
                  : 'bg-cream text-ink-500 hover:bg-paper-200 hover:text-ink-900'
              )}
            >
              {paused ? t('scan.resume') : t('scan.pause-hint')}
            </button>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
