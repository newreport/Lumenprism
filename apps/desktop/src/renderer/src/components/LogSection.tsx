import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { ShimmerButton } from './magic/ShimmerButton'
import { LogIcon, RefreshIcon, TrashIcon, FolderIcon, XIcon } from './icons'
import { t } from '@/lib/i18n'

const EASE = [0.22, 1, 0.36, 1] as const
/** 一次拉多少行：500 行的 DOM 对一个 <pre> 来说不算什么，再多就是翻旧账了 */
const TAIL_LINES = 500
/** 自动刷新间隔：扫描 / 导入时能看到日志在往下走 */
const AUTO_REFRESH_MS = 2000

/** 一行日志的级别：`2026-11-30 08:51:27.123 I message` */
function levelOfLine(line: string): 'info' | 'warn' | 'error' | 'other' {
  const match = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} ([IWE]) /.exec(line)
  if (match === null) return 'other'
  return match[1] === 'E' ? 'error' : match[1] === 'W' ? 'warn' : 'info'
}

/**
 * 设置页 · 运行日志。
 *
 * 遇到「打不开 / 扫描卡住 / 闪退」时，用户能在这里直接看到主进程与界面两侧的日志，
 * 一键导出发给开发者。日志本体在 `<userData>/logs/main.log`（见 main/store/runtimeLog.ts）。
 */
export function LogSection(): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const [lines, setLines] = useState<string[] | null>(null)
  const [busy, setBusy] = useState<'export' | 'clear' | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [warningsOnly, setWarningsOnly] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [logDir, setLogDir] = useState('')
  const boxRef = useRef<HTMLDivElement | null>(null)
  const stickToBottom = useRef(true)
  /** 日志区是否在视口内：设置叶子「只挂不卸」，滚走后不该继续轮询 */
  const inView = useRef(true)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.reader.logs.tail(TAIL_LINES)
      setLines(next)
      if (stickToBottom.current && boxRef.current !== null) {
        boxRef.current.scrollTop = boxRef.current.scrollHeight
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('logs.toast.read-failed'), 'error')
    }
  }, [pushToast])

  useEffect(() => {
    void refresh()
    void window.reader.logs
      .dir()
      .then(setLogDir)
      .catch(() => undefined)
    if (!autoRefresh) return
    const box = boxRef.current
    const observer =
      box === null
        ? null
        : new IntersectionObserver((entries) => {
            inView.current = entries[0]?.isIntersecting ?? true
          })
    if (observer !== null && box !== null) observer.observe(box)
    const timer = window.setInterval(() => {
      // 页面在后台或日志区已滚出视口时跳过这一次轮询
      if (document.visibilityState === 'hidden' || !inView.current) return
      void refresh()
    }, AUTO_REFRESH_MS)
    return () => {
      window.clearInterval(timer)
      observer?.disconnect()
    }
  }, [autoRefresh, refresh])

  const handleExport = useCallback(async (): Promise<void> => {
    setBusy('export')
    try {
      const saved = await window.reader.logs.exportToFile()
      if (saved !== null) pushToast(t('logs.toast.exported', { saved: saved }), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('logs.toast.export-failed'), 'error')
    } finally {
      setBusy(null)
    }
  }, [pushToast])

  const handleClear = useCallback(async (): Promise<void> => {
    setBusy('clear')
    try {
      await window.reader.logs.clear()
      await refresh()
      pushToast(t('logs.toast.cleared'), 'success')
      setConfirmClear(false)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('logs.toast.clear-failed'), 'error')
    } finally {
      setBusy(null)
    }
  }, [pushToast, refresh])

  const shown = lines === null ? null : warningsOnly ? lines.filter((line) => levelOfLine(line) === 'error' || levelOfLine(line) === 'warn') : lines
  const warningCount = lines?.filter((line) => levelOfLine(line) !== 'info' && levelOfLine(line) !== 'other').length ?? 0

  return (
    <section className="mt-8" data-testid="log-section">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">{t('logs.title')}</h2>
        <span className="text-[11px] text-ink-300" data-testid="log-summary">
          {lines === null ? t('logs.reading') : t('logs.summary-lines', { lineCount: lines.length, warningCount: warningCount > 0 ? t('logs.warning-suffix', { count: warningCount }) : '' })}
        </span>
      </div>

      <div className="mt-2 rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <LogIcon size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium text-ink-900">{t('logs.subtitle')}</p>
            <button
              type="button"
              data-testid="log-open-dir"
              onClick={() => void window.reader.system.openFolder(logDir).catch(() => undefined)}
              title={logDir === '' ? t('logs.dir') : t('logs.open-in-explorer', { logDir: logDir })}
              className="mt-1 flex w-full items-center gap-2 break-all rounded-lg bg-paper-100/70 px-2.5 py-1.5 text-left font-mono text-[11px] leading-relaxed text-ink-700 transition-colors hover:bg-paper-100"
            >
              <FolderIcon size={12} className="shrink-0 text-ink-400" />
              <span className="min-w-0 flex-1 truncate">{logDir === '' ? t('logs.dir') : logDir}</span>
              <span className="shrink-0 text-[10.5px] text-ink-300">{t('common.open')}</span>
            </button>
          </div>
        </div>

        <div
          ref={boxRef}
          onScroll={() => {
            const node = boxRef.current
            if (node === null) return
            stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
          }}
          data-testid="log-lines"
          className="mt-3 h-[280px] overflow-auto rounded-lg border border-ink-900/[0.06] bg-paper-100/50 p-3 font-mono text-[11px] leading-[1.65] text-ink-700"
        >
          {shown === null ? (
            <p className="animate-pulse text-ink-300">{t('logs.loading')}</p>
          ) : shown.length === 0 ? (
            <p className="text-ink-300">{warningsOnly ? t('logs.no-warnings') : t('logs.empty')}</p>
          ) : (
            shown.map((line, index) => (
              <p
                key={index}
                className={cn(
                  'whitespace-pre-wrap break-all',
                  levelOfLine(line) === 'error' && 'text-rose-600',
                  levelOfLine(line) === 'warn' && 'text-amber-600'
                )}
              >
                {line}
              </p>
            ))
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="log-refresh"
            onClick={() => void refresh()}
            disabled={busy !== null}
            className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
          >
            <RefreshIcon size={13} />
            {t('common.refresh')}</button>
          <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] text-ink-700">
            <input
              type="checkbox"
              data-testid="log-auto-refresh"
              checked={autoRefresh}
              onChange={(event) => setAutoRefresh(event.target.checked)}
              className="accent-[rgb(var(--accent))]"
            />
            {t('logs.auto-refresh')}</label>
          <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] text-ink-700">
            <input
              type="checkbox"
              data-testid="log-warnings-only"
              checked={warningsOnly}
              onChange={(event) => setWarningsOnly(event.target.checked)}
              className="accent-[rgb(var(--accent))]"
            />
            {t('logs.only-warnings')}</label>
          <button
            type="button"
            data-testid="log-export"
            onClick={() => void handleExport()}
            disabled={busy !== null}
            className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
          >
            {busy === 'export' ? t('logs.exporting') : t('logs.export')}
          </button>
          <button
            type="button"
            data-testid="log-clear"
            onClick={() => setConfirmClear(true)}
            disabled={busy !== null}
            className="flex h-8 items-center gap-1.5 rounded-full border border-ink-900/[0.06] bg-surface/80 px-3 text-[12px] font-medium text-ink-500 transition-colors hover:bg-rose-soft hover:text-rose-deep disabled:opacity-50"
          >
            <TrashIcon size={13} />
            {t('common.clear')}</button>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-ink-300">
          {t('logs.desc')}</p>
      </div>

      <AnimatePresence>
        {confirmClear ? (
          <motion.div
            key="clear-log"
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
              <h3 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink-900">
                <XIcon size={16} className="text-ink-400" />
                {t('logs.clear-title')}</h3>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">
                {t('logs.clear-desc')}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-9 rounded-full px-4 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900"
                >
                  {t('common.cancel')}</button>
                <ShimmerButton tone="dark" size="sm" onClick={() => void handleClear()} disabled={busy !== null}>
                  {busy === 'clear' ? t('logs.clearing') : t('logs.confirm-clear')}
                </ShimmerButton>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  )
}
