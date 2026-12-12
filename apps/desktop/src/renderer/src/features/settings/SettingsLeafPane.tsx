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
import { LanAccessLeaf } from './LanLeaves'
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
    case 'lan.access':
      return <LanAccessLeaf />
  }
}

/** 未挂载时的兜底高度；一旦某片叶子被实测过，就用它自己的高度回填。 */
const PLACEHOLDER_HEIGHT = 460

/** 跨路由切换保留实测高度：再次进设置页时，未挂载的叶子占位不再从 460 跳一下。 */
const measuredLeafHeights = new Map<SettingsLeafKey, number>()

/**
 * 一片叶子在瀑布流里的容器。
 *
 * - `content-visibility:auto` 让浏览器跳过屏外绘制；
 * - `IntersectionObserver` 以滚动容器为 root、600px 提前量**只挂不卸**：
 *   滚过去的叶子保留 DOM，回滚时不会再出现「占位 → 真内容」的高度跳变；
 * - 未挂载时用该叶子上次实测高度（没有则 460）占位，避免滚动条乱跳。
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
  const [placeholderHeight, setPlaceholderHeight] = useState(
    () => measuredLeafHeights.get(leaf.key) ?? PLACEHOLDER_HEIGHT
  )

  useEffect(() => {
    const node = hostRef.current
    if (node === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry?.isIntersecting !== true) return
        // 挂载一次就永久保留：卸载重挂是设置页滚动闪烁的根因。
        setMounted(true)
        observer.disconnect()
      },
      { root: rootRef.current, rootMargin: '600px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [rootRef])

  useEffect(() => {
    if (!mounted) return
    const node = hostRef.current
    if (node === null) return
    const observer = new ResizeObserver(() => {
      const height = Math.round(node.getBoundingClientRect().height)
      if (height <= 0) return
      measuredLeafHeights.set(leaf.key, height)
      setPlaceholderHeight((current) => (Math.abs(current - height) < 1 ? current : height))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [leaf.key, mounted])

  // 挂载后也保留实测高度：content-visibility:auto 屏外会启用尺寸包含，
  // 没有 contain-intrinsic-size 时高度会塌成 0，回滚就再跳一次。
  const style: CSSProperties = {
    contentVisibility: 'auto',
    containIntrinsicSize: `auto ${placeholderHeight}px`
  }

  return (
    <div
      ref={hostRef}
      data-settings-leaf={leaf.key}
      data-settings-leaf-mounted={mounted ? 'true' : 'false'}
      className="mb-7 scroll-mt-4"
      style={style}
    >
      <h3 className="mb-2 text-title-2 text-ink-900">{t(leaf.labelKey)}</h3>
      {mounted ? (
        <SettingsLeafPane leaf={leaf.key} />
      ) : (
        <div aria-hidden="true" style={{ height: placeholderHeight }} />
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
