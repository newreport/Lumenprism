import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { t } from '@/lib/i18n'
import type { SettingsLeafKey, SettingsLeafItem } from '@/components/SettingsDock'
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
 * 叶子路由：只挂载传入的叶子。
 *
 * 桌面瀑布流由 `SettingsLeafSlots` 按组传入多片；窄屏仍只挂当前一片。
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

/** 未挂载时的占位高度；滚到 600px 内立刻换成真内容。 */
const PLACEHOLDER_HEIGHT = 460

/**
 * 一片叶子在瀑布流里的容器。
 *
 * - `content-visibility:auto` + `contain-intrinsic-size` 让浏览器跳过屏外绘制；
 * - `IntersectionObserver` 以滚动容器为 root、600px 提前量挂载/卸载；
 * - 未挂载时保留固定占位，避免滚动条在 28 片叶子之间来回跳。
 */
export function SettingsLeafSlot({
  leaf,
  rootRef
}: {
  leaf: SettingsLeafItem
  rootRef: RefObject<HTMLDivElement | null>
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const node = hostRef.current
    if (node === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry !== undefined) setMounted(entry.isIntersecting)
      },
      { root: rootRef.current, rootMargin: '600px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [rootRef])

  const style = {
    contentVisibility: 'auto',
    containIntrinsicSize: `auto ${PLACEHOLDER_HEIGHT}px`
  } as CSSProperties

  return (
    <div
      ref={hostRef}
      data-settings-leaf={leaf.key}
      data-settings-leaf-mounted={mounted ? 'true' : 'false'}
      className="mb-7 scroll-mt-4"
      style={style}
    >
      <h3 className="mb-2 text-subhead font-extrabold tracking-tight text-ink-900">{t(leaf.labelKey)}</h3>
      {mounted ? (
        <SettingsLeafPane leaf={leaf.key} />
      ) : (
        <div aria-hidden="true" style={{ height: PLACEHOLDER_HEIGHT }} />
      )}
    </div>
  )
}

/** 按组渲染多片叶子；每片独立懒挂载，互不牵连。 */
export function SettingsLeafSlots({
  leaves,
  rootRef
}: {
  leaves: readonly SettingsLeafItem[]
  rootRef: RefObject<HTMLDivElement | null>
}): JSX.Element {
  return (
    <>
      {leaves.map((leaf) => (
        <SettingsLeafSlot key={leaf.key} leaf={leaf} rootRef={rootRef} />
      ))}
    </>
  )
}
