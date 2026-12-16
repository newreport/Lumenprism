import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { CacheInfo, CacheMoveResult } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { formatBytes, truncateMiddle } from '@/lib/format'
import { useWhenVisible } from '@/lib/useWhenVisible'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { cn } from '@/lib/cn'
import { Button } from '@/ui'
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
  const [refreshing, setRefreshing] = useState(false)
  const [flash, setFlash] = useState(false)
  const touch = useTouchLayout()
  const [confirmClear, setConfirmClear] = useState(false)
  const [pendingMove, setPendingMove] = useState<CacheMoveResult | null>(null)
  const mounted = useRef(true)
  // 缓存扫描延迟到叶子首次滚进视口；loading 骨架与正式内容共用同一个根节点。
  const { ref: sectionRef, visible } = useWhenVisible<HTMLDivElement>()

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const next = await window.reader.cache.info()
      if (!mounted.current) return false
      setInfo(next)
      return true
    } catch (error) {
      if (!mounted.current) return false
      pushToast(error instanceof Error ? error.message : t('cache.toast.read-failed'), 'error')
      return false
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [pushToast])

  /*
   * 第十四批：刷新缓存占用按钮**确认有效**（cache:info → cacheInfoOf() 重新扫盘），
   * 所以保留并补三件反馈：点击态 loading、数字 600ms 高亮、成功 toast。
   */
  const handleRefreshUsage = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    const ok = await refresh()
    if (mounted.current) {
      setRefreshing(false)
      if (ok) {
        setFlash(true)
        pushToast(t('cache.toast.refreshed'), 'success')
      }
    }
  }, [pushToast, refresh, refreshing])

  useEffect(() => {
    if (!flash) return undefined
    const timer = window.setTimeout(() => setFlash(false), 600)
    return () => window.clearTimeout(timer)
  }, [flash])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // 首次可见才发缓存统计；之后手动刷新 / 移动 / 清理仍直接调 refresh。
  useEffect(() => {
    if (!visible) return
    void refresh()
  }, [visible, refresh])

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
      <div ref={sectionRef} data-testid="cache-section" className={embedded ? 'mt-4 border-t-2 border-dashed border-dash pt-4' : ''}>
        <div className={embedded ? 'mt-2 animate-pulse' : 'animate-pulse rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard '}>
          <div className="h-3 w-20 rounded-full bg-paper-200" />
          <div className="mt-3 h-6 w-full rounded-control bg-paper-100" />
          <div className="mt-2 h-3 w-2/5 rounded-full bg-paper-100" />
        </div>
      </div>
    )
  }

  return (
    <div
      ref={sectionRef}
      data-testid="cache-section"
      className={embedded ? 'mt-4 border-t-2 border-dashed border-dash pt-4' : ''}
    >
      <div className="flex justify-end px-1">
        <span
          className={cn('text-footnote text-ink-500', flash && 'lp-m-value-flash')}
          data-testid="cache-stat"
          data-flash={flash ? '1' : '0'}
        >
          {info !== null ? t('cache.stat', { fileCount: info.fileCount, totalBytes: formatBytes(info.totalBytes) }) : ''}
        </span>
      </div>

      <div className={embedded ? '' : 'mt-2 rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard '}>
        {info === null ? (
          <p className="text-footnote text-ink-400">{t('cache.read-failed')}</p>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sub bg-accent-soft text-accent">
                <FolderIcon size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-callout font-medium text-ink-900">
                  <span className="truncate">{t('cache.dir')}</span>
                  <span className="shrink-0 rounded-full bg-paper-100 px-1.5 py-[1px] text-caption font-normal text-ink-500">
                    {SOURCE_LABEL[info.source]}
                  </span>
                </p>
                {touch ? (
                  /* 第十四批：手机按行 —— 完整路径一行（不截断），打开整宽一行。 */
                  <>
                    <p className="lp-m-row-value" data-testid="storage-cache-path" data-lp-path-value>
                      {info.cacheDir}
                    </p>
                    <p className="lp-m-row-value text-ink-500" data-testid="storage-cache-covers">
                      {info.coversDir}
                    </p>
                    <p className="lp-m-row-value text-ink-500" data-testid="storage-cache-remote">
                      {info.remoteDir}
                    </p>
                    <button
                      type="button"
                      onClick={() => void window.reader.system.openFolder(info.cacheDir).catch(() => undefined)}
                      className="lp-m-row-button lp-tap"
                      data-testid="storage-cache-open"
                    >
                      <FolderIcon size={14} />
                      {t('data.open-folder')}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void window.reader.system.openFolder(info.cacheDir).catch(() => undefined)}
                      title={t('cache.open-in-explorer', { cacheDir: info.cacheDir })}
                      className="mt-1 flex w-full items-center gap-2 break-all rounded-control bg-cream px-2.5 py-1.5 text-left font-mono text-caption leading-relaxed text-ink-700 transition-colors hover:bg-paper-100"
                    >
                      <FolderIcon size={12} className="shrink-0 text-ink-400" />
                      <span className="min-w-0 flex-1">{truncateMiddle(info.cacheDir, 72)}</span>
                      <span className="shrink-0 text-footnote text-ink-500">{t('common.open')}</span>
                    </button>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-footnote text-ink-500">
                      <p className="truncate" title={info.coversDir}>
                        {t('cache.covers-dir', { coversDir: truncateMiddle(info.coversDir, 26) })}</p>
                      <p className="truncate" title={info.remoteDir}>
                        {t('cache.remote-dir', { remoteDir: truncateMiddle(info.remoteDir, 22) })}</p>
                    </div>
                  </>
                )}
              </div>
            </div>

            {info.warning !== null ? (
              <p className="mt-3 flex items-start gap-1.5 rounded-control bg-amber-soft px-3 py-2 text-caption leading-relaxed text-amber">
                <InfoIcon size={12} className="mt-0.5 shrink-0" />
                {info.warning}
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleChoose()}
                disabled={busy !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border-2 border-ink-900 bg-surface px-3 text-footnote font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderIcon size={13} />
                {busy === 'move' ? t('cache.moving') : t('cache.change-location')}
              </button>

              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={busy !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border-2 border-ink-900 bg-surface px-3 text-footnote font-medium text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep disabled:cursor-not-allowed disabled:opacity-50"
              >
                <TrashIcon size={13} />
                {t('cache.clear')}</button>

              <button
                type="button"
                onClick={() => void handleRefreshUsage()}
                disabled={busy !== null || refreshing}
                data-testid="cache-refresh-usage"
                data-refreshing={refreshing ? '1' : '0'}
                title={t('cache.refresh-usage')}
                aria-label={t('cache.refresh-usage-aria')}
                className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-400 transition-colors hover:bg-paper-100 hover:text-ink-700 disabled:opacity-50"
              >
                <RefreshIcon size={13} className={refreshing ? 'animate-spin' : undefined} />
              </button>
            </div>

            <p className="mt-3 text-footnote leading-relaxed text-ink-500">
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 "
            onClick={() => setConfirmClear(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[360px] rounded-dialog border-2 border-ink-900 bg-surface p-card shadow-l3 "
            >
              <h3 className="text-title-2 font-semibold tracking-tight text-ink-900">{t('cache.clear-title')}</h3>
              <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                {t('cache.clear-desc', { totalBytes: info !== null ? formatBytes(info.totalBytes) : '0 B' })}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-9 rounded-full px-4 text-footnote font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  {t('common.cancel')}</button>
                <Button variant="secondary" size="sm" onClick={() => void handleClear()} disabled={busy !== null}>
                  {busy === 'clear' ? t('cache.clearing') : t('cache.confirm-clear')}
                </Button>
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 px-6 "
            onClick={() => setPendingMove(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-[380px] rounded-dialog border-2 border-ink-900 bg-surface p-card shadow-l3 "
            >
              <h3 className="flex items-center gap-2 text-title-2 font-semibold tracking-tight text-ink-900">
                {pendingMove.ok ? (
                  <CheckIcon size={16} className="text-emerald-500" />
                ) : (
                  <InfoIcon size={16} className="text-amber-500" />
                )}
                {t('cache.moved-title-plain')}
              </h3>
              <p className="mt-2 text-footnote leading-relaxed text-ink-500">
                {t('cache.moved-desc', { copiedFiles: pendingMove.copiedFiles, copiedBytes: formatBytes(pendingMove.copiedBytes) })}</p>
              {pendingMove.warnings.length > 0 ? (
                <ul className="mt-2 space-y-1 text-caption leading-relaxed text-amber">
                  {pendingMove.warnings.map((warning, index) => (
                    <li key={index}>· {warning}</li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-5 flex justify-end">
                <Button variant="secondary" size="sm" onClick={() => setPendingMove(null)}>
                  {t('common.got-it')}</Button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
