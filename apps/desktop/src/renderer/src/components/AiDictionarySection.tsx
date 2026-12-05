/**
 * 设置 → 阅读 → AI 与词典（B6）。
 *
 * 刻意不新增第六个 dock 栏目：设置页五栏是既有 UI 契约，AI 是阅读辅助能力，
 * 放在「阅读」栏末尾比为了功能表拆一栏更稳。默认关闭、不内置 key。
 */

import { useEffect, useState } from 'react'
import type { AiProvider, AiStatus, DictionaryStatus } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { FolderIcon, RefreshIcon, SparkIcon } from '@/components/icons'
import { t } from '@/lib/i18n'

const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-ink-100 bg-surface/80 px-2.5 text-[12px] text-ink-800 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-400'

export function AiDictionarySection({ showDictionary = true }: { showDictionary?: boolean } = {}): JSX.Element {
  const aiEnabled = useAppStore((state) => state.aiEnabled)
  const aiProvider = useAppStore((state) => state.aiProvider)
  const aiBaseUrl = useAppStore((state) => state.aiBaseUrl)
  const aiModel = useAppStore((state) => state.aiModel)
  const translationBudgetChars = useAppStore((state) => state.translationBudgetChars)
  const dictionaryDir = useAppStore((state) => state.dictionaryDir)
  const updateSettings = useAppStore((state) => state.updateSettings)

  const [baseUrlDraft, setBaseUrlDraft] = useState(aiBaseUrl)
  const [modelDraft, setModelDraft] = useState(aiModel)
  const [keyDraft, setKeyDraft] = useState('')
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [dictionary, setDictionary] = useState<DictionaryStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => setBaseUrlDraft(aiBaseUrl), [aiBaseUrl])
  useEffect(() => setModelDraft(aiModel), [aiModel])

  useEffect(() => {
    void window.reader.ai
      .status()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [aiEnabled, aiProvider, aiBaseUrl, aiModel])

  const provider: AiProvider = aiProvider
  const needsKey = provider !== 'ollama'
  const baseUrlPlaceholder =
    provider === 'ollama'
      ? 'http://127.0.0.1:11434'
      : provider === 'anthropic'
        ? 'https://api.anthropic.com'
        : 'https://api.openai.com/v1'
  const modelPlaceholder =
    provider === 'ollama' ? 'qwen3:8b' : provider === 'anthropic' ? 'claude-sonnet-4-5' : 'gpt-4o-mini'

  useEffect(() => {
    /*
     * 词典 status() 会真的把 StarDict / MDX 读进内存；在设置页挂载的同一帧
     * 发这个 IPC，主进程同步解析多本词典时，窗口就会「卡一下」。
     * 延后到首帧之后的空闲时段再取，设置页先出画面；解析失败也只是状态为空，
     * 不影响 AI 设置本身。
     */
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.reader.dictionary
        .status()
        .then((next) => {
          if (!cancelled) setDictionary(next)
        })
        .catch(() => {
          if (!cancelled) setDictionary(null)
        })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [dictionaryDir])

  async function saveAi(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const next = await updateSettings({ aiBaseUrl: baseUrlDraft.trim(), aiModel: modelDraft.trim() })
      void next
      if (keyDraft.trim().length > 0) {
        const saved = await window.reader.ai.setKey(keyDraft.trim())
        setStatus(saved)
        setKeyDraft('')
        setMessage(t('settings.ai.key-saved'))
      } else {
        setStatus(await window.reader.ai.status())
        setMessage(t('settings.ai.saved'))
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function clearKey(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      setStatus(await window.reader.ai.clearKey())
      setKeyDraft('')
      setMessage(t('settings.ai.key-cleared'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function chooseDictionaryDir(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const picked = await window.reader.dictionary.chooseDir()
      if (picked === null) return
      await updateSettings({ dictionaryDir: picked })
      const refreshed = await window.reader.dictionary.refresh()
      setDictionary(refreshed)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function refreshDictionary(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      setDictionary(await window.reader.dictionary.refresh())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const configured = status?.configured === true
  const keyState =
    provider === 'ollama'
      ? t('settings.ai.key-optional')
      : status?.hasKey === true
        ? t('settings.ai.key-present')
        : t('settings.ai.key-missing')

  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('settings.section.ai-dictionary')}
        </h2>
        <span
          data-testid="settings-ai-status"
          data-configured={configured ? 'true' : 'false'}
          className={cn('text-[11px]', configured ? 'text-emerald-600' : 'text-ink-300')}
        >
          {configured ? t('settings.ai.configured') : t('settings.ai.not-configured')}
        </span>
      </div>

      <div className="rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
        <div className="flex items-center justify-between gap-4">
          <p className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold tracking-tight text-ink-900">
            <SparkIcon size={14} />
            {t('settings.ai.title')}
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={aiEnabled}
            data-testid="settings-ai-enabled"
            onClick={() => void updateSettings({ aiEnabled: !aiEnabled })}
            className={cn(
              'relative h-6 w-11 shrink-0 rounded-full transition-colors',
              aiEnabled ? 'bg-ink-900' : 'bg-ink-100'
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-transform',
                aiEnabled ? 'translate-x-5' : 'translate-x-0.5'
              )}
            />
          </button>
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
          {t('settings.ai.desc')}
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block text-[11.5px] text-ink-500">
            {t('settings.ai.provider')}
            <select
              data-testid="settings-ai-provider"
              value={provider}
              onChange={(event) =>
                void updateSettings({ aiProvider: event.target.value as AiProvider })
              }
              className={`mt-1 ${INPUT_CLASS}`}
            >
              <option value="openai">{t('settings.ai.provider.openai')}</option>
              <option value="ollama">{t('settings.ai.provider.ollama')}</option>
              <option value="anthropic">{t('settings.ai.provider.anthropic')}</option>
            </select>
          </label>
          <label className="block text-[11.5px] text-ink-500">
            {t('settings.ai.base-url')}
            <input
              data-testid="settings-ai-base-url"
              value={baseUrlDraft}
              onChange={(event) => setBaseUrlDraft(event.target.value)}
              placeholder={baseUrlPlaceholder}
              spellCheck={false}
              className={`mt-1 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-[11.5px] text-ink-500">
            {t('settings.ai.model')}
            <input
              data-testid="settings-ai-model"
              value={modelDraft}
              onChange={(event) => setModelDraft(event.target.value)}
              placeholder={modelPlaceholder}
              spellCheck={false}
              className={`mt-1 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-[11.5px] text-ink-500">
            {t('settings.ai.translation-budget')}
            <input
              data-testid="settings-ai-translation-budget"
              type="number"
              min={0}
              max={5000000}
              step={10000}
              value={translationBudgetChars}
              onChange={(event) =>
                void updateSettings({
                  translationBudgetChars: Math.max(0, Math.round(Number(event.target.value) || 0))
                })
              }
              className={`mt-1 ${INPUT_CLASS}`}
            />
            <span className="mt-1 block text-[10px] text-ink-300">
              {t('settings.ai.translation-budget-hint')}
            </span>
          </label>
        </div>

        {needsKey ? (
          <label className="mt-3 block text-[11.5px] text-ink-500">
            {t('settings.ai.key')}
            <div className="mt-1 flex gap-2">
              <input
                data-testid="settings-ai-key"
                type="password"
                value={keyDraft}
                onChange={(event) => setKeyDraft(event.target.value)}
                placeholder={status?.hasKey === true ? t('settings.ai.key-placeholder-saved') : t('settings.ai.key-placeholder')}
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
              />
              <button
                type="button"
                data-testid="settings-ai-save"
                disabled={busy}
                onClick={() => void saveAi()}
                className="h-9 shrink-0 rounded-lg bg-ink-900 px-3 text-[12px] font-medium text-paper-100 disabled:opacity-45"
              >
                {t('common.save')}
              </button>
            </div>
          </label>
        ) : (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              data-testid="settings-ai-save"
              disabled={busy}
              onClick={() => void saveAi()}
              className="h-9 shrink-0 rounded-lg bg-ink-900 px-3 text-[12px] font-medium text-paper-100 disabled:opacity-45"
            >
              {t('common.save')}
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-400">
          <span data-testid="settings-ai-key-state">{keyState}</span>
          {needsKey && status?.hasKey === true ? (
            <button
              type="button"
              data-testid="settings-ai-key-clear"
              disabled={busy}
              onClick={() => void clearKey()}
              className="text-rose-500 hover:underline disabled:opacity-45"
            >
              {t('settings.ai.clear-key')}
            </button>
          ) : null}
          <span>{t('settings.ai.key-hint')}</span>
        </div>

        {showDictionary ? (
        <div className="mt-4 border-t border-ink-100/70 pt-4">
          <div className="flex items-center justify-between gap-4">
            <p className="min-w-0 text-[13.5px] font-semibold tracking-tight text-ink-900">
              {t('settings.dictionary.title')}
            </p>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                data-testid="settings-dictionary-choose"
                disabled={busy}
                onClick={() => void chooseDictionaryDir()}
                className="flex h-8 items-center gap-1 rounded-full border border-ink-100 px-2.5 text-[11px] text-ink-600 hover:border-ink-300 disabled:opacity-45"
              >
                <FolderIcon size={12} />
                {t('settings.dictionary.choose')}
              </button>
              <button
                type="button"
                data-testid="settings-dictionary-refresh"
                disabled={busy || dictionaryDir.trim().length === 0}
                aria-label={t('settings.dictionary.refresh')}
                title={t('settings.dictionary.refresh')}
                onClick={() => void refreshDictionary()}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-ink-100 text-ink-500 hover:border-ink-300 disabled:opacity-45"
              >
                <RefreshIcon size={12} />
              </button>
            </div>
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
            {t('settings.dictionary.desc')}
          </p>
          <p
            data-testid="settings-dictionary-status"
            data-count={dictionary?.dictionaries.length ?? 0}
            className="mt-2 truncate text-[11px] text-ink-400"
            title={dictionaryDir}
          >
            {dictionaryDir.trim().length === 0
              ? t('settings.dictionary.empty')
              : dictionary === null
                ? t('settings.dictionary.loading')
                : t('settings.dictionary.loaded', {
                    count: dictionary.dictionaries.length,
                    words: dictionary.totalWords
                  })}
          </p>
          {dictionary !== null && dictionary.errors.length > 0 ? (
            <p className="mt-1 line-clamp-2 text-[10.5px] text-amber-600" title={dictionary.errors.map((item) => `${item.file}: ${item.message}`).join('\n')}>
              {t('settings.dictionary.errors', { count: dictionary.errors.length })}
            </p>
          ) : null}
        </div>
        ) : null}

        {message !== null ? (
          <p className="mt-3 text-[11px] text-ink-500" data-testid="settings-ai-message">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  )
}

export function DictionarySettingsSection(): JSX.Element {
  const dictionaryDir = useAppStore((state) => state.dictionaryDir)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [dictionary, setDictionary] = useState<DictionaryStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.reader.dictionary
        .status()
        .then((next) => {
          if (!cancelled) setDictionary(next)
        })
        .catch(() => {
          if (!cancelled) setDictionary(null)
        })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [dictionaryDir])

  async function chooseDictionaryDir(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const picked = await window.reader.dictionary.chooseDir()
      if (picked === null) return
      await updateSettings({ dictionaryDir: picked })
      setDictionary(await window.reader.dictionary.refresh())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function refreshDictionary(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      setDictionary(await window.reader.dictionary.refresh())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
          {t('settings.dictionary.title')}
        </h2>
      </div>
      <div className="rounded-card border-2 border-ink-900 bg-surface p-5 shadow-hard">
        <div className="flex items-center justify-between gap-4">
          <p className="min-w-0 text-[13.5px] font-semibold tracking-tight text-ink-900">
            {t('settings.dictionary.title')}
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              data-testid="settings-dictionary-choose"
              disabled={busy}
              onClick={() => void chooseDictionaryDir()}
              className="flex h-8 items-center gap-1 rounded-full border border-ink-100 px-2.5 text-[11px] text-ink-600 hover:border-ink-300 disabled:opacity-45"
            >
              <FolderIcon size={12} />
              {t('settings.dictionary.choose')}
            </button>
            <button
              type="button"
              data-testid="settings-dictionary-refresh"
              disabled={busy || dictionaryDir.trim().length === 0}
              aria-label={t('settings.dictionary.refresh')}
              title={t('settings.dictionary.refresh')}
              onClick={() => void refreshDictionary()}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-ink-100 text-ink-500 hover:border-ink-300 disabled:opacity-45"
            >
              <RefreshIcon size={12} />
            </button>
          </div>
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">{t('settings.dictionary.desc')}</p>
        <p
          data-testid="settings-dictionary-status"
          data-count={dictionary?.dictionaries.length ?? 0}
          className="mt-2 truncate text-[11px] text-ink-400"
          title={dictionaryDir}
        >
          {dictionaryDir.trim().length === 0
            ? t('settings.dictionary.empty')
            : dictionary === null
              ? t('settings.dictionary.loading')
              : t('settings.dictionary.loaded', {
                  count: dictionary.dictionaries.length,
                  words: dictionary.totalWords
                })}
        </p>
        {dictionary !== null && dictionary.errors.length > 0 ? (
          <p className="mt-1 line-clamp-2 text-[10.5px] text-amber-600">
            {t('settings.dictionary.errors', { count: dictionary.errors.length })}
          </p>
        ) : null}
        {message !== null ? <p className="mt-3 text-[11px] text-ink-500">{message}</p> : null}
      </div>
    </section>
  )
}
