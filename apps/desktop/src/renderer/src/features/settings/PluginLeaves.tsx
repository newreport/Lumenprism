import { t } from '@/lib/i18n'
import { AiDictionarySection } from '@/components/AiDictionarySection'
import { ImageEnhanceSettings } from '@/components/ImageEnhanceSettings'
import { PluginSettingsSection } from '@/components/PluginSettingsSection'
import { SettingsCard, SettingsCardTitle } from './kit'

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
    <div className="flex w-full flex-col gap-4">
      <PluginSettingsSection />
    </div>
  )
}
