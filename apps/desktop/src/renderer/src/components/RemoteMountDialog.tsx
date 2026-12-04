import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  buildRemoteUri,
  normalizeRemoteAddress,
  parseRemoteAddress,
  remoteDefaultPort,
  type MountKind,
  type RemoteMountConfig,
  type RemoteProbeResult,
  type SourceRecord
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { canUseWindowsIdentity as canUseWindowsIdentityFor } from '@/lib/remoteForm'

interface RemoteMountDialogProps {
  onClose(): void
  /** 传入即为「编辑已有远程源」：协议锁定、凭据留空表示沿用已存凭据 */
  source?: SourceRecord
}

type Protocol = Extract<MountKind, 'smb' | 'ftp' | 'webdav'>

const PROTOCOLS: ReadonlyArray<{ key: Protocol; label: string; descKey: string }> = [
  { key: 'smb', label: 'SMB', descKey: 'remote.protocol.smb.desc' },
  { key: 'ftp', label: 'FTP', descKey: 'remote.protocol.ftp.desc' },
  { key: 'webdav', label: 'WebDAV', descKey: 'remote.protocol.webdav.desc' }
]

function protocolHint(protocol: Protocol): string {
  return t(`remote.hint.${protocol}`)
}

function hostPlaceholder(protocol: Protocol): string {
  if (protocol === 'smb') return '192.168.1.10 / 192.168.1.10/share'
  if (protocol === 'ftp') return '192.168.1.20'
  return '192.168.1.10'
}

function pathPlaceholder(protocol: Protocol): string {
  return t(`remote.path.placeholder.${protocol}`)
}

interface EditFields {
  protocol: Protocol
  host: string
  port: string
  share: string
  path: string
  label: string
  secure: boolean
}

const NO_EDIT: EditFields = {
  protocol: 'smb',
  host: '',
  port: '',
  share: '',
  path: '',
  label: '',
  secure: false
}

/** 把已挂载源的 URI 拆回表单字段，用户改哪一段就只改哪一段。 */
function editFieldsOf(source: SourceRecord | undefined): EditFields {
  if (source === undefined) return NO_EDIT
  const protocol = source.kind === 'local' ? 'smb' : source.kind
  try {
    const address = parseRemoteAddress(protocol, source.uri)
    return {
      protocol,
      host: address.host,
      port: address.port === null ? '' : String(address.port),
      share: address.share ?? '',
      path: address.path,
      label: source.label,
      secure: address.inferredSecure === true
    }
  } catch {
    return { ...NO_EDIT, protocol, label: source.label }
  }
}

const FIELD_CLASS =
  'mt-1 h-9 w-full rounded-lg border border-ink-900/[0.10] bg-surface px-3 text-[13px] text-ink-900 outline-none transition-[border-color,box-shadow] placeholder:text-ink-300 focus:border-accent/60 focus:ring-4 focus:ring-accent/10 disabled:bg-ink-900/[0.04] disabled:text-ink-400'

const LABEL_CLASS = 'text-[12px] font-medium text-ink-500'

const HINT_CLASS = 'mt-1 block text-[11px] leading-relaxed text-ink-400'

const SECTION_CLASS =
  'text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-300'

export function RemoteMountDialog({ onClose, source }: RemoteMountDialogProps): JSX.Element {
  const mountRemote = useAppStore((state) => state.mountRemote)
  const updateRemote = useAppStore((state) => state.updateRemote)
  const testRemote = useAppStore((state) => state.testRemote)

  const initial = editFieldsOf(source)
  const editing = source !== undefined

  const [protocol, setProtocol] = useState<Protocol>(initial.protocol)
  const [host, setHost] = useState(initial.host)
  const [port, setPort] = useState(initial.port)
  const [share, setShare] = useState(initial.share)
  const [remotePath, setRemotePath] = useState(initial.path)
  const [label, setLabel] = useState(initial.label)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [domain, setDomain] = useState('')
  const [secure, setSecure] = useState(initial.secure)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<RemoteProbeResult | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const isWindows = /Windows/i.test(navigator.userAgent)
  const [windowsIdentity, setWindowsIdentity] = useState(isWindows && !editing)

  /**
   * 端口可能写在两个地方：单独的端口框，或者直接粘在地址里
   * （`192.168.1.10:4445/share`，很常见的粘贴习惯）。
   * 判定口径收到 `lib/remoteForm`，由 `verify:mount` 直接钉。
   */
  const canUseWindowsIdentity = canUseWindowsIdentityFor(protocol, isWindows, port, host)
  const usesWindowsIdentity = canUseWindowsIdentity && windowsIdentity

  /**
   * 把表单字段变成一份规范配置。
   *
   * 地址字符串由 core 生成，界面只展示结果；不再让用户手拼
   * `smb://主机/共享/路径`（这正是之前把共享名填成完整路径的根因）。
   */
  const buildConfig = useCallback((): RemoteMountConfig => {
    const effectiveSecure = protocol === 'smb' ? false : secure
    const address = normalizeRemoteAddress(protocol, {
      host,
      port: port.trim().length > 0 ? Number(port.trim()) : null,
      share: protocol === 'smb' ? share : null,
      path: remotePath
    })
    const uri = buildRemoteUri(protocol, address, effectiveSecure)
    const config: RemoteMountConfig = {
      kind: protocol,
      uri,
      host: address.host,
      path: address.path,
      secure: effectiveSecure
    }
    if (address.share !== null) config.share = address.share
    if (address.port !== null) config.port = address.port
    if (label.trim().length > 0) config.label = label.trim()
    if (!usesWindowsIdentity) {
      if (username.trim().length > 0) config.username = username.trim()
      if (password.length > 0) config.password = password
      if (domain.trim().length > 0) config.domain = domain.trim()
    }
    return config
  }, [domain, host, label, password, port, protocol, remotePath, secure, share, username, usesWindowsIdentity])

  /** 表单自检：能在渲染层判定的错误先用当前语言说，不把主进程的中文原文露出来。 */
  const localError = ((): string | null => {
    if (host.trim().length === 0) return t('remote.error.host-required')
    if (port.trim().length > 0) {
      const value = Number(port.trim())
      if (!Number.isInteger(value) || value < 1 || value > 65535) return t('remote.error.port-invalid')
    }
    // 共享名（目录名）是选填的：留空 = 整台服务器，地址只到主机。
    // 「服务器上到底有哪些共享」由主进程在测试连接 / 挂载时给结论，
    // 不能在这里就把测试连接和挂载按钮禁掉 —— 那样用户连地址填得对不对都验证不了。
    return null
  })()

  /** 预览规范化地址：用户能立刻看出共享名/路径是否被拆对。 */
  let preview = ''
  let previewError: string | null = localError
  try {
    preview = buildConfig().uri
  } catch (error) {
    if (previewError === null) previewError = error instanceof Error ? error.message : String(error)
  }
  /** SMB 且共享名/路径都留空 = 只验证到服务器：结果不能说成「当前目录 0 项」 */
  const serverOnlyTest =
    protocol === 'smb' && share.trim().length === 0 && remotePath.trim().length === 0
  const previewPending = host.trim().length === 0
  const previewText = previewPending ? t('remote.preview.empty') : (previewError ?? preview)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const handleTest = useCallback(async () => {
    setFormError(localError)
    setTestResult(null)
    setTestError(null)
    if (localError !== null) return
    let config: RemoteMountConfig
    try {
      config = buildConfig()
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error))
      return
    }
    setTesting(true)
    try {
      const result = await testRemote(config)
      setTestResult(result)
    } catch (error) {
      setTestError(error instanceof Error ? error.message : String(error))
    } finally {
      setTesting(false)
    }
  }, [buildConfig, localError, testRemote])

  const handleSubmit = useCallback(async () => {
    setFormError(localError)
    if (localError !== null) return
    let config: RemoteMountConfig
    try {
      config = buildConfig()
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error))
      return
    }
    setBusy(true)
    try {
      if (editing) await updateRemote(source.id, config)
      else await mountRemote(config)
      onClose()
    } catch (error) {
      // store 已经弹过 toast，这里保留对话框并显示可复制的原文
      setFormError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [buildConfig, editing, localError, mountRemote, onClose, source, updateRemote])

  const card = (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/25 px-4 py-6 backdrop-blur-[2px]"
      data-testid="remote-mount-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="remote-mount-title"
        data-testid="remote-mount-dialog"
        className="animate-reveal flex max-h-[calc(100vh-48px)] w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-ink-900/[0.08] bg-surface shadow-lift"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey) return
          if (event.target instanceof HTMLButtonElement) return
          if (busy || testing || previewError !== null) return
          event.preventDefault()
          void handleSubmit()
        }}
      >
        <div className="flex items-start justify-between gap-4 px-5 pb-4 pt-5">
          <div className="min-w-0">
            <h2
              id="remote-mount-title"
              className="text-[17px] font-semibold tracking-tight text-ink-900"
            >
              {editing ? t('remote.title.edit') : t('remote.title.mount')}
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
              {editing ? t('remote.subtitle.edit') : t('remote.subtitle.mount')}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full border border-ink-900/[0.06] bg-ink-900/[0.03] px-2 py-1 text-[10.5px] text-ink-400">
              {t('remote.badge')}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="lp-pressable grid h-7 w-7 place-items-center rounded-full text-ink-400 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-700"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="m4 4 8 8M12 4l-8 8" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
          <div className="grid grid-cols-3 gap-2">
            {PROTOCOLS.map((item) => {
              const active = protocol === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`remote-protocol-${item.key}`}
                  disabled={editing && !active}
                  onClick={() => {
                    if (editing) return
                    setProtocol(item.key)
                    setTestResult(null)
                    setTestError(null)
                    setFormError(null)
                    setPort('')
                    setSecure(false)
                  }}
                  className={cn(
                    'lp-pressable rounded-xl border px-3 py-2 text-left transition-all duration-200',
                    active
                      ? 'border-accent/40 bg-accent/[0.07] text-ink-900 shadow-card'
                      : 'border-ink-900/[0.08] bg-ink-900/[0.02] text-ink-500 hover:border-ink-900/[0.14] hover:text-ink-700',
                    editing && !active && 'cursor-not-allowed opacity-40 hover:border-ink-900/[0.08]'
                  )}
                >
                  <span className="block text-[12.5px] font-semibold">{item.label}</span>
                  <span className="mt-0.5 block text-[10.5px] font-normal text-ink-400">
                    {t(item.descKey)}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-ink-900/[0.06] bg-ink-900/[0.02] px-3 py-1.5">
            <span className="shrink-0 text-[10px] font-medium uppercase tracking-[0.08em] text-ink-300">
              {t('remote.preview.label')}
            </span>
            <span
              data-testid="remote-preview"
              className={cn(
                'min-w-0 truncate text-[11.5px] font-medium',
                previewPending
                  ? 'text-ink-400'
                  : previewError === null
                    ? 'text-ink-600'
                    : 'text-rose'
              )}
              title={previewText}
            >
              {previewText}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            <p className={SECTION_CLASS}>{t('remote.section.address')}</p>
            <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-2">
              <label className="block">
                <span className={LABEL_CLASS}>
                  {protocol === 'smb' ? t('remote.host.smb') : t('remote.host.other')}
                </span>
                <input
                  data-testid="remote-host"
                  value={host}
                  onChange={(event) => {
                    setHost(event.target.value)
                    setTestResult(null)
                    setTestError(null)
                  }}
                  placeholder={hostPlaceholder(protocol)}
                  spellCheck={false}
                  autoFocus
                  className={FIELD_CLASS}
                />
              </label>
              <label className="block">
                <span className={LABEL_CLASS}>{t('remote.port.label')}</span>
                <input
                  data-testid="remote-port"
                  value={port}
                  onChange={(event) => setPort(event.target.value.replace(/[^\d]/g, ''))}
                  placeholder={String(remoteDefaultPort(protocol, protocol === 'webdav' && secure))}
                  inputMode="numeric"
                  spellCheck={false}
                  className={FIELD_CLASS}
                />
              </label>
            </div>
            <span className={HINT_CLASS}>{protocolHint(protocol)}</span>

            {protocol === 'smb' ? (
              <label className="block">
                <span className={LABEL_CLASS}>{t('remote.share.label')}</span>
                <input
                  data-testid="remote-share"
                  value={share}
                  onChange={(event) => {
                    setShare(event.target.value)
                    setTestResult(null)
                    setTestError(null)
                  }}
                  placeholder={t('remote.share.placeholder')}
                  spellCheck={false}
                  className={FIELD_CLASS}
                />
              </label>
            ) : null}

            <label className="block">
              <span className={LABEL_CLASS}>
                {protocol === 'webdav' ? t('remote.path.webdav') : t('remote.path.other')}
              </span>
              <input
                data-testid="remote-path"
                value={remotePath}
                onChange={(event) => {
                  setRemotePath(event.target.value)
                  setTestResult(null)
                  setTestError(null)
                }}
                placeholder={pathPlaceholder(protocol)}
                spellCheck={false}
                className={FIELD_CLASS}
              />
            </label>

            <label className="block">
              <span className={LABEL_CLASS}>{t('remote.label.label')}</span>
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={t('remote.label.placeholder')}
                className={FIELD_CLASS}
              />
            </label>
          </div>

          <div className="mt-5">
            <p className={SECTION_CLASS}>{t('remote.section.credentials')}</p>
            {protocol === 'smb' && isWindows ? (
              <label className="mt-2 flex items-start gap-2.5 rounded-xl border border-ink-900/[0.06] bg-ink-900/[0.02] px-3 py-2.5">
                <input
                  type="checkbox"
                  data-testid="remote-windows-identity"
                  checked={usesWindowsIdentity}
                  disabled={!canUseWindowsIdentity}
                  onChange={(event) => setWindowsIdentity(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--accent))] disabled:opacity-50"
                />
                <span className="min-w-0">
                  <span className="block text-[12px] font-medium text-ink-700">
                    {t('remote.windows.label')}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-400">
                    {canUseWindowsIdentity
                      ? t('remote.windows.hint.ok')
                      : t('remote.windows.hint.custom')}
                  </span>
                </span>
              </label>
            ) : null}

            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block">
                <span className={LABEL_CLASS}>{t('remote.username.label')}</span>
                <input
                  data-testid="remote-username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={usesWindowsIdentity}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={
                    editing
                      ? t('remote.username.placeholder.edit')
                      : protocol === 'smb'
                        ? canUseWindowsIdentity
                          ? t('remote.username.placeholder.windows')
                          : t('remote.username.placeholder.guest')
                        : t('remote.username.placeholder.optional')
                  }
                  className={FIELD_CLASS}
                />
              </label>
              <label className="block">
                <span className={LABEL_CLASS}>{t('remote.password.label')}</span>
                <input
                  data-testid="remote-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={usesWindowsIdentity}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={editing ? t('remote.password.placeholder.edit') : ''}
                  className={FIELD_CLASS}
                />
              </label>
            </div>

            {protocol === 'smb' ? (
              <label className="mt-3 block">
                <span className={LABEL_CLASS}>{t('remote.domain.label')}</span>
                <input
                  value={domain}
                  onChange={(event) => setDomain(event.target.value)}
                  disabled={usesWindowsIdentity}
                  spellCheck={false}
                  autoComplete="off"
                  className={FIELD_CLASS}
                />
              </label>
            ) : null}
          </div>

          {protocol !== 'smb' ? (
            <div className="mt-5">
              <p className={SECTION_CLASS}>{t('remote.section.options')}</p>
              <label className="mt-2 flex items-center gap-2 text-[12px] text-ink-500">
                <input
                  type="checkbox"
                  checked={secure}
                  onChange={(event) => setSecure(event.target.checked)}
                  className="h-4 w-4 accent-[rgb(var(--accent))]"
                />
                {protocol === 'ftp' ? t('remote.secure.ftps') : t('remote.secure.https')}
              </label>
            </div>
          ) : null}

          {testResult !== null ? (
            <div
              data-testid="remote-test-result"
              data-status="ok"
              className="mt-3 rounded-xl border border-ink-900/[0.06] bg-ink-900/[0.02] px-3 py-2.5"
            >
              <div className="flex items-center gap-2 text-[12px] text-ink-700">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                <span>
                  {serverOnlyTest
                    ? t('remote.test.ok.server', { elapsed: testResult.elapsedMs })
                    : t('remote.test.ok', {
                        entries: testResult.entries,
                        elapsed: testResult.elapsedMs
                      })}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1 pl-3.5">
                {testResult.sample.length === 0 ? (
                  <span className="text-[11px] text-ink-400">{t('remote.test.empty')}</span>
                ) : (
                  testResult.sample.map((name) => (
                    <span
                      key={name}
                      className="max-w-full truncate rounded-md bg-ink-900/[0.04] px-1.5 py-0.5 text-[10.5px] text-ink-500"
                    >
                      {name}
                    </span>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {testError !== null ? (
            <div
              data-testid="remote-test-result"
              data-status="error"
              className="mt-3 rounded-xl border border-rose/20 bg-rose/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-rose"
            >
              {t('remote.test.failed', { message: testError })}
            </div>
          ) : null}

          {formError !== null ? (
            <div
              data-testid="remote-form-error"
              className="mt-3 rounded-xl border border-rose/20 bg-rose/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-rose"
            >
              {formError}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-ink-900/[0.06] bg-surface/95 px-5 py-3">
          {editing ? (
            <span className="mr-auto text-[11px] text-ink-300">{t('remote.edit.note')}</span>
          ) : (
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={busy || testing || previewError !== null}
              data-testid="remote-test"
              className="lp-pressable h-9 rounded-lg border border-ink-900/[0.10] bg-surface px-3.5 text-[12.5px] font-medium text-ink-600 transition-colors hover:bg-ink-900/[0.04] disabled:cursor-wait disabled:opacity-50"
            >
              {testing ? t('remote.action.testing') : t('remote.action.test')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="lp-pressable h-9 rounded-lg px-3.5 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-700"
          >
            {t('remote.action.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={busy || testing || previewError !== null}
            data-testid="remote-mount-submit"
            className="lp-pressable h-9 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-white shadow-card transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {busy
              ? t('remote.action.busy')
              : editing
                ? t('remote.action.save')
                : t('remote.action.mount')}
          </button>
        </div>
      </div>
    </div>
  )

  // 必须挂到 body：侧栏有 backdrop-filter（会创建包含块），
  // 直接渲染在侧栏里的 `fixed inset-0` 会被 232px 的侧栏宽度裁掉。
  return createPortal(card, document.body)
}
