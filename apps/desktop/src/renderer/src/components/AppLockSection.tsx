/**
 * 设置 → 数据 → 应用锁（B7-T53）。
 *
 * 放在数据栏末尾：它保护的是「这台机器上的界面访问」，和备份/同步同属数据安全，
 * 不额外拆第六个 dock 栏目。PIN 只写不读，卡片只拿得到状态。
 */

import { useEffect, useState } from 'react'
import type { AppLockStatus } from '../../../shared/ipc'
import { LockIcon } from './icons'
import { t } from '@/lib/i18n'
import { ipcErrorMessage } from '@/lib/ipcError'
import { cn } from '@/lib/cn'

const INPUT_CLASS =
  'h-9 w-full rounded-control border-2 border-ink-900 bg-surface px-2.5 text-footnote text-ink-900 outline-none transition-colors placeholder:text-ink-500 focus:border-accent'

export function AppLockSection(): JSX.Element {
  const [status, setStatus] = useState<AppLockStatus | null>(null)
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refresh(): Promise<void> {
    try {
      setStatus(await window.reader.appLock.status())
    } catch {
      setStatus(null)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  function clearInputs(): void {
    setPin('')
    setConfirm('')
    setCurrent('')
  }

  function validatePair(): boolean {
    if (!/^[0-9]{4,8}$/.test(pin)) {
      setError(t('settings.app-lock.invalid'))
      return false
    }
    if (pin !== confirm) {
      setError(t('settings.app-lock.mismatch'))
      return false
    }
    return true
  }

  async function enable(): Promise<void> {
    if (!validatePair()) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      setStatus(await window.reader.appLock.setup(pin))
      clearInputs()
      setMessage(t('settings.app-lock.enabled-toast'))
    } catch (reason) {
      setError(ipcErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function change(): Promise<void> {
    if (!validatePair()) return
    if (current.length === 0) {
      setError(t('settings.app-lock.current-required'))
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      setStatus(await window.reader.appLock.change(current, pin))
      clearInputs()
      setMessage(t('settings.app-lock.changed-toast'))
    } catch (reason) {
      setError(ipcErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function disable(): Promise<void> {
    if (current.length === 0) {
      setError(t('settings.app-lock.current-required'))
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      setStatus(await window.reader.appLock.disable(current))
      clearInputs()
      setMessage(t('settings.app-lock.disabled-toast'))
    } catch (reason) {
      setError(ipcErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function lockNow(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await window.reader.appLock.lock()
      // 刷新页面让 App 重新读一次锁定状态；不会丢盘上数据，只丢未提交的界面状态。
      window.location.reload()
    } catch (reason) {
      setError(ipcErrorMessage(reason))
      setBusy(false)
    }
  }

  const enabled = status?.enabled === true
  const needsSetup = status?.needsSetup === true

  return (
    <div className="space-y-2">
      <div
        data-testid="app-lock-card"
        className="rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard "
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 text-ink-400">
              <LockIcon size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-callout font-semibold tracking-tight text-ink-900">
                {t('settings.app-lock.title')}
              </p>
              <p className="mt-1 text-caption leading-relaxed text-ink-500">
                {t('settings.app-lock.desc')}
              </p>
            </div>
          </div>
          <span
            data-testid="app-lock-status"
            data-enabled={enabled ? 'true' : 'false'}
            className={cn('shrink-0 text-caption', enabled ? 'text-emerald-600' : 'text-ink-500')}
          >
            {enabled ? t('settings.app-lock.on') : t('settings.app-lock.off')}
          </span>
        </div>

        {needsSetup ? (
          <p className="mt-3 rounded-control bg-amber-soft/60 px-3 py-2 text-caption leading-relaxed text-amber-800">
            {t('settings.app-lock.needs-setup')}
          </p>
        ) : null}

        {enabled ? (
          <div className="mt-4 space-y-3">
            <label className="block text-caption text-ink-500">
              {t('settings.app-lock.current')}
              <input
                data-testid="app-lock-current"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={current}
                onChange={(event) => {
                  setCurrent(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))
                  setError(null)
                }}
                className={`mt-1 ${INPUT_CLASS}`}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-caption text-ink-500">
                {t('settings.app-lock.new')}
                <input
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
                  className={`mt-1 ${INPUT_CLASS}`}
                />
              </label>
              <label className="block text-caption text-ink-500">
                {t('settings.app-lock.confirm')}
                <input
                  data-testid="app-lock-confirm"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))
                    setError(null)
                  }}
                  className={`mt-1 ${INPUT_CLASS}`}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="app-lock-change"
                data-lp-btn="secondary"
                disabled={busy}
                onClick={() => void change()}
                className="lp-btn--secondary h-8 rounded-control bg-ink-900 px-3 text-caption font-medium text-accent-contrast transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {t('settings.app-lock.change')}
              </button>
              <button
                type="button"
                data-testid="app-lock-disable"
                data-lp-btn="secondary"
                disabled={busy}
                onClick={() => void disable()}
                className="lp-btn--secondary h-8 rounded-control border border-rose-200 px-3 text-caption font-medium text-rose-600 transition-colors hover:bg-rose-soft disabled:opacity-40"
              >
                {t('settings.app-lock.disable')}
              </button>
              <button
                type="button"
                data-testid="app-lock-lock-now"
                data-lp-btn="secondary"
                disabled={busy}
                onClick={() => void lockNow()}
                className="lp-btn--secondary ml-auto h-8 rounded-control bg-paper-100 px-3 text-caption font-medium text-ink-700 transition-colors hover:bg-paper-200 disabled:opacity-40"
              >
                {t('settings.app-lock.lock-now')}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-caption text-ink-500">
                {t('settings.app-lock.pin')}
                <input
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
                  placeholder={t('settings.app-lock.pin-placeholder')}
                  className={`mt-1 ${INPUT_CLASS}`}
                />
              </label>
              <label className="block text-caption text-ink-500">
                {t('settings.app-lock.confirm')}
                <input
                  data-testid="app-lock-confirm"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))
                    setError(null)
                  }}
                  placeholder={t('settings.app-lock.pin-placeholder')}
                  className={`mt-1 ${INPUT_CLASS}`}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="app-lock-enable"
                data-lp-btn="primary"
                disabled={busy}
                onClick={() => void enable()}
                className="lp-btn--primary h-8 rounded-control bg-ink-900 px-3 text-caption font-medium text-accent-contrast transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {t('settings.app-lock.enable')}
              </button>
              <span className="text-footnote leading-relaxed text-ink-500">
                {t('settings.app-lock.hint')}
              </span>
            </div>
          </div>
        )}

        <div className="mt-3 min-h-[18px]" aria-live="polite">
          {error !== null ? (
            <p data-testid="app-lock-error" className="text-caption text-rose-600">
              {error}
            </p>
          ) : message !== null ? (
            <p data-testid="app-lock-message" className="text-caption text-emerald-600">
              {message}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
