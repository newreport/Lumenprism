import { useEffect, useState } from 'react'
import type { UpdateCheckResult } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { useWhenVisible } from '@/lib/useWhenVisible'
import { Button } from '@/ui'

/**
 * 关于与更新 → 更新。
 *
 * 只查 GitHub 的**公开** Releases 接口（用户口径：私有仓库也按公有的做）。
 * 仓库还没公开时接口回 404，这里如实显示「查不到」，不假装已是最新 ——
 * 假装已是最新会让人以为「没更新」，比报错更误导。
 *
 * 打开这一页会自动查一次（每个会话只自动查一次，之后靠按钮），
 * 用户口径是「可以自动检查 GitHub 的版本」。
 */
let autoCheckedThisSession = false

export function UpdateSection(): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const [result, setResult] = useState<UpdateCheckResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 还没点「检查更新」时也要把当前版本显示出来，不然会是「当前版本 v—」
  const [currentVersion, setCurrentVersion] = useState('')
  // 版本读取 / 自动检查都延迟到叶子首次可见；模块级 session 去重语义不变。
  const { ref: sectionRef, visible } = useWhenVisible<HTMLDivElement>()

  useEffect(() => {
    if (!visible) return
    let alive = true
    void window.reader.update
      .version()
      .then((value) => {
        if (alive) setCurrentVersion(value)
      })
      .catch(() => {
        // 拿不到版本不影响检查更新
      })
    return () => {
      alive = false
    }
  }, [visible])

  const check = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setResult(await window.reader.update.check())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  // 自动查一次：叶子首次可见就查，用户不必先点按钮才看到「有没有新版」。
  // 模块级标记保证每个会话只自动查一次（即使叶子被卸载重挂、或先滚走再滚回）。
  useEffect(() => {
    if (!visible) return
    if (autoCheckedThisSession) return
    autoCheckedThisSession = true
    void check()
    // check 只读写本地 state，引用变化无需重跑；是否自动查由会话级标记控制
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const openReleases = (): void => {
    void window.reader.update.openReleases().catch((cause: unknown) => {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    })
  }

  const reasonText = (value: UpdateCheckResult): string => {
    if (value.reason === 'private') return t('settings.update.private')
    if (value.reason === 'http') return t('settings.update.http', { detail: value.message ?? '' })
    if (value.reason === 'network') return t('settings.update.network')
    return value.message ?? ''
  }

  return (
    <div ref={sectionRef} className="flex w-full flex-col gap-3" data-testid="update-section">
      <div className="rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-callout font-semibold text-ink-900">{t('settings.update.title')}</p>
            <p className="mt-1 text-footnote leading-relaxed text-ink-500">
              {t('settings.update.desc', { version: result?.currentVersion ?? currentVersion ?? '—' })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              data-testid="update-check"
              onClick={() => void check()}
            >
              {busy ? t('settings.update.checking') : t('settings.update.check')}
            </Button>
            <Button variant="quiet" size="sm" data-testid="update-open-releases" onClick={openReleases}>
              {t('settings.update.open-releases')}
            </Button>
          </div>
        </div>

        {error !== null ? (
          <p className="mt-3 rounded-control bg-rose-soft px-3 py-2 text-footnote text-rose-deep">{error}</p>
        ) : null}

        {result !== null ? (
          <div className="mt-3 space-y-2" data-testid="update-result" data-update-status={result.status}>
            <p
              className={cn(
                'rounded-control px-3 py-2 text-footnote leading-relaxed',
                result.status === 'outdated'
                  ? 'bg-amber-soft text-amber-deep'
                  : result.status === 'up-to-date'
                    ? 'bg-green-soft text-green-deep'
                    : 'bg-cream text-ink-500'
              )}
            >
              {result.status === 'outdated'
                ? t('settings.update.outdated', { version: result.latestVersion ?? '' })
                : result.status === 'up-to-date'
                  ? t('settings.update.latest')
                  : reasonText(result)}
            </p>
            {result.status === 'outdated' && (result.notes ?? '').trim().length > 0 ? (
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-control bg-cream px-3 py-2 text-caption leading-relaxed text-ink-500 lp-scroll">
                {result.notes}
              </pre>
            ) : null}
            <p className="px-1 text-caption text-ink-400">
              {t('settings.update.checked-at', { time: new Date(result.checkedAt).toLocaleString() })}
            </p>
          </div>
        ) : null}
      </div>
      <p className="px-1 text-caption leading-relaxed text-ink-400">{t('settings.update.hint')}</p>
    </div>
  )
}
