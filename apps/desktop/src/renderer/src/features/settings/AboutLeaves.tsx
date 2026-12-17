import { useEffect, useState } from 'react'
import { t } from '@/lib/i18n'
import { Button } from '@/ui'
import { AppLockSection } from '@/components/AppLockSection'
import { LogSection } from '@/components/LogSection'
import { UpdateSection } from '@/components/UpdateSection'
import { LicenseTextDialog, type LicenseKind } from './LicenseTextDialog'
import { SettingsCard, SettingsCardTitle, SettingsDivider } from './kit'

/**
 * 关于：应用名、版本、一句话定位与安全说明。
 *
 * 版本号问主进程要（`window.reader.update.version()`），不在渲染层写死：
 * 写死一份就等于多发版时多一个会忘记改的地方；dev 下 `app.getVersion()`
 * 会串成 Electron 版本，主进程那边已经做了纠正。
 */
export function AboutLeaf(): JSX.Element {
  const [version, setVersion] = useState('')
  const [licenseKind, setLicenseKind] = useState<LicenseKind | null>(null)
  useEffect(() => {
    let alive = true
    void window.reader.update
      .version()
      .then((value) => {
        if (alive) setVersion(value)
      })
      .catch(() => {
        // 拿不到版本不影响这一页的其他内容
      })
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsCard>
        <SettingsCardTitle
          title={t('app.title')}
          description={t('settings.about.version', { APP_VERSION: version === '' ? '—' : version })}
        />
        <SettingsDivider />
        <ul className="space-y-2 text-callout leading-relaxed text-ink-500">
          <li className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            {t('settings.about.s0')}
          </li>
        </ul>
      </SettingsCard>
      <SettingsCard>
        <SettingsCardTitle title={t('settings.about.license-title')} />
        <SettingsDivider />
        <p className="text-callout leading-relaxed text-ink-500">
          {t('settings.about.license-body')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setLicenseKind('agpl')}
            data-testid="about-agpl-button"
          >
            {t('settings.about.license-agpl-action')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setLicenseKind('notices')}
            data-testid="about-notices-button"
          >
            {t('settings.about.license-notices-action')}
          </Button>
        </div>
      </SettingsCard>
      <p className="text-center text-caption leading-relaxed text-ink-400">
        {t('settings.about.security')}
      </p>
      <LicenseTextDialog kind={licenseKind} onClose={() => setLicenseKind(null)} />
    </div>
  )
}

/** 更新：查 GitHub Releases（公开接口；私有仓库会明确说明查不到）。 */
export function AutoUpdateLeaf(): JSX.Element {
  return <UpdateSection />
}

/** 运行日志：尾部 / 导出 / 清空。 */
export function LogsLeaf(): JSX.Element {
  return <LogSection />
}

/** 应用锁：启动口令。 */
export function AppLockLeaf(): JSX.Element {
  return <AppLockSection />
}
