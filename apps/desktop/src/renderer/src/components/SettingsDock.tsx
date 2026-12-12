import type { SVGProps } from 'react'
import { cn } from '@/lib/cn'
import { useT } from '@/lib/i18n'
import { BookIcon, FolderTreeIcon, GridIcon, NetworkIcon, ServerIcon, SparkIcon } from './icons'

/**
 * 设置页一级栏目的 key。
 *
 * 顺序即渲染顺序，是对外契约：`data-dock-key` 的取值集合由 GUI 冒烟断言锁定，
 * 新增栏目只能往后追加，不能重排或改名。
 */
export type SettingsDockKey = 'appearance' | 'reading' | 'plugins' | 'sources' | 'data' | 'lan'

/** P1 的 29 个设置叶子；id 以 `组.项` 命名，是规格 4.10.2 的对外契约。 */
export type SettingsLeafKey =
  | 'look.theme'
  | 'look.font'
  | 'look.shelf'
  | 'look.motion'
  | 'read.common'
  | 'read.comic'
  | 'read.novel'
  | 'read.pdf'
  | 'read.audio'
  | 'read.auto'
  | 'read.aids'
  | 'read.rules'
  | 'smart.ai'
  | 'smart.img'
  | 'smart.ocr'
  | 'smart.plugins'
  | 'smart.export'
  | 'lib.scan'
  | 'lib.net'
  | 'lib.share'
  | 'lib.files'
  | 'data.loc'
  | 'data.cache'
  | 'data.backup'
  | 'data.sync'
  | 'data.lock'
  | 'data.logs'
  | 'data.about'
  | 'lan.access'

export interface SettingsLeafItem {
  key: SettingsLeafKey
  labelKey: string
}

export interface SettingsLeafGroup {
  key: SettingsDockKey
  labelKey: string
  leaves: readonly SettingsLeafItem[]
}

/**
 * 组 → 叶子。顺序即展示顺序，叶子 id 迁到这里之后旧的一级 key 只作为组存在。
 * 默认叶子取每组第一项：进设置页永远落在一个有内容的叶子上，不留空态。
 */
export const SETTINGS_LEAF_GROUPS: readonly SettingsLeafGroup[] = [
  {
    key: 'appearance',
    labelKey: 'settings.dock.appearance',
    leaves: [
      { key: 'look.theme', labelKey: 'settings.leaf.look.theme' },
      { key: 'look.font', labelKey: 'settings.leaf.look.font' },
      { key: 'look.shelf', labelKey: 'settings.leaf.look.shelf' },
      { key: 'look.motion', labelKey: 'settings.leaf.look.motion' }
    ]
  },
  {
    key: 'reading',
    labelKey: 'settings.dock.reading',
    leaves: [
      { key: 'read.common', labelKey: 'settings.leaf.read.common' },
      { key: 'read.comic', labelKey: 'settings.leaf.read.comic' },
      { key: 'read.novel', labelKey: 'settings.leaf.read.novel' },
      { key: 'read.pdf', labelKey: 'settings.leaf.read.pdf' },
      { key: 'read.audio', labelKey: 'settings.leaf.read.audio' },
      { key: 'read.auto', labelKey: 'settings.leaf.read.auto' },
      { key: 'read.aids', labelKey: 'settings.leaf.read.aids' },
      { key: 'read.rules', labelKey: 'settings.leaf.read.rules' }
    ]
  },
  {
    key: 'plugins',
    labelKey: 'settings.dock.plugins',
    leaves: [
      { key: 'smart.ai', labelKey: 'settings.leaf.smart.ai' },
      { key: 'smart.img', labelKey: 'settings.leaf.smart.img' },
      { key: 'smart.ocr', labelKey: 'settings.leaf.smart.ocr' },
      { key: 'smart.plugins', labelKey: 'settings.leaf.smart.plugins' },
      { key: 'smart.export', labelKey: 'settings.leaf.smart.export' }
    ]
  },
  {
    key: 'sources',
    labelKey: 'settings.dock.sources',
    leaves: [
      { key: 'lib.scan', labelKey: 'settings.leaf.lib.scan' },
      { key: 'lib.net', labelKey: 'settings.leaf.lib.net' },
      { key: 'lib.share', labelKey: 'settings.leaf.lib.share' },
      { key: 'lib.files', labelKey: 'settings.leaf.lib.files' }
    ]
  },
  {
    key: 'data',
    labelKey: 'settings.dock.data',
    leaves: [
      { key: 'data.loc', labelKey: 'settings.leaf.data.loc' },
      { key: 'data.cache', labelKey: 'settings.leaf.data.cache' },
      { key: 'data.backup', labelKey: 'settings.leaf.data.backup' },
      { key: 'data.sync', labelKey: 'settings.leaf.data.sync' },
      { key: 'data.lock', labelKey: 'settings.leaf.data.lock' },
      { key: 'data.logs', labelKey: 'settings.leaf.data.logs' },
      { key: 'data.about', labelKey: 'settings.leaf.data.about' }
    ]
  },
  {
    key: 'lan',
    labelKey: 'settings.dock.lan',
    leaves: [{ key: 'lan.access', labelKey: 'settings.web.title' }]
  }
]

/** 组的默认叶子 = 第一项。 */
export function defaultLeafOf(group: SettingsDockKey): SettingsLeafKey {
  return SETTINGS_LEAF_GROUPS.find((item) => item.key === group)?.leaves[0]?.key ?? 'look.theme'
}

/** 叶子 id 反查所在组；旧 QA 传组 key 时也能回退到默认叶子。 */
export function groupOfLeaf(leaf: string): SettingsDockKey | null {
  const found = SETTINGS_LEAF_GROUPS.find((group) => group.leaves.some((item) => item.key === leaf))
  return found?.key ?? null
}

/** dock 项图标签名，与 `./icons` 里导出的图标完全一致，避免逆变不兼容。 */
type DockIcon = (props: SVGProps<SVGSVGElement> & { size?: number }) => JSX.Element

export interface SettingsDockItem {
  key: SettingsDockKey
  /** 栏目名的词条 key（渲染时经 `t()` 取译文，模块加载期不能取） */
  labelKey: string
  /** 悬停提示的词条 key，一句话说明这一栏放什么 */
  hintKey: string
  icon: DockIcon
}

/**
 * 六个一级栏目。顺序固定（外观 → 阅读 → 插件 → 挂载源 → 数据 → 局域网）。
 *
 * 存的是**词条 key 而不是译文**：模块级的常量数组在 import 时就求值了，
 * 那时候界面语言可能还没从 settings.json 读回来 —— 存译文会永久钉死在启动语言上。
 *
 * 为什么「阅读」不做默认第一项：dock 上的视觉顺序按「先看长相、再看怎么翻」
 * 组织，而默认选中项单独由 SettingsView 的 useState 决定（= reading）。
 */
export const SETTINGS_DOCK_ITEMS: readonly SettingsDockItem[] = [
  {
    key: 'appearance',
    labelKey: 'settings.dock.appearance',
    hintKey: 'settings.dock.appearance-hint',
    icon: GridIcon
  },
  {
    key: 'reading',
    labelKey: 'settings.dock.reading',
    hintKey: 'settings.dock.reading-hint',
    icon: BookIcon
  },
  {
    key: 'plugins',
    labelKey: 'settings.dock.plugins',
    hintKey: 'settings.dock.plugins-hint',
    icon: SparkIcon
  },
  {
    key: 'sources',
    labelKey: 'settings.dock.sources',
    hintKey: 'settings.dock.sources-hint',
    icon: FolderTreeIcon
  },
  {
    key: 'data',
    labelKey: 'settings.dock.data',
    hintKey: 'settings.dock.data-hint',
    icon: ServerIcon
  },
  {
    key: 'lan',
    labelKey: 'settings.dock.lan',
    hintKey: 'settings.dock.lan-hint',
    icon: NetworkIcon
  }
]

export interface SettingsLeafNavProps {
  group: SettingsDockKey
  active: SettingsLeafKey
  onChange: (leaf: SettingsLeafKey) => void
  narrow: boolean
}

/** 当前组的叶子列表；非当前组不渲染，保证同一时刻只有一棵可见的设置树。 */
export function SettingsLeafNav({ group, active, onChange, narrow }: SettingsLeafNavProps): JSX.Element {
  const t = useT()
  const leaves = SETTINGS_LEAF_GROUPS.find((item) => item.key === group)?.leaves ?? []
  return (
    <nav
      aria-label={t('settings.leaf.aria-label')}
      data-testid="settings-leaves"
      className={cn(
        narrow
          ? 'flex w-full max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap pb-1'
          : 'flex w-[176px] shrink-0 flex-col gap-1 pt-1'
      )}
    >
      {leaves.map((leaf) => {
        const selected = active === leaf.key
        return (
          <button
            key={leaf.key}
            type="button"
            data-testid="settings-leaf-item"
            data-leaf-key={leaf.key}
            aria-current={selected ? 'page' : undefined}
            onClick={() => onChange(leaf.key)}
            className={cn(
              'shrink-0 text-left text-footnote transition-colors',
              narrow
                ? cn(
                    'h-8 rounded-full border-2 px-3',
                    selected ? 'border-accent bg-accent-soft font-semibold text-accent-deep' : 'border-transparent text-ink-500'
                  )
                : cn(
                    'border-l-2 py-1.5 pl-3 pr-2',
                    selected
                      ? 'border-ink-900 font-semibold text-ink-900'
                      : 'border-transparent text-ink-500 hover:text-ink-900'
                  )
            )}
          >
            {t(leaf.labelKey)}
          </button>
        )
      })}
    </nav>
  )
}

export interface SettingsDockProps {
  /** 当前选中的栏目 key */
  active: SettingsDockKey
  /** 切换栏目 */
  onChange: (key: SettingsDockKey) => void
  /** 窄屏：横向 chip 条；否则左侧 168px 竖向 dock */
  narrow: boolean
}

/**
 * 设置页左侧导航 dock。
 *
 * 用 `<button type="button">` 而不是 `<a href>`：设置页没有路由，
 * 栏目切换是纯组件内状态，锚点会污染 history 且带来「点了却整页跳转」的错觉。
 *
 * 选中态用 `aria-current="page"`，未选中时**不写该属性**（而不是写 `aria-current="false"`）：
 * 断言按「有 / 无」判定，`false` 也会命中 `[aria-current]` 选择器。
 */
export function SettingsDock({ active, onChange, narrow }: SettingsDockProps): JSX.Element {
  const t = useT()
  return (
    <nav
      aria-label={t('settings.dock.aria-label')}
      data-testid="settings-dock"
      className={cn(
        narrow
          ? // 窄屏：顶部横向 chip 条。overflow-x-auto + 每个 chip shrink-0，
            // 让溢出发生在 dock 内部横向滚动，不撑破页面宽度。
            'flex w-full max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap pb-1'
          : 'flex w-[168px] shrink-0 flex-col gap-0.5 pt-1'
      )}
    >
      {SETTINGS_DOCK_ITEMS.map((item) => {
        const Icon = item.icon
        const selected = active === item.key
        return (
          <button
            key={item.key}
            type="button"
            data-testid="settings-dock-item"
            data-dock-key={item.key}
            aria-current={selected ? 'page' : undefined}
            title={t(item.hintKey)}
            onClick={() => onChange(item.key)}
            className={cn(
              'flex items-center gap-2 font-medium transition-colors',
              narrow
                ? 'h-8 shrink-0 rounded-full border-2 px-3 text-footnote'
                : 'h-9 w-full rounded-card border-2 px-2.5 text-callout text-left',
              selected
                ? 'border-accent bg-accent-soft font-semibold text-accent-deep shadow-hard-sm'
                : 'border-transparent text-ink-500 hover:bg-surface/50 hover:text-ink-900'
            )}
          >
            <Icon size={14} className={selected ? 'text-accent-deep' : 'text-ink-300'} />
            <span className="truncate">{t(item.labelKey)}</span>
          </button>
        )
      })}
    </nav>
  )
}
