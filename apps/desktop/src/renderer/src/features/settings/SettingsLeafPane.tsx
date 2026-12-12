import { t } from '@/lib/i18n'
import type { SettingsLeafKey, SettingsLeafItem } from '@/components/SettingsDock'
import { LookFontLeaf, LookMotionLeaf, LookShelfLeaf, LookThemeLeaf } from './AppearanceLeaves'
import {
  ReadAidsLeaf,
  ReadAudioLeaf,
  ReadAutoLeaf,
  ReadComicLeaf,
  ReadCommonLeaf,
  ReadNovelLeaf,
  ReadRulesLeaf
} from './ReadingLeaves'
import { SmartAiLeaf, SmartImgLeaf, SmartOcrLeaf, SmartPluginsLeaf } from './PluginLeaves'
import { AboutLeaf, AppLockLeaf, AutoUpdateLeaf, LogsLeaf } from './AboutLeaves'
import { DataCacheLeaf, DataLocLeaf } from './DataLeaves'
import { BackupLeaf, TransferIoLeaf, TransferSyncLeaf } from './TransferLeaves'
import { LanAccessLeaf, LanOpdsLeaf } from './LanLeaves'

/**
 * 叶子路由：渲染传入的那一片叶子。
 *
 * 桌面与窄屏共用：一级栏选组，组内**全部叶子**按顺序各渲染一次、连成一条
 * 可滚动的列（点「外观」就能从主题一路翻到动效），所以这里只负责「一片叶子长什么样」。
 */
export function SettingsLeafPane({ leaf }: { leaf: SettingsLeafKey }): JSX.Element {
  switch (leaf) {
    case 'look.theme':
      return <LookThemeLeaf />
    case 'look.font':
      return <LookFontLeaf />
    case 'look.shelf':
      return <LookShelfLeaf />
    case 'look.motion':
      return <LookMotionLeaf />
    case 'read.common':
      return <ReadCommonLeaf />
    case 'read.comic':
      return <ReadComicLeaf />
    case 'read.novel':
      return <ReadNovelLeaf />
    case 'read.audio':
      return <ReadAudioLeaf />
    case 'read.auto':
      return <ReadAutoLeaf />
    case 'read.aids':
      return <ReadAidsLeaf />
    case 'read.rules':
      return <ReadRulesLeaf />
    case 'smart.ai':
      return <SmartAiLeaf />
    case 'smart.img':
      return <SmartImgLeaf />
    case 'smart.ocr':
      return <SmartOcrLeaf />
    case 'smart.plugins':
      return <SmartPluginsLeaf />
    case 'data.loc':
      return <DataLocLeaf />
    case 'data.cache':
      return <DataCacheLeaf />
    case 'transfer.io':
      return <TransferIoLeaf />
    case 'transfer.backup':
      return <BackupLeaf />
    case 'transfer.sync':
      return <TransferSyncLeaf />
    case 'lan.access':
      return <LanAccessLeaf />
    case 'lan.opds':
      return <LanOpdsLeaf />
    case 'about.info':
      return <AboutLeaf />
    case 'about.update':
      return <AutoUpdateLeaf />
    case 'about.logs':
      return <LogsLeaf />
    case 'about.lock':
      return <AppLockLeaf />
  }
}

/**
 * 一片叶子的标题 + 内容（给「整组连续渲染」用的独立壳）。
 */
export function SettingsLeafSection({ leaf }: { leaf: SettingsLeafItem }): JSX.Element {
  return (
    <section data-settings-leaf={leaf.key} data-settings-leaf-mounted="true">
      <h3 className="mb-2 text-title-2 text-ink-900">{t(leaf.labelKey)}</h3>
      <SettingsLeafPane leaf={leaf.key} />
    </section>
  )
}
