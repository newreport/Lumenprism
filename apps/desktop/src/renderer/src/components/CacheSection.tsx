import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { CacheInfo, CacheMoveResult } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { formatBytes, truncateMiddle } from '@/lib/format'
import { ShimmerButton } from './magic/ShimmerButton'
import { CheckIcon, FolderIcon, InfoIcon, RefreshIcon, TrashIcon } from './icons'
import { t } from '@/lib/i18n'

const EASE = [0.22, 1, 0.36, 1] as const

/** 缓存目录来源 → 徽标文案。 */
const SOURCE_LABEL: Record<CacheInfo['source'], string> = {
  get env() { return t('cache.origin.env') },
  get settings() { return t('cache.origin.custom') },
  get default() { return t('cache.origin.default') }
}

/**
 * 缓存目录管理。
 *
 * 缓存 = 封面缩略图 + 远程源首页图，是**可再生数据**：
 * 删了只是下次重新抽一遍，书库本身不受影响。
 *
 * 换位置的流程是「复制 → 统计 → 切设置」而不是「移动」：
 * 移动中途失败会丢缓存，复制失败最多是下次重新生成。
 */
export function CacheSection({ embedded = false }: { embedded?: boolean }): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)

  const [info, setInfo] = useState<CacheInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'move' | 'clear' | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [pendingMove, setPendingMove] = useState<CacheMoveResult | null>(null)
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    try {
      const next = await window.reader.cache.info()
      if (!mounted.current) return
      setInfo(next)
    } catch (error) {
      if (!mounted.current) return
      pushToast(error instanceof Error ? error.message : t('cache.toast.read-failed'), 'error')
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [pushToast])

  useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
    }
  }, [refresh])

  const handleChoose = useCallback(async () => {
    try {
      const target = await window.reader.cache.choose()
      if (target === null) return
      setBusy('move')
      const result = await window.reader.cache.move(target)
      if (!mounted.current) return
      setPendingMove(result)
      await refresh()
      if (result.ok) {
        pushToast(
          t(result.restarting === true ? 'cache.toast.moved-restarting' : 'cache.toast.moved', {
            copiedFiles: result.copiedFiles
          }),
          'success'
        )
      } else {
        pushToast(t('cache.toast.moved-warning', { warnings: result.warnings[0] ?? t('cache.toast.partial-move') }), 'info')
      }
    } catch (error) {
      if (mounted.current) pushToast(error instanceof Error ? error.message : t('cache.toast.move-failed'), 'error')
    } finally {
      if (mounted.current) setBusy(null)
    }
  }, [pushToast, refresh])

  const handleClear = useCallback(async () => {
    setBusy('clear')
    try {
      await window.reader.cache.clear()
      if (!mounted.current) return
      await refresh()
      pushToast(t('cache.toast.cleared'), 'success')
      setConfirmClear(false)
    } catch (error) {
      if (mounted.current) pushToast(error instanceof Error ? error.message : t('cache.toast.clear-failed'), 'error')
    } finally {
      if (mounted.current) setBusy(null)
    }
  }, [pushToast, refresh])

  if (loading) {
    return (
      <div data-testid="cache-section" className={embedded ? 'mt-4 border-t border-ink-100/70 pt-4' : 'mt-8'}>
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('cache.title')}</h2>
        <div className={embedded ? 'mt-2 animate-pulse' : 'mt-2 animate-pulse rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card'}>
          <div className="h-3 w-20 rounded-full bg-paper-200" />
          <div className="mt-3 h-6 w-full rounded-lg bg-paper-100" />
          <div className="mt-2 h-3 w-2/5 rounded-full bg-paper-100" />
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="cache-section"
      className={embedded ? 'mt-4 border-t border-ink-100/70 pt-4' : 'mt-8'}
    >
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">{t('cache.title')}</h2>
        <span className="text-[11px] text-ink-300">
          {info !== null ? t('cache.stat', { fileCount: info.fileCount, totalBytes: formatBytes(info.totalBytes) }) : ''}
        </span>
      </div>

      <div className={embedded ? '' : 'mt-2 rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm'}>
        {info === null ? (
          <p className="text-[12.5px] text-ink-400">{t('cache.read-failed')}</p>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <FolderIcon size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink-900">
                  <span className="truncate">{t('cache.dir')}</span>
                  <span className="shrink-0 rounded-full bg-paper-100 px-1.5 py-[1px] text-[10px] font-normal text-ink-500">
                    {SOURCE_LABEL[info.source]}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => void window.reader.system.openFolder(info.cacheDir).catch(() => undefined)}
                  title={t('cache.open-in-explorer', { cacheDir: info.cacheDir })}
                  className="mt-1 flex w-full items-center gap-2 break-all rounded-lg bg-paper-100/70 px-2.5 py-1.5 text-left font-mono text-[11px] leading-relaxed text-ink-700 transition-colors hover:bg-paper-100"
                >
                  <FolderIcon size={12} className="shrink-0 text-ink-400" />
                  <span className="min-w-0 flex-1">{truncateMiddle(info.cacheDir, 72)}</span>
                  <span className="shrink-0 text-[10.5px] text-ink-300">{t('common.open')}</span>
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-ink-400">
                  <p className="truncate" title={info.coversDir}>
                    {t('cache.covers-dir', { coversDir: truncateMiddle(info.coversDir, 26) })}</p>
                  <p className="truncate" title={info.remoteDir}>
                    {t('cache.remote-dir', { remoteDir: truncateMiddle(info.remoteDir, 22) })}</p>
                </div>
              </div>
            </div>

            {info.warning !== null ? (
              <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-soft px-3 py-2 text-[11.5px] leading-relaxed text-amber-DEFAULT">
                <InfoIcon size={12} className="mt-0.5 shrink-0" />
                {info.warning}
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleChoose()}
                disabled={busy !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderIcon size={13} />
                {busy === 'move' ? t('cache.moving') : t('cache.change-location')}
              </button>

              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={busy !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep disabled:cursor-not-allowed disabled:opacity-50"
              >
                <TrashIcon size={13} />
                {t('cache.clear')}</button>

              <button
                type="button"
                onClick={() => void refresh()}
                disabled={busy !== null}
                title={t('cache.refresh-usage')}
                aria-label={t('cache.refresh-usage-aria')}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-ink-900/[0.06] bg-surface/80 text-ink-400 transition-colors hover:bg-paper-100 hover:text-ink-700 disabled:opacity-50"
              >
                <RefreshIcon size={13} />
              </button>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-ink-300">
              {t('cache.desc')}</p>
          </>
        )}
      </div>

      <AnimatePresence>
        {confirmClear ? (
          <motion.div
            key="clear"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 backdrop-blur-[2px]"
            onClick={() => setConfirmClear(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[360px] rounded-xl3 border border-surface/70 bg-surface/95 p-5 shadow-lift backdrop-blur-xl"
            >
              <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">{t('cache.clear-title')}</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                {t('cache.clear-desc', { totalBytes: info !== null ? formatBytes(info.totalBytes) : '0 B' })}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  {t('common.cancel')}</button>
                <ShimmerButton tone="dark" size="sm" onClick={() => void handleClear()} disabled={busy !== null}>
                  {busy === 'clear' ? t('cache.clearing') : t('cache.confirm-clear')}
                </ShimmerButton>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {pendingMove !== null ? (
          <motion.div
            key="move"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 backdrop-blur-[2px]"
            onClick={() => setPendingMove(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[380px] rounded-xl3 border border-surface/70 bg-surface/95 p-5 shadow-lift backdrop-blur-xl"
            >
              <h3 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink-900">
                {pendingMove.ok ? (
                  <CheckIcon size={16} className="text-emerald-500" />
                ) : (
                  <InfoIcon size={16} className="text-amber-500" />
                )}
                {t('cache.moved-title-plain')}
              </h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                {t('cache.moved-desc', { copiedFiles: pendingMove.copiedFiles, copiedBytes: formatBytes(pendingMove.copiedBytes) })}</p>
              {pendingMove.warnings.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11.5px] leading-relaxed text-amber-DEFAULT">
                  {pendingMove.warnings.map((warning, index) => (
                    <li key={index}>· {warning}</li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-5 flex justify-end">
                <ShimmerButton tone="dark" size="sm" onClick={() => setPendingMove(null)}>
                  {t('common.got-it')}</ShimmerButton>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
