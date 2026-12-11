import { useEffect, useMemo, useState } from 'react'
import type { BookItem, ReaderTextRules, ReplaceRule, ReplaceScope } from '@reader/core'
import {
  TXT_TOC_PRESETS,
  compileTocPattern,
  previewReplace,
  sanitizeReaderTextRules
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

function newRule(): ReplaceRule {
  return {
    id: `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: '',
    pattern: '',
    replacement: '',
    flags: 'g',
    enabled: true,
    scope: 'global',
    bookId: null
  }
}

function bookLabel(book: BookItem): string {
  return book.title
}

/**
 * 阅读文本规则：TXT 目录规则 + 替换净化（B4-T42/T43）。
 *
 * 规则本身存 settings.json，主进程 NovelService 在打开/阅读/搜索时实时应用；
 * 这里只负责编辑、预览和保存，不直接碰书文件。
 */
export function ReaderTextRulesSection(): JSX.Element {
  const storeRules = useAppStore((state) => state.readerTextRules)
  const books = useAppStore((state) => state.books)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [draft, setDraft] = useState<ReaderTextRules>(storeRules)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [tocSample, setTocSample] = useState(() => t('settings.rules.toc.sample'))
  const [bookQuery, setBookQuery] = useState('')
  const [replaceSample, setReplaceSample] = useState(() => t('settings.rules.replace.sample'))
  const [previewBookId, setPreviewBookId] = useState('')

  useEffect(() => {
    // 其它地方的设置更新不应冲掉用户正在编辑的草稿
    if (!dirty) setDraft(storeRules)
  }, [storeRules, dirty])

  const tocError = useMemo(() => {
    if (draft.txtTocPreset !== 'custom' && draft.txtTocPattern.trim().length === 0) return null
    try {
      compileTocPattern(draft.txtTocPreset, draft.txtTocPattern)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, [draft.txtTocPreset, draft.txtTocPattern])

  const tocHits = useMemo(() => {
    try {
      const regex = compileTocPattern(draft.txtTocPreset, draft.txtTocPattern)
      if (regex === null) return []
      return tocSample
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => {
          regex.lastIndex = 0
          return regex.test(line)
        })
    } catch {
      return []
    }
  }, [draft.txtTocPreset, draft.txtTocPattern, tocSample])

  const replacePreview = useMemo(
    () => previewReplace(replaceSample, draft.replaceRules, previewBookId || undefined, 8),
    [replaceSample, draft.replaceRules, previewBookId]
  )

  /*
   * 大书库（4000+ 本）下，以前两条「按书生效」下拉会把全库书都渲染成 <option>：
   * 一次设置页打开就多出两万多个 DOM 节点，Layout 400ms 起步，用户感知就是
   * 「点设置先卡一下」。这里只渲染前 80 个匹配项，并提供书名搜索；
   * 已选中的书即使不在前 80 个里也保留，不会把当前值弄丢。
   */
  const bookOptions = useMemo(() => {
    const query = bookQuery.trim().toLowerCase()
    const matched =
      query.length === 0
        ? books
        : books.filter((book) =>
            `${book.title} ${book.author ?? ''}`.toLowerCase().includes(query)
          )
    return { list: matched.slice(0, 80), total: matched.length }
  }, [books, bookQuery])

  const withSelectedBook = (bookId: string | null): BookItem[] => {
    if (bookId === null) return bookOptions.list
    const selected = books.find((book) => book.id === bookId)
    if (selected === undefined || bookOptions.list.some((book) => book.id === bookId)) {
      return bookOptions.list
    }
    return [selected, ...bookOptions.list]
  }

  const patch = (next: Partial<ReaderTextRules>): void => {
    setDraft((prev) => ({ ...prev, ...next }))
    setDirty(true)
    setSaved(false)
    setSaveError(null)
  }

  const patchRule = (id: string, next: Partial<ReplaceRule>): void => {
    patch({
      replaceRules: draft.replaceRules.map((rule) =>
        rule.id === id ? { ...rule, ...next } : rule
      )
    })
  }

  const addRule = (): void => {
    patch({ replaceRules: [...draft.replaceRules, newRule()] })
  }

  const removeRule = (id: string): void => {
    patch({ replaceRules: draft.replaceRules.filter((rule) => rule.id !== id) })
  }

  const save = async (): Promise<void> => {
    if (tocError !== null) {
      setSaveError(tocError)
      return
    }
    setSaving(true)
    try {
      const clean = sanitizeReaderTextRules(draft)
      await updateSettings({ readerTextRules: clean })
      setDraft(clean)
      setDirty(false)
      setSaved(true)
      setSaveError(null)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4" data-testid="settings-reader-text-rules">
      <div>
        <p className="text-callout font-semibold tracking-tight text-ink-900">
          {t('settings.rules.toc.title')}
        </p>
        <p className="mt-1 text-caption leading-relaxed text-ink-500">
          {t('settings.rules.toc.desc')}
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('settings.rules.toc.title')}>
        {TXT_TOC_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={draft.txtTocPreset === preset.id}
            data-testid={`settings-toc-preset-${preset.id}`}
            onClick={() => patch({ txtTocPreset: preset.id })}
            className={cn(
              'rounded-full border-2 px-3 py-1.5 text-footnote font-medium transition-colors',
              draft.txtTocPreset === preset.id
                ? 'border-ink-900 bg-ink-900 text-paper-100'
                : 'border-ink-900 bg-surface text-ink-500 hover:border-accent hover:text-ink-700'
            )}
          >
            {t(preset.labelKey)}
          </button>
        ))}
      </div>

      {draft.txtTocPreset === 'custom' && (
        <div>
          <label className="text-caption text-ink-500" htmlFor="toc-custom-pattern">
            {t('settings.rules.toc.custom')}
          </label>
          <input
            id="toc-custom-pattern"
            data-testid="settings-toc-custom-pattern"
            value={draft.txtTocPattern}
            onChange={(event) => patch({ txtTocPattern: event.target.value })}
            placeholder={t('settings.rules.toc.custom-placeholder')}
            className="mt-1 w-full rounded-control border-2 border-ink-900 bg-surface px-3 py-2 font-mono text-footnote text-ink-800 outline-none focus:border-accent"
          />
          {tocError !== null && (
            <p className="mt-1 text-caption text-red-500" data-testid="settings-toc-error">
              {tocError}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-2 md:grid-cols-2">
        <div>
          <label className="text-caption text-ink-500" htmlFor="toc-preview-sample">
            {t('settings.rules.toc.preview-sample')}
          </label>
          <textarea
            id="toc-preview-sample"
            data-testid="settings-toc-preview-sample"
            value={tocSample}
            onChange={(event) => setTocSample(event.target.value)}
            rows={5}
            className="mt-1 w-full resize-y rounded-control border-2 border-ink-900 bg-surface px-3 py-2 text-footnote leading-relaxed text-ink-800 outline-none focus:border-accent"
          />
        </div>
        <div>
          <p className="text-caption text-ink-500">
            {t('settings.rules.toc.preview-result', { count: tocHits.length })}
          </p>
          <div
            className="mt-1 min-h-[104px] rounded-control border-2 border-ink-900 bg-surface px-3 py-2 text-footnote leading-relaxed text-ink-700"
            data-testid="settings-toc-preview-result"
          >
            {tocHits.length === 0 ? (
              <span className="text-ink-400">{t('settings.rules.toc.preview-empty')}</span>
            ) : (
              tocHits.map((line, index) => (
                <p key={`${line}-${index}`} className="truncate">
                  {line}
                </p>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="border-t-2 border-dashed border-dash pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-callout font-semibold tracking-tight text-ink-900">
              {t('settings.rules.replace.title')}
            </p>
            <p className="mt-1 text-caption leading-relaxed text-ink-500">
              {t('settings.rules.replace.desc')}
            </p>
          </div>
          <button
            type="button"
            data-testid="settings-replace-add"
            onClick={addRule}
            className="rounded-full border-2 border-ink-900 px-3 py-1.5 text-footnote font-medium text-ink-700 hover:border-accent"
          >
            {t('settings.rules.replace.add')}
          </button>
        </div>

        {books.length > 80 ? (
          <label className="mt-3 flex flex-wrap items-center gap-2 text-caption text-ink-500">
            <span>{t('settings.rules.replace.book-search')}</span>
            <input
              value={bookQuery}
              onChange={(event) => setBookQuery(event.target.value)}
              data-testid="settings-replace-book-search"
              placeholder={t('settings.rules.replace.book-search-placeholder')}
              className="h-7 min-w-[180px] flex-1 rounded-control border-2 border-ink-900 bg-surface px-2 text-caption text-ink-700 outline-none focus:border-accent"
            />
            <span className="text-footnote text-ink-500">
              {t('settings.rules.replace.book-search-hint', {
                count: bookOptions.total,
                shown: bookOptions.list.length
              })}
            </span>
          </label>
        ) : null}

        {draft.replaceRules.length === 0 ? (
          <p className="mt-3 rounded-control border-2 border-dashed border-dash px-3 py-4 text-center text-footnote text-ink-400">
            {t('settings.rules.replace.empty')}
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {draft.replaceRules.map((rule) => (
              <div
                key={rule.id}
                data-testid={`settings-replace-rule-${rule.id}`}
                className="rounded-sub border-2 border-ink-900 bg-surface p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    aria-label={t('settings.rules.replace.enabled')}
                    onChange={(event) => patchRule(rule.id, { enabled: event.target.checked })}
                    className="h-3.5 w-3.5 accent-ink-900"
                  />
                  <input
                    value={rule.name}
                    onChange={(event) => patchRule(rule.id, { name: event.target.value })}
                    placeholder={t('settings.rules.replace.name')}
                    className="min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-2 py-1 text-footnote text-ink-800 outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => removeRule(rule.id)}
                    className="rounded-control px-2 py-1 text-footnote text-ink-500 hover:bg-ink-50 hover:text-red-500"
                    aria-label={t('settings.rules.replace.delete')}
                  >
                    {t('settings.rules.replace.delete')}
                  </button>
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  <input
                    value={rule.pattern}
                    onChange={(event) => patchRule(rule.id, { pattern: event.target.value })}
                    placeholder={t('settings.rules.replace.pattern')}
                    className="w-full rounded-control border-2 border-ink-900 bg-surface px-2 py-1.5 font-mono text-footnote text-ink-800 outline-none focus:border-accent"
                  />
                  <input
                    value={rule.replacement}
                    onChange={(event) => patchRule(rule.id, { replacement: event.target.value })}
                    placeholder={t('settings.rules.replace.replacement')}
                    className="w-full rounded-control border-2 border-ink-900 bg-surface px-2 py-1.5 font-mono text-footnote text-ink-800 outline-none focus:border-accent"
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-ink-500">
                  <label className="flex items-center gap-1">
                    {t('settings.rules.replace.flags')}
                    <input
                      value={rule.flags}
                      onChange={(event) => patchRule(rule.id, { flags: event.target.value })}
                      className="w-14 rounded-control border-2 border-ink-900 bg-surface px-2 py-1 font-mono text-caption text-ink-700 outline-none focus:border-accent"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    {t('settings.rules.replace.scope')}
                    <select
                      value={rule.scope}
                      onChange={(event) => {
                        const scope = event.target.value as ReplaceScope
                        patchRule(rule.id, {
                          scope,
                          bookId:
                            scope === 'book'
                              ? rule.bookId ?? books[0]?.id ?? null
                              : null
                        })
                      }}
                      className="rounded-control border-2 border-ink-900 bg-surface px-2 py-1 text-caption text-ink-700 outline-none focus:border-accent"
                    >
                      <option value="global">{t('settings.rules.replace.scope-global')}</option>
                      <option value="book">{t('settings.rules.replace.scope-book')}</option>
                    </select>
                  </label>
                  {rule.scope === 'book' && (
                    <select
                      value={rule.bookId ?? ''}
                      onChange={(event) =>
                        patchRule(rule.id, { bookId: event.target.value || null })
                      }
                      className="max-w-[240px] rounded-control border-2 border-ink-900 bg-surface px-2 py-1 text-caption text-ink-700 outline-none focus:border-accent"
                    >
                      {withSelectedBook(rule.bookId).map((book) => (
                        <option key={book.id} value={book.id}>
                          {bookLabel(book)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-2 md:grid-cols-2">
          <div>
            <label className="text-caption text-ink-500" htmlFor="replace-preview-sample">
              {t('settings.rules.replace.preview-sample')}
            </label>
            <textarea
              id="replace-preview-sample"
              data-testid="settings-replace-preview-sample"
              value={replaceSample}
              onChange={(event) => setReplaceSample(event.target.value)}
              rows={5}
              className="mt-1 w-full resize-y rounded-control border-2 border-ink-900 bg-surface px-3 py-2 text-footnote leading-relaxed text-ink-800 outline-none focus:border-accent"
            />
            <label className="mt-2 flex items-center gap-2 text-caption text-ink-500">
              {t('settings.rules.replace.preview-scope')}
              <select
                value={previewBookId}
                onChange={(event) => setPreviewBookId(event.target.value)}
                className="max-w-[260px] rounded-control border-2 border-ink-900 bg-surface px-2 py-1 text-caption text-ink-700 outline-none focus:border-accent"
              >
                <option value="">{t('settings.rules.replace.preview-global-only')}</option>
                {withSelectedBook(previewBookId || null).map((book) => (
                  <option key={book.id} value={book.id}>
                    {bookLabel(book)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <p className="text-caption text-ink-500">
              {t('settings.rules.replace.preview-result', { count: replacePreview.matchCount })}
            </p>
            <div
              className="mt-1 min-h-[104px] rounded-control border-2 border-ink-900 bg-surface px-3 py-2 text-footnote leading-relaxed text-ink-700"
              data-testid="settings-replace-preview-result"
            >
              {replacePreview.matchCount === 0 ? (
                <span className="text-ink-400">{t('settings.rules.replace.preview-empty')}</span>
              ) : (
                replacePreview.samples.map((sample) => (
                  <div key={`${sample.ruleId}-${sample.before}`} className="mb-2 last:mb-0">
                    <p className="text-ink-400">{sample.ruleName}</p>
                    <p className="line-through decoration-ink-300">{sample.before}</p>
                    <p className="text-ink-900">{sample.after}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t-2 border-dashed border-dash pt-4">
        <button
          type="button"
          data-testid="settings-reader-rules-save"
          disabled={saving || !dirty}
          onClick={() => void save()}
          className="rounded-full bg-ink-900 px-4 py-1.5 text-footnote font-medium text-paper-100 disabled:opacity-40"
        >
          {saving ? t('settings.rules.saving') : t('settings.rules.save')}
        </button>
        {saved && !dirty && (
          <span className="text-caption text-emerald-600" data-testid="settings-reader-rules-saved">
            {t('settings.rules.saved')}
          </span>
        )}
        {dirty && !saving && (
          <span className="text-footnote text-ink-500">{t('settings.rules.unsaved')}</span>
        )}
        {saveError !== null && (
          <span className="text-caption text-red-500">{saveError}</span>
        )}
      </div>
    </div>
  )
}
