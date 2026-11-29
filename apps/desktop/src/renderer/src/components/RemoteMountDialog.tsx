import { useCallback, useState } from 'react'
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
import { canUseWindowsIdentity as canUseWindowsIdentityFor } from '@/lib/remoteForm'

interface RemoteMountDialogProps {
  onClose(): void
  /** 传入即为「编辑已有远程源」：协议锁定、凭据留空表示沿用已存凭据 */
  source?: SourceRecord
}

type Protocol = Extract<MountKind, 'smb' | 'ftp' | 'webdav'>

const PROTOCOLS: ReadonlyArray<{ key: Protocol; label: string }> = [
  { key: 'smb', label: 'SMB' },
  { key: 'ftp', label: 'FTP' },
  { key: 'webdav', label: 'WebDAV' }
]

const FALLBACK_PROTOCOL = PROTOCOLS[0] ?? { key: 'smb' as Protocol, label: 'SMB' }

function protocolHint(protocol: Protocol): string {
  if (protocol === 'smb') {
    return '只填服务器地址和共享内路径。共享名可留空：路径第一段会作为共享名，例如地址 192.168.1.10、路径 sync/books；也可以分开填共享名 sync、路径 books。'
  }
  if (protocol === 'ftp') return '填服务器地址和 FTP 上的起始目录；勾选加密走显式 FTPS（AUTH TLS）。'
  return '填服务器地址和 WebDAV 基础路径（如 /remote.php/dav/files/用户名）；勾选加密走 HTTPS。'
}

function hostPlaceholder(protocol: Protocol): string {
  if (protocol === 'smb') return '192.168.1.10 或 192.168.1.10/share'
  if (protocol === 'ftp') return '192.168.1.20'
  return '192.168.1.10'
}

function pathPlaceholder(protocol: Protocol): string {
  if (protocol === 'smb') return '例如 sync/books；共享名单独填时这里只填 books'
  if (protocol === 'ftp') return '可留空，例如 books'
  return 'remote.php/dav/files/用户名/漫画'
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
      secure: address.inferredSecure === true,
    }
  } catch {
    return { ...NO_EDIT, protocol, label: source.label }
  }
}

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

  const current = PROTOCOLS.find((item) => item.key === protocol) ?? FALLBACK_PROTOCOL

  /**
   * 端口可能写在两个地方：单独的端口框，或者直接粘在地址里
   * （`192.168.1.10:4445/share`，很常见的粘贴习惯）。
   * 只看端口框的话，粘在地址里的自定义端口会被当成「没填端口」→
   * 勾着「使用 Windows 登录身份」、账号密码被禁用，而 Provider 实际走内置 SMB2，
   * 于是用户被迫用**访客**去登录一个需要账号的共享，看到的却是一句「连接失败」。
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

  /** 预览规范化地址：用户能立刻看出共享名/路径是否被拆对。 */
  let preview = ''
  let previewError: string | null = null
  try {
    preview = buildConfig().uri
  } catch (error) {
    previewError = error instanceof Error ? error.message : String(error)
  }

  const handleTest = useCallback(async () => {
    setFormError(null)
    setTestResult(null)
    setTestError(null)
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
  }, [buildConfig, testRemote])

  const handleSubmit = useCallback(async () => {
    setFormError(null)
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
  }, [buildConfig, editing, mountRemote, onClose, source, updateRemote])

  const card = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 py-6"
      data-testid="remote-mount-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        data-testid="remote-mount-dialog"
        className="animate-reveal max-h-[calc(100vh-48px)] w-full max-w-[560px] overflow-y-auto rounded-xl4 bg-white p-6 shadow-popover"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight text-ink-700">
              {editing ? '修改挂载源' : '挂载远程目录'}
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
              {editing
                ? '改地址或路径即可原地更新这个源；连接验证通过后才会替换旧地址，旧索引会被清空并自动重扫。'
                : '连接 NAS 或网络存储。凭据用系统密钥加密保存在本机，不写进书库文件。'}
            </p>
          </div>
          <span className="rounded-full bg-paper-100 px-2 py-1 text-[10.5px] text-ink-400">SMB · FTP · WebDAV</span>
        </div>

        <div className="mt-5 flex rounded-lg bg-black/[0.04] p-[2px]">
          {PROTOCOLS.map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`remote-protocol-${item.key}`}
              disabled={editing && item.key !== protocol}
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
                'flex-1 rounded-md py-2 text-[12.5px] font-medium transition-all duration-200',
                protocol === item.key
                  ? 'bg-white text-ink-700 shadow-card'
                  : 'text-ink-500 hover:text-ink-700',
                editing && item.key !== protocol && 'cursor-not-allowed opacity-40 hover:text-ink-500'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="text-[12px] font-medium text-ink-500">
              {protocol === 'smb' ? 'SMB 地址（可含共享名）' : '服务器地址'}
            </span>
            <div className="mt-1 flex gap-2">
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
                className="h-9 min-w-0 flex-1 rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
              <input
                data-testid="remote-port"
                value={port}
                onChange={(event) => setPort(event.target.value.replace(/[^\d]/g, ''))}
                placeholder={`端口 ${remoteDefaultPort(protocol, protocol === 'webdav' && secure)}`}
                inputMode="numeric"
                spellCheck={false}
                className="h-9 w-[108px] shrink-0 rounded-md border border-black/[0.08] bg-white px-2.5 text-[12.5px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
            </div>
            <span className="mt-1 block text-[11px] leading-relaxed text-ink-400">{protocolHint(protocol)}</span>
          </label>

          {protocol === 'smb' ? (
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">共享名（选填）</span>
              <input
                data-testid="remote-share"
                value={share}
                onChange={(event) => {
                  setShare(event.target.value)
                  setTestResult(null)
                  setTestError(null)
                }}
                placeholder="可留空，路径第一段会自动作为共享名"
                spellCheck={false}
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
            </label>
          ) : null}

          <label className="block">
            <span className="text-[12px] font-medium text-ink-500">
              {protocol === 'webdav' ? '基础路径（可留空）' : '路径（可留空）'}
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
              className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
            />
          </label>

          <label className="block">
            <span className="text-[12px] font-medium text-ink-500">显示名称（可留空）</span>
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="例如 NAS 漫画库"
              className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
            />
          </label>

          {protocol === 'smb' && isWindows ? (
            <div className="rounded-lg border border-black/[0.06] bg-paper-50 px-3 py-2.5">
              <label className="flex items-start gap-2 text-[12px] text-ink-600">
                <input
                  type="checkbox"
                  data-testid="remote-windows-identity"
                  checked={usesWindowsIdentity}
                  disabled={!canUseWindowsIdentity}
                  onChange={(event) => setWindowsIdentity(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#007aff] disabled:opacity-50"
                />
                <span>
                  使用当前 Windows 登录身份（推荐）
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-400">
                    {canUseWindowsIdentity
                      ? '由系统 SMB 客户端处理认证，下面的账号密码会忽略，无需填写。'
                      : 'SMB 自定义端口无法使用 Windows 原生客户端，请填写账号密码；留空则尝试访客登录。内置客户端仅支持 SMB2。'}
                  </span>
                </span>
              </label>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">用户名</span>
              <input
                data-testid="remote-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                disabled={usesWindowsIdentity}
                spellCheck={false}
                autoComplete="off"
                placeholder={
                  editing
                    ? '留空沿用已保存凭据'
                    : protocol === 'smb'
                      ? canUseWindowsIdentity
                        ? '留空则用当前 Windows 身份'
                        : '留空则以访客身份登录'
                      : '可留空'
                }
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)] disabled:bg-paper-100 disabled:text-ink-400"
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">密码</span>
              <input
                data-testid="remote-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={usesWindowsIdentity}
                spellCheck={false}
                autoComplete="off"
                placeholder={editing ? '留空沿用已保存密码' : ''}
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)] disabled:bg-paper-100"
              />
            </label>
          </div>

          {protocol === 'smb' ? (
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">域 / 工作组（可留空）</span>
              <input
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                disabled={usesWindowsIdentity}
                spellCheck={false}
                autoComplete="off"
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)] disabled:bg-paper-100"
              />
            </label>
          ) : (
            <label className="flex items-center gap-2 text-[12px] text-ink-500">
              <input
                type="checkbox"
                checked={secure}
                onChange={(event) => setSecure(event.target.checked)}
                className="h-4 w-4 accent-[#007aff]"
              />
              {protocol === 'ftp' ? '加密连接（FTPS）' : '加密连接（HTTPS）'}
            </label>
          )}

          <div className="rounded-lg border border-black/[0.06] bg-paper-50 px-3 py-2">
            <p className="text-[11px] text-ink-400">将挂载到</p>
            <p
              data-testid="remote-preview"
              className={cn(
                'mt-0.5 break-all text-[12px] font-medium',
                previewError === null ? 'text-ink-700' : 'text-[#c0303a]'
              )}
            >
              {previewError ?? preview}
            </p>
          </div>

          {testResult !== null ? (
            <div
              data-testid="remote-test-result"
              data-status="ok"
              className="rounded-lg border border-[#c9efd6] bg-[#f2fbf5] px-3 py-2 text-[12px] text-[#1f7a45]"
            >
              连接成功 · 当前目录 {testResult.entries} 项 · {testResult.elapsedMs}ms
              {testResult.sample.length > 0 ? ` · ${testResult.sample.join('、')}` : '（空目录）'}
            </div>
          ) : null}

          {testError !== null ? (
            <div
              data-testid="remote-test-result"
              data-status="error"
              className="rounded-lg border border-[#ffd6d6] bg-[#fff5f5] px-3 py-2 text-[12px] leading-relaxed text-[#c0303a]"
            >
              连接失败：{testError}
            </div>
          ) : null}

          {formError !== null ? (
            <div
              data-testid="remote-form-error"
              className="rounded-lg border border-[#ffd6d6] bg-[#fff5f5] px-3 py-2 text-[12px] leading-relaxed text-[#c0303a]"
            >
              {formError}
            </div>
          ) : null}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          {editing ? (
            <span className="mr-auto text-[11px] text-ink-300">保存时会先验证新地址，连不上不会改动原源</span>
          ) : (
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={busy || testing || previewError !== null}
              data-testid="remote-test"
              className="lp-pressable rounded-lg border border-black/[0.08] bg-white px-3.5 py-2 text-[13px] font-medium text-ink-600 transition-colors hover:bg-paper-100 disabled:cursor-wait disabled:opacity-50"
            >
              {testing ? '测试中…' : '测试连接'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="lp-pressable rounded-lg px-3.5 py-2 text-[13px] font-medium text-ink-500 transition-colors hover:bg-black/[0.04]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={busy || testing || previewError !== null}
            data-testid="remote-mount-submit"
            className="lp-pressable rounded-lg bg-accent px-4 py-2 text-[13px] font-semibold text-white shadow-card transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? '处理中…' : editing ? '保存并重扫' : '挂载'}
          </button>
        </div>
      </div>
    </div>
  )

  // 必须挂到 body：侧栏有 backdrop-filter（会创建包含块），
  // 直接渲染在侧栏里的 `fixed inset-0` 会被 232px 的侧栏宽度裁掉。
  return createPortal(card, document.body)
}

