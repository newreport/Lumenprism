import { Button } from '@/ui'
import { t } from '@/lib/i18n'

/**
 * 局域网「直达链接」行：`http://<ip>:<port>/#/p=<token>`。
 *
 * - token 只来自主进程 `webServer.status()`（本机窗口），Web 侧 status 恒为 null；
 * - 默认掩码显示，点「显示」后才露出完整 token（与令牌本身的显隐一致）；
 * - 复制按钮复制的是完整链接，不受掩码影响；
 * - 片段 `#/p=` 不会发给服务器，令牌不进访问日志；令牌轮换后旧链接自动失效。
 *
 * 纯展示组件：启停 / 轮换 / 复制逻辑仍在 `WebAccessSettingsSection`，
 * 这里不新增任何 IPC。
 */
const TOKEN_MASK = '•••••'

interface WebAccessDirectLinkProps {
  urls: readonly string[]
  token: string | null
  /** 令牌是否处于明文显示状态（父组件的 tokenShown）。 */
  revealed: boolean
  onCopy: (text: string) => void
}

export function WebAccessDirectLink({
  urls,
  token,
  revealed,
  onCopy
}: WebAccessDirectLinkProps): JSX.Element | null {
  if (token === null || urls.length === 0) return null

  return (
    <div className="mt-4" data-testid="web-access-direct-link">
      <p className="text-footnote font-semibold text-ink-700">{t('settings.web.direct-link')}</p>
      <ul className="mt-1.5 space-y-1.5">
        {urls.map((url) => {
          const link = `${url}#/p=${token}`
          const shown = revealed ? link : `${url}#/p=${TOKEN_MASK}`
          return (
            <li
              key={url}
              data-testid="web-access-direct-link-row"
              className="flex flex-wrap items-center gap-2"
            >
              <span className="min-w-0 flex-1 break-all font-mono text-footnote text-ink-700">
                {shown}
              </span>
              <Button
                variant="quiet"
                size="sm"
                icon="copy"
                onClick={() => onCopy(link)}
                data-testid="web-access-direct-link-copy"
              >
                {t('common.copy')}
              </Button>
            </li>
          )
        })}
      </ul>
      <p className="mt-1 text-footnote leading-relaxed text-ink-500">
        {t('settings.web.direct-link-hint')}
      </p>
    </div>
  )
}
