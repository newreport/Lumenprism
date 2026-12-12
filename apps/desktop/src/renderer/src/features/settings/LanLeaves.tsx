import { t } from '@/lib/i18n'
import { WebAccessSettingsSection } from '@/components/WebAccessSettingsSection'
import { OpdsSettingsSection } from '@/components/InteropSettingsSection'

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

/**
 * OPDS：局域网订阅。
 *
 * 用户问「OPDS 是局域网订阅功能吗，移动到局域网里」—— 是：它让手机 / 平板上的
 * 阅读器用 OPDS 协议订阅这个书库，和「局域网访问」是同一类能力，所以归到这一栏。
 */
export function LanOpdsLeaf(): JSX.Element {
  return <OpdsSettingsSection />
}
