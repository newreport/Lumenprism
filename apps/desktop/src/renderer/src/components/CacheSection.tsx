import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { CacheInfo, CacheMoveResult } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { formatBytes, truncateMiddle } from '@/lib/format'
import { ShimmerButton } from './magic/ShimmerButton'
import { CheckIcon, FolderIcon, InfoIcon, RefreshIcon, TrashIcon } from './icons'

const EASE = [0.22, 1, 0.36, 1] as const

/** 缓存目录来源 → 徽标文案。 */
const SOURCE_LABEL: Record<CacheInfo['source'], string> = {
  env: '环境变量指定',
  settings: '自定义位置',
  default: '默认位置'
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
export function CacheSection(): JSX.Element {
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
      pushToast(error instanceof Error ? error.message : '读取缓存信息失败', 'error')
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
        pushToast(`缓存已搬到新位置（${result.copiedFiles} 个文件）`, 'success')
      } else {
        pushToast(`缓存已切换，但有警告：${result.warnings[0] ?? '部分文件可能没搬完'}`, 'info')
      }
    } catch (error) {
      if (mounted.current) pushToast(error instanceof Error ? error.message : '搬迁缓存失败', 'error')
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
      pushToast('缓存已清空，封面会在下次进书架时重新生成', 'success')
      setConfirmClear(false)
    } catch (error) {
      if (mounted.current) pushToast(error instanceof Error ? error.message : '清理缓存失败', 'error')
    } finally {
      if (mounted.current) setBusy(null)
    }
  }, [pushToast, refresh])

  if (loading) {
    return (
      <section className="mt-8">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          缓存
        </h2>
        <div className="mt-2 animate-pulse rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card">
          <div className="h-3 w-20 rounded-full bg-paper-200" />
          <div className="mt-3 h-6 w-full rounded-lg bg-paper-100" />
          <div className="mt-2 h-3 w-2/5 rounded-full bg-paper-100" />
        </div>
      </section>
    )
  }

  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">缓存</h2>
        <span className="text-[11px] text-ink-300">
          {info !== null ? `${info.fileCount} 个文件 · ${formatBytes(info.totalBytes)}` : ''}
        </span>
      </div>

      <div className="mt-2 rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
        {info === null ? (
          <p className="text-[12.5px] text-ink-400">缓存信息读取失败。</p>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <FolderIcon size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink-900">
                  <span className="truncate">缓存目录</span>
                  <span className="shrink-0 rounded-full bg-paper-100 px-1.5 py-[1px] text-[10px] font-normal text-ink-500">
                    {SOURCE_LABEL[info.source]}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => void window.reader.system.openFolder(info.cacheDir).catch(() => undefined)}
                  title={`在文件管理器中打开 ${info.cacheDir}`}
                  className="mt-1 flex w-full items-center gap-2 break-all rounded-lg bg-paper-100/70 px-2.5 py-1.5 text-left font-mono text-[11px] leading-relaxed text-ink-700 transition-colors hover:bg-paper-100"
                >
                  <FolderIcon size={12} className="shrink-0 text-ink-400" />
                  <span className="min-w-0 flex-1">{truncateMiddle(info.cacheDir, 72)}</span>
                  <span className="shrink-0 text-[10.5px] text-ink-300">打开</span>
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-ink-400">
                  <p className="truncate" title={info.coversDir}>
                    封面：{truncateMiddle(info.coversDir, 26)}
                  </p>
                  <p className="truncate" title={info.remoteDir}>
                    远程首页：{truncateMiddle(info.remoteDir, 22)}
                  </p>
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
                {busy === 'move' ? '搬迁中…' : '更换位置'}
              </button>

              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={busy !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep disabled:cursor-not-allowed disabled:opacity-50"
              >
                <TrashIcon size={13} />
                清理缓存
              </button>

              <button
                type="button"
                onClick={() => void refresh()}
                disabled={busy !== null}
                title="刷新占用"
                aria-label="刷新缓存占用"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-ink-900/[0.06] bg-surface/80 text-ink-400 transition-colors hover:bg-paper-100 hover:text-ink-700 disabled:opacity-50"
              >
                <RefreshIcon size={13} />
              </button>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-ink-300">
              缓存可以随时重建：封面与远程首页图删了，下次进书架会重新抽一遍。
              书库数据（书目、标签、合集、进度）不受影响。
            </p>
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
              <h3 className="text-[16px] font-semibold tracking-tight text-ink-900">清空缓存？</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                封面缩略图与远程源首页图会被删掉，腾出约{' '}
                {info !== null ? formatBytes(info.totalBytes) : '0 B'}。书库数据完全不受影响，
                下次进书架会重新生成封面。
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  取消
                </button>
                <ShimmerButton tone="dark" size="sm" onClick={() => void handleClear()} disabled={busy !== null}>
                  {busy === 'clear' ? '清理中…' : '确认清理'}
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
                缓存已搬到新位置
              </h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                复制了 {pendingMove.copiedFiles} 个文件（{formatBytes(pendingMove.copiedBytes)}）。
                旧目录里的副本还在，确认新位置没问题后可以手动删掉。
              </p>
              {pendingMove.warnings.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11.5px] leading-relaxed text-amber-DEFAULT">
                  {pendingMove.warnings.map((warning, index) => (
                    <li key={index}>· {warning}</li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-5 flex justify-end">
                <ShimmerButton tone="dark" size="sm" onClick={() => setPendingMove(null)}>
                  知道了
                </ShimmerButton>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  )
}
