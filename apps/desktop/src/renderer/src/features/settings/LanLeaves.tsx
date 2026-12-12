import { t } from '@/lib/i18n'
import { WebAccessSettingsSection } from '@/components/WebAccessSettingsSection'

/**
 * 局域网叶子：说明文字 + 服务卡片。
 *
 * 局域网是设置页的一级栏，不再占应用一级栏；服务卡片自己负责状态与启停，
 * 叶子标题只出现一次，避免和卡片标题重复。
 */
export function LanAccessLeaf(): JSX.Element {
  return (
    <div className="flex w-full flex-col gap-4">
      <p className="text-callout leading-relaxed text-ink-500">{t('settings.web.desc')}</p>
      <WebAccessSettingsSection />
    </div>
  )
}
