/**
 * 启动锁屏（B7-T53）。
 *
 * 只做一件事：在应用锁启用时挡住 UI，直到主进程校验 PIN 成功。
 * 它不是书库加密：数据仍在磁盘上，这一点在设置卡片和锁屏说明里都写明。
 */

import { useEffect, useRef, useState } from 'react'
import type { AppLockStatus } from '../../../shared/ipc'
import { LockIcon, PrismMark } from './icons'
import { t } from '@/lib/i18n'
import { isWebMode } from '@/lib/webMode'
import { ipcErrorMessage } from '@/lib/ipcError'

interface LockScreenProps {
  initialStatus: AppLockStatus
  onUnlocked: (status: AppLockStatus) => void
}

export function LockScreen({ initialStatus, onUnlocked }: LockScreenProps): JSX.Element {
  const [status, setStatus] = useState(initialStatus)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryMs, setRetryMs] = useState(initialStatus.retryAfterMs)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setRetryMs(status.retryAfterMs)
  }, [status.retryAfterMs])

  useEffect(() => {
    if (retryMs <= 0) return undefined
    const timer = window.setInterval(() => {
      setRetryMs((previous) => Math.max(0, previous - 500))
    }, 500)
    return () => window.clearInterval(timer)
  }, [retryMs])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  async function submit(): Promise<void> {
    if (busy || retryMs > 0 || pin.length < 4) return
    setBusy(true)
    setError(null)
    try {
      const next = await window.reader.appLock.unlock(pin)
      setStatus(next)
      setPin('')
      onUnlocked(next)
    } catch (reason) {
      setError(ipcErrorMessage(reason))
      setPin('')
      try {
        setStatus(await window.reader.appLock.status())
      } catch {
        // 状态读取失败不覆盖原错误；下一次提交还会再走主进程
      }
      inputRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const waitingSeconds = Math.ceil(retryMs / 1000)
  const disabled = busy || retryMs > 0 || pin.length < 4

  return (
    <div
      data-testid="app-lock-screen"
      className="grid h-full min-h-0 place-items-center bg-paper-50 px-6"
    >
      <div className="w-full max-w-[380px] rounded-card border-2 border-ink-900 bg-surface p-7 shadow-hard ">
        <div className="flex items-center gap-3">
          <PrismMark size={24} />
          <div>
            <h1 className="text-title-2 tracking-tight text-ink-900">{t('lock.title')}</h1>
            <p className="mt-0.5 text-caption text-ink-400">{t('lock.desc')}</p>
          </div>
        </div>

        <label className="mt-6 block text-caption font-medium text-ink-500">
          {t('lock.pin-label')}
          <div className="relative mt-1.5">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-300">
              <LockIcon size={17} />
            </span>
            <input
              ref={inputRef}
              data-testid="app-lock-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={pin}
              onChange={(event) => {
                setPin(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submit()
              }}
              placeholder={t('lock.pin-placeholder')}
              className="mt-1 h-11 w-full rounded-control border-2 border-ink-900 bg-surface px-3 text-center text-title-2 tracking-[0.4em] text-ink-900 outline-none transition-colors placeholder:text-footnote placeholder:tracking-normal placeholder:text-ink-300 focus:border-accent"
            />
          </div>
        </label>

        <div className="mt-2 min-h-[18px]" aria-live="polite">
          {retryMs > 0 ? (
            <p data-testid="app-lock-error" className="text-caption text-amber-700">
              {t('lock.wait', { seconds: waitingSeconds })}
            </p>
          ) : error !== null ? (
            <p data-testid="app-lock-error" className="text-caption text-rose-600">
              {error}
            </p>
          ) : status.remainingAttempts < 5 ? (
            <p className="text-caption text-ink-400">
              {t('lock.attempts', { count: status.remainingAttempts })}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          data-testid="app-lock-submit"
          disabled={disabled}
          onClick={() => void submit()}
          className="mt-3 h-10 w-full rounded-control border-2 border-ink-900 bg-ink-900 text-callout font-semibold text-accent-contrast shadow-hard-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
        >
          {busy ? t('lock.unlocking') : t('lock.unlock')}
        </button>

        {/* Web 模式没有窗口可关（关标签页由浏览器负责），入口整条不渲染。 */}
        {isWebMode() ? null : (
          <button
            type="button"
            onClick={() => window.reader.window.close()}
            className="mt-3 w-full rounded-control py-1.5 text-caption text-ink-400 transition-colors hover:text-ink-700"
          >
            {t('lock.quit')}
          </button>
        )}

        <p className="mt-4 border-t-2 border-dashed border-dash pt-3 text-caption leading-relaxed text-ink-300">
          {t('lock.note')}
        </p>
      </div>
    </div>
  )
}
