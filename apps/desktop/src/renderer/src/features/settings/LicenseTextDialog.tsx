import { useEffect, useState } from 'react'
import { t } from '@/lib/i18n'
import { Button, Dialog } from '@/ui'

/**
 * 关于页的只读许可全文弹层。
 *
 * AGPL-3.0 全文（根 LICENSE）与 THIRD_PARTY_NOTICES.md 在构建期以 `?raw` 内联并按需分包，
 * 不依赖 Electron 文件系统 / 主进程 IPC，因此浏览器（web 桥）同样可用。
 * 弹层内只有滚动与关闭，不提供任何编辑入口。
 */
export type LicenseKind = 'agpl' | 'notices'

const RAW_LOADERS: Record<LicenseKind, () => Promise<{ default: string }>> = {
  agpl: () => import('../../../../../../../LICENSE?raw'),
  notices: () => import('../../../../../../../THIRD_PARTY_NOTICES.md?raw')
}

export function LicenseTextDialog({
  kind,
  onClose
}: {
  kind: LicenseKind | null
  onClose: () => void
}): JSX.Element | null {
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (kind === null) return
    let alive = true
    setText('')
    setFailed(false)
    RAW_LOADERS[kind]()
      .then((module) => {
        if (alive) setText(module.default)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [kind])

  if (kind === null) return null

  const title =
    kind === 'agpl'
      ? t('settings.about.license-agpl-title')
      : t('settings.about.license-notices-title')

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      closeLabel={t('common.close')}
      testId={kind === 'agpl' ? 'license-agpl-dialog' : 'license-notices-dialog'}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {failed ? (
        <p className="text-callout text-red-700">{t('settings.about.license-load-failed')}</p>
      ) : text === '' ? (
        <p className="text-callout text-ink-500">{t('common.loading')}</p>
      ) : (
        <div
          className="lp-license-scroll max-h-[62vh] overflow-auto pr-1"
          data-testid="license-text-body"
        >
          <pre className="whitespace-pre-wrap break-words font-sans text-caption leading-relaxed text-ink-700">
            {text}
          </pre>
        </div>
      )}
    </Dialog>
  )
}
