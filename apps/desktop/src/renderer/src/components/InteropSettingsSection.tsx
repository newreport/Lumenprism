import { useCallback, useEffect, useState } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import type { OpdsServerStatus, TtsStatus } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { isWebMode } from '@/lib/webMode'

function Card({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard ">
      {children}
    </div>
  )
}

function Field({
  label,
  children,
  hint
}: {
  label: string
  children: ReactNode
  hint?: string
}): JSX.Element {
  return (
    <label className="mt-3 block">
      <span className="text-caption font-medium text-ink-500">{label}</span>
      <div className="mt-1">{children}</div>
      {hint !== undefined ? <span className="mt-1 block text-footnote text-ink-500">{hint}</span> : null}
    </label>
  )
}

function TextInput(props: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  return (
    <input
      {...props}
      className={cn(
        'h-8 w-full rounded-control border-2 border-ink-900 bg-paper-50 px-2.5 text-footnote text-ink-700 outline-none focus:border-accent',
        props.className
      )}
    />
  )
}

function Check({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange(value: boolean): void
  label: string
}): JSX.Element {
  return (
    <label className="mt-2 flex items-center gap-2 text-footnote text-ink-700">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 accent-accent"
      />
      {label}
    </label>
  )
}

function Button({
  children,
  onClick,
  disabled,
  tone = 'normal'
}: {
  children: ReactNode
  onClick(): void
  disabled?: boolean
  tone?: 'normal' | 'primary' | 'danger'
}): JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-7 items-center rounded-full px-3 text-caption font-medium transition-colors disabled:opacity-40',
        tone === 'primary'
          ? 'bg-ink-900 text-paper-100 hover:bg-ink-700'
          : tone === 'danger'
            ? 'bg-rose-soft text-rose-deep hover:bg-rose-soft/70'
            : 'border-2 border-ink-900 bg-surface text-ink-500 hover:border-accent hover:text-ink-700'
      )}
    >
      {children}
    </button>
  )
}

/** 听书：系统语音 / Edge TTS / OpenAI 兼容。只保存引擎与音色，密钥走凭据存储。 */
export function TtsSettingsSection(): JSX.Element {
  const settings = useAppStore((state) => state)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [status, setStatus] = useState<TtsStatus | null>(null)
  const [key, setKey] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await window.reader.tts.status())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh, settings.ttsEngine])

  async function saveKey(): Promise<void> {
    if (key.trim().length === 0) return
    setBusy(true)
    try {
      setStatus(await window.reader.tts.setOpenAiKey(key.trim()))
      setKey('')
      setMessage(t('settings.tts.key-saved'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function playServerPreview(engine: 'system' | 'edge' | 'openai'): Promise<void> {
    const result = await window.reader.tts.synthesize(t('settings.tts.preview-text'), engine)
    const audio = new Audio(result.audio)
    await audio.play()
  }

  async function preview(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      if (settings.ttsEngine === 'system') {
        /*
         * 系统语音由主进程直接调 Windows SAPI（System.Speech）合成，不再依赖
         * Chromium 的 speechSynthesis（这台机器上 getVoices() 恒为空）。
         * SAPI 也不可用时（非 Windows / 精简系统）再降级到 Edge 试听。
         */
        try {
          await playServerPreview('system')
          setMessage(t('settings.tts.preview-ok'))
        } catch {
          await playServerPreview('edge')
          setMessage(t('settings.tts.system-fallback'))
        }
        return
      }
      await playServerPreview(settings.ttsEngine)
      setMessage(t('settings.tts.preview-ok'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2">
      <h2 className="px-1 text-title-3 text-ink-900">
        {t('settings.tts.title')}
      </h2>
      <Card>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['system', t('settings.tts.engine-system')],
              ['edge', t('settings.tts.engine-edge')],
              ['openai', t('settings.tts.engine-openai')]
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={settings.ttsEngine === value}
              onClick={() => void updateSettings({ ttsEngine: value })}
              className={cn(
                'rounded-full border px-3 py-1 text-footnote font-medium',
                settings.ttsEngine === value
                  ? 'border-ink-900 bg-ink-900 text-paper-100'
                  : 'border-ink-100 text-ink-500 hover:border-accent'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-footnote leading-relaxed text-ink-500">
          {t('settings.tts.engine-hint')}</p>

        {settings.ttsEngine === 'edge' ? (
          <Field label={t('settings.tts.edge-voice')} hint={t('settings.tts.edge-voice-hint')}>
            <TextInput
              value={settings.ttsEdgeVoice}
              onChange={(event) => void updateSettings({ ttsEdgeVoice: event.target.value })}
            />
          </Field>
        ) : null}

        {settings.ttsEngine === 'openai' ? (
          <>
            <Field label={t('settings.tts.base-url')} hint={t('settings.tts.base-url-hint')}>
              <TextInput
                value={settings.ttsOpenAiBaseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(event) => void updateSettings({ ttsOpenAiBaseUrl: event.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('settings.tts.model')}>
                <TextInput
                  value={settings.ttsOpenAiModel}
                  onChange={(event) => void updateSettings({ ttsOpenAiModel: event.target.value })}
                />
              </Field>
              <Field label={t('settings.tts.voice')}>
                <TextInput
                  value={settings.ttsOpenAiVoice}
                  onChange={(event) => void updateSettings({ ttsOpenAiVoice: event.target.value })}
                />
              </Field>
            </div>
            <Field label={t('settings.tts.key')} hint={status?.hasOpenAiKey ? t('settings.tts.key-set') : t('settings.tts.key-missing')}>
              <div className="flex gap-2">
                <TextInput
                  type="password"
                  value={key}
                  placeholder={status?.hasOpenAiKey ? '••••••' : ''}
                  onChange={(event) => setKey(event.target.value)}
                />
                <Button onClick={() => void saveKey()} disabled={busy || key.trim().length === 0} tone="primary">
                  {t('common.save')}
                </Button>
                <Button
                  onClick={() => {
                    void window.reader.tts.clearOpenAiKey().then(setStatus)
                  }}
                >
                  {t('common.clear')}
                </Button>
              </div>
            </Field>
          </>
        ) : null}

        <div className="mt-3 flex items-center gap-2">
          <Button onClick={() => void preview()} disabled={busy}>
            {t('settings.tts.preview')}
          </Button>
          <span className={cn('text-caption', status?.configured ? 'text-emerald-600' : 'text-ink-500')}>
            {status?.message ?? ''}
          </span>
        </div>
        {message !== null ? <p className="mt-2 text-footnote text-ink-500">{message}</p> : null}
      </Card>
    </section>
  )
}

/**
 * OPDS 只读服务端：局域网订阅。
 *
 * 用户口径：「OPDS 是局域网订阅功能吗，移动到局域网里」—— 它确实是让手机 / 平板
 * 用阅读器订阅这个书库，归到「局域网」才和 Web 访问放在一起能讲通。
 */
export function OpdsSettingsSection(): JSX.Element {
  const settings = useAppStore((state) => state)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushToast = useAppStore((state) => state.pushToast)

  const [opds, setOpds] = useState<OpdsServerStatus | null>(null)
  const [opdsPassword, setOpdsPassword] = useState('')
  const [opdsBusy, setOpdsBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setOpds(await window.reader.opdsServer.status())
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    }
  }, [pushToast])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function applyOpds(start: boolean): Promise<void> {
    setOpdsBusy(true)
    try {
      setOpds(await window.reader.opdsServer.status())
      const current = await window.reader.opdsServer.status()
      if (current.running) setOpds(await window.reader.opdsServer.stop())
      setOpds(start ? await window.reader.opdsServer.start() : await window.reader.opdsServer.status())
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setOpdsBusy(false)
    }
  }

  async function saveOpdsPassword(): Promise<void> {
    if (opdsPassword.trim().length === 0) return
    setOpdsBusy(true)
    try {
      setOpds(await window.reader.opdsServer.savePassword(opdsPassword.trim()))
      setOpdsPassword('')
      await updateSettings({ opdsRequireAuth: true })
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setOpdsBusy(false)
    }
  }

  return (
    <section className="space-y-2" data-testid="opds-settings-section">
      <p className="px-1 text-caption leading-relaxed text-ink-400">{t('settings.opds.desc')}</p>
      <Card>
        <Check
          checked={settings.opdsServerEnabled}
          onChange={(value) => void updateSettings({ opdsServerEnabled: value })}
          label={t('settings.opds.enable')}
        />
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('settings.opds.bind')}>
            <select
              value={settings.opdsBind}
              onChange={(event) => void updateSettings({ opdsBind: event.target.value as '127.0.0.1' | '0.0.0.0' })}
              className="h-8 w-full rounded-control border-2 border-ink-900 bg-paper-50 px-2 text-footnote text-ink-700"
            >
              <option value="127.0.0.1">127.0.0.1</option>
              <option value="0.0.0.0">0.0.0.0</option>
            </select>
          </Field>
          <Field label={t('settings.opds.port')}>
            <TextInput
              type="number"
              min={1024}
              max={65535}
              value={settings.opdsPort}
              onChange={(event) => void updateSettings({ opdsPort: Number(event.target.value) })}
            />
          </Field>
        </div>
        <Field label={t('settings.opds.user')}>
          <TextInput
            value={settings.opdsUser}
            onChange={(event) => void updateSettings({ opdsUser: event.target.value })}
          />
        </Field>
        <Field
          label={t('settings.opds.password')}
          hint={opds?.hasPassword ? t('settings.opds.password-set') : t('settings.opds.password-missing')}
        >
          <div className="flex gap-2">
            <TextInput
              type="password"
              value={opdsPassword}
              placeholder={opds?.hasPassword ? '••••••' : ''}
              onChange={(event) => setOpdsPassword(event.target.value)}
            />
            <Button onClick={() => void saveOpdsPassword()} disabled={opdsBusy} tone="primary">
              {t('common.save')}
            </Button>
            <Button
              onClick={() => {
                void window.reader.opdsServer.clearPassword().then((next) => {
                  setOpds(next)
                  void updateSettings({ opdsRequireAuth: false })
                })
              }}
            >
              {t('common.clear')}
            </Button>
          </div>
        </Field>
        <p className="mt-2 text-footnote leading-relaxed text-ink-500">{t('settings.opds.bind-hint')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={() => void applyOpds(true)} disabled={opdsBusy} tone="primary">
            {t('settings.opds.start')}
          </Button>
          <Button onClick={() => void applyOpds(false)} disabled={opdsBusy}>
            {t('settings.opds.stop')}
          </Button>
          <span className={cn('text-caption', opds?.running ? 'text-emerald-600' : 'text-ink-500')}>
            {opds?.running ? t('settings.opds.running', { url: opds.url, count: opds.bookCount }) : t('settings.opds.stopped')}
          </span>
        </div>
        {opds?.lastError != null ? <p className="mt-2 text-caption text-rose-deep">{opds.lastError}</p> : null}
      </Card>
    </section>
  )
}

/** 笔记导出：Obsidian（选目录后导出）/ Notion（父页面 + 令牌）。 */
export function NotesExportSection(): JSX.Element {
  const settings = useAppStore((state) => state)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushToast = useAppStore((state) => state.pushToast)

  const [notionToken, setNotionToken] = useState('')
  const [notesBusy, setNotesBusy] = useState(false)

  async function exportNotes(target: 'obsidian' | 'notion'): Promise<void> {
    setNotesBusy(true)
    try {
      if (target === 'obsidian') {
        const result = await window.reader.notes.exportToObsidian()
        pushToast(t('settings.notes.export-ok', { count: result.count }), 'success')
      } else {
        const result = await window.reader.notes.exportToNotion()
        pushToast(t('settings.notes.export-ok', { count: result.count }), 'success')
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setNotesBusy(false)
    }
  }

  return (
    <section className="space-y-2" data-testid="notes-export-section">
      <p className="px-1 text-caption leading-relaxed text-ink-400">{t('settings.notes.io-desc')}</p>
      <Card>
        <Field label={t('settings.notes.obsidian-dir')}>
          <div className="flex gap-2">
            <TextInput readOnly value={settings.notesObsidianDir} placeholder={t('settings.notes.not-set')} />
            <span className="shrink-0">
              <Button
                onClick={() => {
                  const request = window.reader.notes.chooseObsidianDir()
                  const apply = (dir: string | null): void => {
                    if (dir !== null) void updateSettings({ notesObsidianDir: dir })
                  }
                  // Web 模式下这条通道会显式失败（主进程返回「Web 访问下不支持该操作」），
                  // 不能当 no-op：给一句可读提示。桌面端保持原样，不额外挂 catch。
                  if (isWebMode()) {
                    void request.then(apply).catch((cause: unknown) => {
                      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
                    })
                    return
                  }
                  void request.then(apply)
                }}
              >
                {t('settings.notes.choose')}
              </Button>
            </span>
          </div>
        </Field>
        <div className="mt-3">
          <Button
            onClick={() => void exportNotes('obsidian')}
            disabled={notesBusy || settings.notesObsidianDir.length === 0}
          >
            {t('settings.notes.export-obsidian')}
          </Button>
        </div>

        <div className="mt-4 h-px bg-ink-100/80" />
        <Check
          checked={settings.notesNotionEnabled}
          onChange={(value) => void updateSettings({ notesNotionEnabled: value })}
          label={t('settings.notes.notion-enable')}
        />
        <Field label={t('settings.notes.notion-parent')} hint={t('settings.notes.notion-parent-hint')}>
          <TextInput
            value={settings.notesNotionParentId}
            onChange={(event) => void updateSettings({ notesNotionParentId: event.target.value })}
          />
        </Field>
        <Field label={t('settings.notes.notion-token')}>
          <div className="flex gap-2">
            <TextInput
              type="password"
              value={notionToken}
              placeholder="secret_…"
              onChange={(event) => setNotionToken(event.target.value)}
            />
            <span className="flex shrink-0 gap-2">
              <Button
                onClick={() => {
                  void window.reader.notes.setNotionToken(notionToken.trim()).then((ok) => {
                    if (ok) {
                      setNotionToken('')
                      pushToast(t('settings.notes.token-saved'), 'success')
                    }
                  })
                }}
                disabled={notionToken.trim().length === 0}
                tone="primary"
              >
                {t('common.save')}
              </Button>
              <Button onClick={() => void window.reader.notes.clearNotionToken()}>{t('common.clear')}</Button>
            </span>
          </div>
        </Field>
        <div className="mt-3">
          <Button onClick={() => void exportNotes('notion')} disabled={notesBusy || !settings.notesNotionEnabled}>
            {t('settings.notes.export-notion')}
          </Button>
        </div>
      </Card>
    </section>
  )
}
