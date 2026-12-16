import { useCallback, useEffect, useState } from 'react'
import type { WebServerStatus } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { isWebMode } from '@/lib/webMode'
import { Button, SegmentedControl, TextField, Toggle } from '@/ui'
import { SettingsCard, SettingsCardTitle, SettingsDivider } from '@/features/settings/kit'
import { WebAccessDirectLink } from './WebAccessDirectLink'

/** 端口合法区间：1–65535。非法值就地报错，不静默吞掉、也不写进设置。 */
const PORT_MIN = 1
const PORT_MAX = 65535
/** 令牌默认掩码；用户点「显示」才露出来。固定 5 位，掩码也保持 5 个点。 */
const TOKEN_MASK = '•••••'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 局域网访问：在本机起一个网页服务，局域网里的浏览器拿令牌就能读写书库。
 *
 * 写法与 `OpdsSettingsSection` 的 OPDS 那组一致：本地 state 存主进程返回的
 * status，挂载时 `status()` 拉一次，启停走 `start()` / `stop()`，可改项走
 * `updateSettings({...})`。端口与绑定地址在**运行中禁用** —— 改了要先停服务，
 * 否则点了没反应。
 */
export function WebAccessSettingsSection(): JSX.Element | null {
  const webServerEnabled = useAppStore((state) => state.webServerEnabled)
  const webPort = useAppStore((state) => state.webPort)
  const webBind = useAppStore((state) => state.webBind)
  const webAccessMode = useAppStore((state) => state.webAccessMode)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushToast = useAppStore((state) => state.pushToast)

  const [status, setStatus] = useState<WebServerStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [portDraft, setPortDraft] = useState(String(webPort))
  const [portError, setPortError] = useState<string | null>(null)
  const [tokenShown, setTokenShown] = useState(false)
  const [confirmRegenerate, setConfirmRegenerate] = useState(false)

  const refresh = useCallback(async () => {
    // 浏览器里不渲染这一段，也就不该去打一次桥里未必存在的通道。
    if (isWebMode()) return
    try {
      setStatus(await window.reader.webServer.status())
    } catch (error) {
      pushToast(messageOf(error), 'error')
    }
  }, [pushToast])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    setPortDraft(String(webPort))
    setPortError(null)
  }, [webPort])

  const running = status?.running === true

  function parsePort(value: string): number | null {
    const text = value.trim()
    if (text.length === 0) return null
    if (!/^\d+$/.test(text)) return null
    const parsed = Number(text)
    if (!Number.isInteger(parsed) || parsed < PORT_MIN || parsed > PORT_MAX) return null
    return parsed
  }

  function onPortChange(value: string): void {
    setPortDraft(value)
    setPortError(parsePort(value) === null ? t('settings.web.port-invalid', { min: PORT_MIN, max: PORT_MAX }) : null)
  }

  /** 失焦 / 回车才落盘：边敲边写会把 8、87、879 这种中间值全写进设置。 */
  function commitPort(): void {
    const parsed = parsePort(portDraft)
    if (parsed === null) {
      setPortError(t('settings.web.port-invalid', { min: PORT_MIN, max: PORT_MAX }))
      return
    }
    setPortError(null)
    if (parsed !== webPort) void updateSettings({ webPort: parsed })
  }

  async function applyEnabled(next: boolean): Promise<void> {
    setBusy(true)
    try {
      await updateSettings({ webServerEnabled: next })
      setStatus(next ? await window.reader.webServer.start() : await window.reader.webServer.stop())
    } catch (error) {
      pushToast(messageOf(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function applyRunning(next: boolean): Promise<void> {
    setBusy(true)
    try {
      if (next) await updateSettings({ webServerEnabled: true })
      setStatus(next ? await window.reader.webServer.start() : await window.reader.webServer.stop())
    } catch (error) {
      pushToast(messageOf(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function regenerateToken(): Promise<void> {
    setBusy(true)
    try {
      setStatus(await window.reader.webServer.regenerateToken())
      setConfirmRegenerate(false)
      pushToast(t('settings.web.token-regenerated'), 'success')
    } catch (error) {
      pushToast(messageOf(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      pushToast(t('settings.web.copied'), 'success')
    } catch {
      pushToast(t('settings.web.copy-failed'), 'error')
    }
  }

  // 浏览器里本来就是通过这个服务进来的，再去管它没有意义（桥也未必提供 webServer）。
  if (isWebMode()) {
    return (
      <SettingsCard testId="lan-access-section">
        <SettingsCardTitle
          title={t('settings.web.web-mode-title')}
          description={t('settings.web.web-mode')}
        />
      </SettingsCard>
    )
  }

  const token = status?.token ?? null
  const urls = status?.urls ?? []
  const bind = webBind

  return (
    <div className="space-y-4" data-testid="lan-access-section">
      <SettingsCard>
        <SettingsCardTitle
          title={t('settings.web.status-title')}
          description={t('settings.web.card-desc')}
          aside={
            <span className={cn('text-footnote', running ? 'text-green-deep' : 'text-ink-500')}>
              {status === null
                ? t('settings.web.status-unknown')
                : running
                  ? t('settings.web.running')
                  : t('settings.web.stopped')}
            </span>
          }
        />

        <div className="mt-4">
          <Toggle
            checked={webServerEnabled}
            onChange={(next) => void applyEnabled(next)}
            label={t('settings.web.enable')}
            description={t('settings.web.enable-hint')}
            disabled={busy}
            testId="web-access-toggle"
          />
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <TextField
            label={t('settings.web.port')}
            value={portDraft}
            inputMode="numeric"
            disabled={running || busy}
            error={portError ?? undefined}
            hint={running ? t('settings.web.stop-first') : t('settings.web.port-hint', { min: PORT_MIN, max: PORT_MAX })}
            onChange={onPortChange}
            onBlur={commitPort}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitPort()
            }}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-footnote font-semibold text-ink-700">{t('settings.web.bind')}</span>
            <SegmentedControl
              value={bind}
              label={t('settings.web.bind')}
              size="sm"
              testId="web-access-bind"
              options={[
                { value: '127.0.0.1', label: t('settings.web.bind-local'), disabled: running || busy },
                { value: '0.0.0.0', label: t('settings.web.bind-lan'), disabled: running || busy }
              ]}
              onChange={(value) => void updateSettings({ webBind: value as '127.0.0.1' | '0.0.0.0' })}
            />
          </div>
        </div>

        {bind === '0.0.0.0' ? (
          <p
            data-testid="web-access-risk"
            className="mt-3 rounded-sub border-2 border-ink-900 bg-amber-soft px-3 py-2 text-footnote leading-relaxed text-ink-900"
          >
            {t('settings.web.risk')}
          </p>
        ) : (
          <p className="mt-3 text-footnote leading-relaxed text-ink-500">{t('settings.web.bind-hint')}</p>
        )}

        <div className="mt-4">
          <span className="text-footnote font-semibold text-ink-700">{t('settings.web.access-mode')}</span>
          <SegmentedControl
            value={webAccessMode}
            label={t('settings.web.access-mode')}
            size="sm"
            testId="web-access-mode"
            className="mt-1.5"
            options={[
              { value: 'full', label: t('settings.web.access-full') },
              { value: 'readonly', label: t('settings.web.access-readonly') }
            ]}
            onChange={(value) =>
              void updateSettings({ webAccessMode: value as 'full' | 'readonly' })
            }
          />
          <p className="mt-1.5 text-footnote leading-relaxed text-ink-500">
            {webAccessMode === 'readonly'
              ? t('settings.web.access-readonly-hint')
              : t('settings.web.access-full-hint')}
          </p>
        </div>

        <SettingsDivider />

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={busy || running}
            onClick={() => void applyRunning(true)}
            data-testid="web-access-start"
          >
            {t('settings.web.start')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || !running}
            onClick={() => void applyRunning(false)}
            data-testid="web-access-stop"
          >
            {t('settings.web.stop')}
          </Button>
        </div>

        {urls.length > 0 ? (
          <div className="mt-4">
            <p className="text-footnote font-semibold text-ink-700">{t('settings.web.urls')}</p>
            <ul className="mt-1.5 space-y-1.5">
              {urls.map((url) => (
                <li key={url} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 break-all font-mono text-footnote text-ink-700">{url}</span>
                  <Button variant="quiet" size="sm" icon="copy" onClick={() => void copy(url)}>
                    {t('common.copy')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="mt-4">
          <p className="text-footnote font-semibold text-ink-700">{t('settings.web.token')}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span data-testid="web-access-token" className="min-w-0 break-all font-mono text-footnote text-ink-700">
              {token === null ? t('settings.web.token-missing') : tokenShown ? token : TOKEN_MASK}
            </span>
            <Button
              variant="quiet"
              size="sm"
              disabled={token === null}
              onClick={() => setTokenShown((current) => !current)}
            >
              {tokenShown ? t('settings.web.token-hide') : t('settings.web.token-show')}
            </Button>
            <Button
              variant="quiet"
              size="sm"
              icon="copy"
              disabled={token === null}
              onClick={() => {
                if (token !== null) void copy(token)
              }}
            >
              {t('common.copy')}
            </Button>
            {confirmRegenerate ? (
              <>
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void regenerateToken()}>
                  {t('settings.web.token-regenerate-confirm')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirmRegenerate(false)}>
                  {t('settings.web.token-regenerate-cancel')}
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" icon="refresh" disabled={busy} onClick={() => setConfirmRegenerate(true)}>
                {t('settings.web.token-regenerate')}
              </Button>
            )}
          </div>
          <p className="mt-1 text-footnote leading-relaxed text-ink-500">
            {t('settings.web.token-format')}
          </p>
          <p className="mt-1 text-footnote leading-relaxed text-ink-500">{t('settings.web.token-regenerate-hint')}</p>
        </div>

        <WebAccessDirectLink urls={urls} token={token} revealed={tokenShown} onCopy={copy} />

        {status?.lastError != null ? (
          <p data-testid="web-access-error" className="mt-3 text-footnote leading-relaxed text-rose-deep">
            {status.lastError}
          </p>
        ) : null}
      </SettingsCard>
    </div>
  )
}
