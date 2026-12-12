import { t } from '@/lib/i18n'
import { WebAccessSettingsSection } from '@/components/WebAccessSettingsSection'
import { PageScaffold } from './PageKit'

/**
 * 局域网访问一级页。
 *
 * 原先藏在「设置 → 挂载源 → 共享服务」里，和 OPDS、笔记导出挤在同一片叶子；
 * 页头已经交代用途，服务卡片只保留状态与操作，不再重复标题。
 */
export function LanAccessScreen(): JSX.Element {
  return (
    <PageScaffold
      title={t('settings.web.title')}
      subtitle={t('settings.web.desc')}
      testid="lan-access-screen"
    >
      <WebAccessSettingsSection />
    </PageScaffold>
  )
}
