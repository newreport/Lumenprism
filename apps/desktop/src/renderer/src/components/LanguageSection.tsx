/**
 * 设置 → 外观 → 语言（PRD REQ-08.4）。
 *
 * 四个选项**用各自语言自己的写法**（endonym）：English / 简体中文 / 繁體中文 / 日本語。
 * 理由很实际 —— 用户误切到看不懂的语言时，得能凭「这串字我认得」找回来；
 * 若写成「English / Chinese (Simplified) / …」，中文用户切到英文后反而认不出自己的语言。
 *
 * 切换走 `updateSettings({ locale })`：store 会**同步**把新语言推给 i18n 运行时、
 * 再异步落盘 settings.json。所以「点一下立刻整页换语言」不依赖 IPC 往返，
 * 也不需要重启（REQ-08.4）。
 */

import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { LOCALE_LABELS, LOCALES, useLocale, useT } from '@/lib/i18n'

export function LanguageSection(): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushToast = useAppStore((state) => state.pushToast)

  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
        {t('settings.language.title')}
      </h2>
      <div className="rounded-xl2 border border-surface/70 bg-surface/70 p-5 shadow-card backdrop-blur-sm">
        <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">
          {t('settings.language.title')}
        </p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">{t('settings.language.hint')}</p>
        <div
          role="radiogroup"
          aria-label={t('settings.language.aria-label')}
          data-testid="app-locale"
          data-locale-current={locale}
          className="mt-3 flex flex-wrap gap-2"
        >
          {LOCALES.map((option) => {
            const selected = locale === option
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={selected}
                data-locale-choice={option}
                lang={option}
                onClick={() => {
                  if (selected) return
                  void updateSettings({ locale: option })
                  // 提示本身也要用**新**语言（运行时已同步切换，这里取到的一定是新译文）
                  void pushToast(
                    t('settings.language.switched', { language: LOCALE_LABELS[option] }),
                    'success',
                  )
                }}
                className={cn(
                  'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                  selected
                    ? 'border-ink-900 bg-ink-900 text-paper-100'
                    : 'border-ink-100 bg-surface/70 text-ink-500 hover:border-ink-300 hover:text-ink-700',
                )}
              >
                {LOCALE_LABELS[option]}
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
          {t('settings.language.current', { language: LOCALE_LABELS[locale] })}
        </p>
      </div>
    </section>
  )
}
