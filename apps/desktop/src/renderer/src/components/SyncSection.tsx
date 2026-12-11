import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { SyncStatus } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatSyncTime } from './ReadingStatsDialog'

const INTERVALS = [0, 5, 15, 30, 60, 120] as const

/**
 * 设置页「跨设备同步」卡片。
 *
 * 只负责表单与状态展示；真正的合并在主进程（syncService），
 * 密码也只经 `sync.saveCredential` 进系统安全存储 —— 它不回读、不显示、
 * 不进设置表，换机器时要求重新输一次是刻意设计。
 */
export function SyncSection(): JSX.Element {
  const settings = useAppStore((state) => state)
  const updateSettings = useAppStore((state) => state.updateSettings)

  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [url, setUrl] = useState(settings.syncUrl)
  const [dir, setDir] = useState(settings.syncDir)
  const [user, setUser] = useState(settings.syncUser)
  const [deviceName, setDeviceName] = useState(settings.syncDeviceName)
  const [interval, setIntervalMinutes] = useState(settings.syncIntervalMinutes)
  const [enabled, setEnabled] = useState(settings.syncEnabled)
  const [onStart, setOnStart] = useState(settings.syncOnStart)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'run' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await window.reader.sync.status())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  // 主进程里的设置被别处改过（例如同步合并了偏好）时，表单跟着回填
  useEffect(() => {
    setUrl(settings.syncUrl)
    setDir(settings.syncDir)
    setUser(settings.syncUser)
    setDeviceName(settings.syncDeviceName)
    setIntervalMinutes(settings.syncIntervalMinutes)
    setEnabled(settings.syncEnabled)
    setOnStart(settings.syncOnStart)
  }, [
    settings.syncUrl,
    settings.syncDir,
    settings.syncUser,
    settings.syncDeviceName,
    settings.syncIntervalMinutes,
    settings.syncEnabled,
    settings.syncOnStart
  ])

  const dirty = useMemo(
    () =>
      url !== settings.syncUrl ||
      dir !== settings.syncDir ||
      user !== settings.syncUser ||
      deviceName !== settings.syncDeviceName ||
      interval !== settings.syncIntervalMinutes ||
      enabled !== settings.syncEnabled ||
      onStart !== settings.syncOnStart ||
      password.length > 0,
    [
      url,
      dir,
      user,
      deviceName,
      interval,
      enabled,
      onStart,
      password,
      settings.syncUrl,
      settings.syncDir,
      settings.syncUser,
      settings.syncDeviceName,
      settings.syncIntervalMinutes,
      settings.syncEnabled,
      settings.syncOnStart
    ]
  )

  async function save(): Promise<boolean> {
    setBusy('save')
    setError(null)
    setMessage(null)
    try {
      await updateSettings({
        syncUrl: url.trim(),
        syncDir: dir.trim(),
        syncUser: user.trim(),
        syncDeviceName: deviceName.trim(),
        syncIntervalMinutes: interval,
        syncEnabled: enabled,
        syncOnStart: onStart
      })
      if (password.length > 0) {
        setStatus(await window.reader.sync.saveCredential(password))
        setPassword('')
      }
      await refreshStatus()
      setMessage(t('sync.saved'))
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      return false
    } finally {
      setBusy(null)
    }
  }

  async function test(): Promise<void> {
    setBusy('test')
    setError(null)
    setMessage(null)
    try {
      if (dirty && !(await save())) return
      setBusy('test')
      const result = await window.reader.sync.test()
      if (result.ok) setMessage(t('sync.test-ok', { ms: result.elapsedMs }))
      else setError(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(null)
      void refreshStatus()
    }
  }

  async function run(): Promise<void> {
    setBusy('run')
    setError(null)
    setMessage(null)
    try {
      if (dirty && !(await save())) return
      setBusy('run')
      const result = await window.reader.sync.run()
      setMessage(result.message)
      setStatus(await window.reader.sync.status())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      void refreshStatus()
    } finally {
      setBusy(null)
    }
  }

  const counts = status?.local

  return (
    <section className="mt-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-title-3 font-semibold tracking-tight text-ink-900">
            {t('sync.section.title')}
          </h2>
          <p className="mt-1 text-caption leading-relaxed text-ink-400">{t('sync.section.desc')}</p>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full px-2 py-0.5 text-caption',
            status?.configured
              ? 'bg-emerald-50 text-emerald-600'
              : 'bg-ink-900/[0.05] text-ink-400'
          )}
        >
          {status?.configured ? t('sync.state.configured') : t('sync.state.unconfigured')}
        </span>
      </div>

      <div className="mt-3 rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard ">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('sync.field.url')} hint={t('sync.field.url-hint')}>
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://dav.example.com/remote.php/dav/files/me"
              spellCheck={false}
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 font-mono text-caption text-ink-800 outline-none transition-colors focus:border-accent/50"
            />
          </Field>
          <Field label={t('sync.field.dir')} hint={t('sync.field.dir-hint')}>
            <input
              value={dir}
              onChange={(event) => setDir(event.target.value)}
              placeholder="Lumenprism"
              spellCheck={false}
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 font-mono text-caption text-ink-800 outline-none transition-colors focus:border-accent/50"
            />
          </Field>
          <Field label={t('sync.field.user')}>
            <input
              value={user}
              onChange={(event) => setUser(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-footnote text-ink-800 outline-none transition-colors focus:border-accent/50"
            />
          </Field>
          <Field
            label={t('sync.field.password')}
            hint={status?.hasCredential ? t('sync.field.password-saved') : undefined}
          >
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={status?.hasCredential ? '••••••••' : ''}
              autoComplete="new-password"
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-footnote text-ink-800 outline-none transition-colors focus:border-accent/50"
            />
          </Field>
          <Field label={t('sync.field.device')} hint={t('sync.field.device-hint')}>
            <input
              value={deviceName}
              onChange={(event) => setDeviceName(event.target.value)}
              placeholder={status?.deviceName ?? ''}
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-footnote text-ink-800 outline-none transition-colors focus:border-accent/50"
            />
          </Field>
          <Field label={t('sync.field.interval')}>
            <select
              value={interval}
              onChange={(event) => setIntervalMinutes(Number(event.target.value))}
              className="w-full rounded-control border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-footnote text-ink-800 outline-none transition-colors focus:border-accent/50"
            >
              {INTERVALS.map((value) => (
                <option key={value} value={value}>
                  {value === 0 ? t('sync.interval.manual') : t('sync.interval.minutes', { minutes: value })}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            label={t('sync.toggle.enabled')}
            hint={t('sync.toggle.enabled-hint')}
          />
          <Toggle
            checked={onStart}
            onChange={setOnStart}
            label={t('sync.toggle.on-start')}
            hint={t('sync.toggle.on-start-hint')}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy !== null || !dirty}
            className="h-8 rounded-control bg-accent px-3.5 text-footnote font-semibold text-accent-contrast shadow-hard-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === 'save' ? t('sync.saving') : t('sync.save')}
          </button>
          <button
            type="button"
            onClick={() => void test()}
            disabled={busy !== null}
            className="h-8 rounded-control border border-ink-900/[0.08] px-3.5 text-footnote font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
          >
            {busy === 'test' ? t('sync.testing') : t('sync.test')}
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy !== null}
            className="h-8 rounded-control border border-ink-900/[0.08] px-3.5 text-footnote font-medium text-ink-700 transition-colors hover:bg-paper-100 disabled:opacity-50"
          >
            {busy === 'run' ? t('sync.running') : t('sync.run')}
          </button>
          <span className="ml-auto text-footnote text-ink-500">
            {t('sync.last', { time: formatSyncTime(status?.lastSyncAt ?? null) })}
          </span>
        </div>

        {message !== null ? (
          <p className="mt-2 text-caption leading-relaxed text-emerald-600">{message}</p>
        ) : null}
        {error !== null ? (
          <p className="mt-2 break-words text-caption leading-relaxed text-rose">{error}</p>
        ) : null}
        {status?.lastError ? (
          <p className="mt-2 break-words text-caption leading-relaxed text-amber-600">
            {t('sync.last-error', { message: status.lastError })}
          </p>
        ) : null}

        {counts !== undefined ? (
          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-ink-900/[0.05] pt-3 sm:grid-cols-5">
            <Count label={t('sync.count.books')} value={counts.books} />
            <Count label={t('sync.count.progress')} value={counts.progress} />
            <Count label={t('sync.count.bookmarks')} value={counts.bookmarks} />
            <Count label={t('sync.count.sessions')} value={counts.sessions} />
            <Count label={t('sync.count.settings')} value={counts.settings} />
          </div>
        ) : null}

        <p className="mt-3 text-footnote leading-relaxed text-ink-500">{t('sync.note')}</p>
      </div>
    </section>
  )
}

function Field(props: {
  label: string
  hint?: string
  children: ReactNode
}): JSX.Element {
  return (
    <label className="block">
      <span className="flex items-baseline gap-1.5">
        <span className="text-caption font-medium text-ink-600">{props.label}</span>
        {props.hint !== undefined ? (
          <span className="text-footnote text-ink-500">{props.hint}</span>
        ) : null}
      </span>
      <span className="mt-1 block">{props.children}</span>
    </label>
  )
}

function Toggle(props: {
  checked: boolean
  onChange(value: boolean): void
  label: string
  hint: string
}): JSX.Element {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 accent-accent"
      />
      <span>
        <span className="block text-caption font-medium text-ink-700">{props.label}</span>
        <span className="block text-footnote text-ink-500">{props.hint}</span>
      </span>
    </label>
  )
}

function Count({ label, value }: { label: string; value: number }): JSX.Element {
  return (
    <div>
      <p className="text-footnote text-ink-500">{label}</p>
      <p className="text-footnote font-medium tabular-nums text-ink-700">{value}</p>
    </div>
  )
}
