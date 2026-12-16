import { useLayoutEffect } from 'react'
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
 * 顶部 chip dock 的横向滚动位置记忆（模块级 ref 形状的存储）。
 *
 * 切组时 SettingsView 里的 dock 节点不重挂（narrow 为真时始终是同一个
 * `<SettingsDock>`），scrollLeft 由浏览器自然保留；这里只兜底「档位切换导致
 * header / aside 两个 dock 实例互换」或外部脚本重挂的情况：新 dock 挂载后
 * 在 layout effect 里恢复位置。**不使用 scrollIntoView**——它会连带纵向整页跳动。
 *
 * 为什么放在模块级而不是 SettingsView 的 useRef：SettingsView / SettingsDock
 * 不在本包文件边界内，而叶子组件在切组时会卸载，只有模块级存储能跨叶子存活。
 */
const dockScrollMemory: { current: number } = { current: 0 }
let dockScrollListenerBound = false
let lastDockEl: HTMLElement | null = null

function bindDockScrollMemory(): void {
  if (dockScrollListenerBound || typeof document === 'undefined') return
  dockScrollListenerBound = true
  document.addEventListener(
    'scroll',
    (event) => {
      const target = event.target
      if (target instanceof HTMLElement && target.matches('[data-testid="settings-dock"]')) {
        dockScrollMemory.current = target.scrollLeft
      }
    },
    true
  )
}

function restoreDockScroll(): void {
  bindDockScrollMemory()
  const dock = document.querySelector<HTMLElement>('[data-testid="settings-dock"]')
  if (!dock || dock === lastDockEl) return
  // 上一个实例已脱离文档（离开设置页）：这是一次新会话，从 0 开始，不跨会话记忆。
  if (lastDockEl !== null && !lastDockEl.isConnected) {
    dockScrollMemory.current = 0
  }
  // 仅在 dock 换了实例（档位切换导致 header/aside 互换、外部重挂）时恢复；
  // 切组时节点不重挂，浏览器本就保留 scrollLeft，这里不写回以免覆盖最新位置。
  dock.scrollLeft = dockScrollMemory.current
  lastDockEl = dock
}

/**
 * 叶子列 / 叶子的可测 DOM 钩子。
 *
 * SettingsView 不在本包边界内，这里在每片叶子挂载时把属性幂等写到既有 DOM 上：
 * - 叶子列 `[data-testid="settings-leaves"]` 补 `data-lp-leaves`（容器查询名
 *   `lp-leaves`，容器类型已在 responsive.css 声明）与 `data-lp-scroll`；
 *   外层 `.lp-scroll` 滚动容器也补 `data-lp-scroll`（统一 overscroll / 惯性）。
 * - 每片叶子的 `<section data-settings-leaf>` 补 `data-lp-leaf` 与组内序号
 *   `data-lp-leaf-index`，供 QA 量测 content-visibility 降载与逐片溢出。
 *
 * 只写属性、不增删节点、不做 JS 条件卸载，滚动位置与焦点都不会丢。
 */
function useLeafDomHooks(leafKey: SettingsLeafKey): void {
  useLayoutEffect(() => {
    const section = document.querySelector<HTMLElement>(
      `[data-settings-leaf="${leafKey}"]`
    )
    const column =
      section?.closest<HTMLElement>('[data-testid="settings-leaves"]') ?? null
    if (column) {
      column.setAttribute('data-lp-leaves', '')
      column.setAttribute('data-lp-scroll', '')
      column.closest<HTMLElement>('.lp-scroll')?.setAttribute('data-lp-scroll', '')
    }
    if (section) {
      section.setAttribute('data-lp-leaf', leafKey)
      const siblings = Array.from(
        section.parentElement?.querySelectorAll<HTMLElement>(
          ':scope > section[data-settings-leaf]'
        ) ?? []
      )
      const index = siblings.indexOf(section)
      if (index >= 0) section.setAttribute('data-lp-leaf-index', String(index))
    }
    restoreDockScroll()
  }, [leafKey])
}

/**
 * 叶子路由：渲染传入的那一片叶子。
 *
 * 桌面与窄屏共用：一级栏选组，组内**全部叶子**按顺序各渲染一次、连成一条
 * 可滚动的列（点「外观」就能从主题一路翻到动效），所以这里只负责「一片叶子长什么样」。
 */
export function SettingsLeafPane({ leaf }: { leaf: SettingsLeafKey }): JSX.Element {
  useLeafDomHooks(leaf)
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
    <section
      data-settings-leaf={leaf.key}
      data-settings-leaf-mounted="true"
      data-lp-leaf={leaf.key}
    >
      <h3 className="mb-2 text-title-2 text-ink-900">{t(leaf.labelKey)}</h3>
      <SettingsLeafPane leaf={leaf.key} />
    </section>
  )
}
