import { useCallback, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import type { MountKind, RemoteMountConfig } from '@reader/core'

interface RemoteMountDialogProps {
  onClose(): void
}

type Protocol = Extract<MountKind, 'smb' | 'ftp' | 'webdav'>

const PROTOCOLS: ReadonlyArray<{ key: Protocol; label: string; placeholder: string; hint: string }> = [
  {
    key: 'smb',
    label: 'SMB',
    placeholder: 'smb://nas.local/media/漫画',
    hint: 'Windows 网络共享。第一段路径是共享名，如 smb://nas/media。',
  },
  {
    key: 'ftp',
    label: 'FTP',
    placeholder: 'ftp://files.example.com/books',
    hint: '普通 FTP 或 FTPS（勾选「加密」走 FTPS）。',
  },
  {
    key: 'webdav',
    label: 'WebDAV',
    placeholder: 'https://dav.example.com/remote.php/dav/files',
    hint: 'WebDAV 目录。勾选「加密」走 HTTPS。',
  },
]

/** 兜底项：PROTOCOLS 的第一项。用于满足 noUncheckedIndexedAccess。 */
const FALLBACK_PROTOCOL = PROTOCOLS[0] ?? {
  key: 'smb' as Protocol,
  label: 'SMB',
  placeholder: 'smb://nas.local/media/漫画',
  hint: 'Windows 网络共享。'
}

export function RemoteMountDialog({ onClose }: RemoteMountDialogProps): JSX.Element {
  const mountRemote = useAppStore((state) => state.mountRemote)
  const pushToast = useAppStore((state) => state.pushToast)

  const [protocol, setProtocol] = useState<Protocol>('smb')
  const [uri, setUri] = useState('')
  const [label, setLabel] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [domain, setDomain] = useState('')
  const [secure, setSecure] = useState(false)
  const [busy, setBusy] = useState(false)

  // PROTOCOLS 是非空字面量数组，但 noUncheckedIndexedAccess 下索引仍是 T | undefined，
  // 所以兜一个必定存在的默认值，别让 TS 把整个组件拖成「可能 undefined」。
  const current = PROTOCOLS.find((item) => item.key === protocol) ?? FALLBACK_PROTOCOL

  const handleSubmit = useCallback(async () => {
    const trimmed = uri.trim()
    if (trimmed.length === 0) {
      pushToast('请填写挂载地址', 'error')
      return
    }
    const config: RemoteMountConfig = { kind: protocol, uri: trimmed }
    if (label.trim().length > 0) config.label = label.trim()
    if (username.trim().length > 0) config.username = username.trim()
    if (password.length > 0) config.password = password
    if (domain.trim().length > 0) config.domain = domain.trim()
    if (secure) config.secure = true

    setBusy(true)
    try {
      await mountRemote(config)
      onClose()
    } finally {
      setBusy(false)
    }
  }, [domain, label, mountRemote, onClose, password, protocol, pushToast, secure, uri, username])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="animate-reveal w-full max-w-[440px] rounded-xl4 bg-white p-5 shadow-popover">
        <h2 className="text-[17px] font-semibold tracking-tight text-ink-700">挂载远程目录</h2>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
          连接 NAS 或网络存储。凭据会用系统密钥加密保存在本机，不写进书库文件。
        </p>

        {/* 协议分段控件：iOS 的 segmented control */}
        <div className="mt-4 flex rounded-lg bg-black/[0.04] p-[2px]">
          {PROTOCOLS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setProtocol(item.key)}
              className={cn(
                'flex-1 rounded-md py-1.5 text-[12px] font-medium transition-all duration-200',
                protocol === item.key
                  ? 'bg-white text-ink-700 shadow-card'
                  : 'text-ink-500 hover:text-ink-700'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="text-[12px] font-medium text-ink-500">挂载地址</span>
            <input
              value={uri}
              onChange={(event) => setUri(event.target.value)}
              placeholder={current.placeholder}
              spellCheck={false}
              autoFocus
              className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
            />
            <span className="mt-1 block text-[11px] leading-relaxed text-ink-400">{current.hint}</span>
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

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">用户名</span>
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">密码</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
            </label>
          </div>

          {protocol === 'smb' ? (
            <label className="block">
              <span className="text-[12px] font-medium text-ink-500">域 / 工作组（可留空）</span>
              <input
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                className="mt-1 h-9 w-full rounded-md border border-black/[0.08] bg-white px-2.5 text-[13px] text-ink-700 placeholder:text-ink-300 focus:border-accent/50 focus:shadow-[0_0_0_3px_rgba(0,122,255,0.12)]"
              />
            </label>
          ) : null}

          {protocol !== 'smb' ? (
            <label className="flex items-center gap-2 text-[12px] text-ink-500">
              <input
                type="checkbox"
                checked={secure}
                onChange={(event) => setSecure(event.target.checked)}
                className="h-4 w-4 accent-[#007aff]"
              />
              {protocol === 'ftp' ? '加密连接（FTPS）' : '加密连接（HTTPS）'}
            </label>
          ) : null}
        </div>

        <div className="mt-5 flex justify-end gap-2">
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
            disabled={busy}
            className="lp-pressable rounded-lg bg-accent px-4 py-2 text-[13px] font-semibold text-white shadow-card transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? '连接中…' : '连接'}
          </button>
        </div>
      </div>
    </div>
  )
}
