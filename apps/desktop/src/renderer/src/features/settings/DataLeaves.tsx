import { t } from '@/lib/i18n'
import { DataSection } from '@/components/DataSection'
import { CacheSection } from '@/components/CacheSection'
import { BackupSection } from '@/components/BackupSection'
import { SyncSection } from '@/components/SyncSection'
import { AppLockSection } from '@/components/AppLockSection'
import { LogSection } from '@/components/LogSection'
import { SettingsCard, SettingsCardTitle, SettingsDivider, SettingsSection } from './kit'

const APP_VERSION = '0.1.0'

export function DataLocLeaf(): JSX.Element {
  return <DataSection part="location" />
}

export function DataCacheLeaf(): JSX.Element {
  return <CacheSection />
}

export function DataBackupLeaf(): JSX.Element {
  return <BackupSection />
}

export function DataSyncLeaf(): JSX.Element {
  return <SyncSection />
}

export function DataLockLeaf(): JSX.Element {
  return <AppLockSection />
}

export function DataLogsLeaf(): JSX.Element {
  return <LogSection />
}

export function DataAboutLeaf(): JSX.Element {
  return (
    <div className="flex w-full flex-col gap-4">
      <SettingsSection title={t('settings.about.title')}>
        <SettingsCard>
          <SettingsCardTitle
            title={t('app.title')}
            description={t('settings.about.version', { APP_VERSION })}
          />
          <SettingsDivider />
          <ul className="space-y-2 text-callout leading-relaxed text-ink-500">
            <li className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
              {t('settings.about.s0')}
            </li>
            <li className="flex items-center gap-2 text-ink-400">
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300" />
              {t('settings.about.s1')}
            </li>
            <li className="flex items-center gap-2 text-ink-400">
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300" />
              {t('settings.about.s2')}
            </li>
          </ul>
        </SettingsCard>
      </SettingsSection>
      <p className="text-center text-caption leading-relaxed text-ink-400">
        {t('settings.about.security')}
      </p>
    </div>
  )
}
