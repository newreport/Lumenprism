import { t } from '@/lib/i18n'
import { Button } from '@/ui'
import { AiDictionarySection } from '@/components/AiDictionarySection'
import { ImageEnhanceSettings } from '@/components/ImageEnhanceSettings'
import { PluginSettingsSection } from '@/components/PluginSettingsSection'
import { useSettings } from './model'
import { SettingsCard, SettingsCardTitle, SettingsDivider, SettingsSection } from './kit'

export function SmartAiLeaf(): JSX.Element {
  return (
    <AiDictionarySection showDictionary={false} />
  )
}

export function SmartImgLeaf(): JSX.Element {
  return (
    <SettingsCard>
      <ImageEnhanceSettings plain />
    </SettingsCard>
  )
}

export function SmartOcrLeaf(): JSX.Element {
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.leaf.smart.ocr')}
        description={t('settings.leaf.smart.ocr-note')}
      />
    </SettingsCard>
  )
}

export function SmartPluginsLeaf(): JSX.Element {
  return (
    <SettingsSection title={t('settings.dock.plugins')}>
      <PluginSettingsSection />
    </SettingsSection>
  )
}

export function SmartExportLeaf(): JSX.Element {
  const { pushRoute } = useSettings()
  return (
    <SettingsCard>
      <SettingsCardTitle
        title={t('settings.leaf.smart.export')}
        description={t('settings.leaf.smart.export-note')}
      />
      <Button
        variant="primary"
        className="mt-4"
        onClick={() => pushRoute({ name: 'notes', view: 'export' })}
      >
        {t('p1.notes.export-now')}
      </Button>
    </SettingsCard>
  )
}
