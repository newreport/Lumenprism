import type { SettingsLeafKey } from '@/components/SettingsDock'
import {
  LookFontLeaf,
  LookMotionLeaf,
  LookShelfLeaf,
  LookThemeLeaf
} from './AppearanceLeaves'
import {
  ReadAidsLeaf,
  ReadAudioLeaf,
  ReadAutoLeaf,
  ReadComicLeaf,
  ReadCommonLeaf,
  ReadNovelLeaf,
  ReadPdfLeaf,
  ReadRulesLeaf
} from './ReadingLeaves'
import {
  SmartAiLeaf,
  SmartExportLeaf,
  SmartImgLeaf,
  SmartOcrLeaf,
  SmartPluginsLeaf
} from './PluginLeaves'
import { LibFilesLeaf, LibNetLeaf, LibScanLeaf, LibShareLeaf } from './SourceLeaves'
import {
  DataAboutLeaf,
  DataBackupLeaf,
  DataCacheLeaf,
  DataLocLeaf,
  DataLockLeaf,
  DataLogsLeaf,
  DataSyncLeaf
} from './DataLeaves'

/**
 * 叶子路由：只挂载当前叶子，非当前叶子的子树不进 DOM。
 * 设置组件里有 IO / 订阅（日志、AI 状态、扫描进度），全部挂着会白跑。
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
    case 'read.pdf':
      return <ReadPdfLeaf />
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
    case 'smart.export':
      return <SmartExportLeaf />
    case 'lib.scan':
      return <LibScanLeaf />
    case 'lib.net':
      return <LibNetLeaf />
    case 'lib.share':
      return <LibShareLeaf />
    case 'lib.files':
      return <LibFilesLeaf />
    case 'data.loc':
      return <DataLocLeaf />
    case 'data.cache':
      return <DataCacheLeaf />
    case 'data.backup':
      return <DataBackupLeaf />
    case 'data.sync':
      return <DataSyncLeaf />
    case 'data.lock':
      return <DataLockLeaf />
    case 'data.logs':
      return <DataLogsLeaf />
    case 'data.about':
      return <DataAboutLeaf />
  }
}
