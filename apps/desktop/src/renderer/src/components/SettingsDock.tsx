import type { SVGProps } from 'react'
import { cn } from '@/lib/cn'
import { useT } from '@/lib/i18n'
import { BookIcon, FolderTreeIcon, GridIcon, ImportIcon, InfoIcon, NetworkIcon, ServerIcon, SparkIcon } from './icons'

/**
 * 设置页一级栏目的 key。
 *
 * 顺序即渲染顺序，是对外契约：`data-dock-key` 的取值集合由 GUI 冒烟断言锁定。
 *
 * 2026-12 重排：挂载源不再是设置里的一栏（书库 → 管理书源统一管理，本地 / 远程 /
 * 网络书库都在那里）；「共享服务」拆开，OPDS 归到局域网，笔记导出与备份/恢复
 * 合成「导入与导出」；「关于 / 更新 / 运行日志 / 应用锁」合成「关于与更新」。
 * 第三批重排（用户口径）：「数据与缓存」改名「存储」并前移到插件之后，
 * 「多设备同步」从存储搬到导入与导出 ——
 * 「看长相 → 怎么翻 → 装什么 → 存在哪 → 怎么连 → 进什么出什么 → 关于」。
 */
export type SettingsDockKey =
  | 'appearance'
  | 'reading'
  | 'plugins'
  | 'data'
  | 'lan'
  | 'transfer'
  | 'about'

/**
 * 26 个设置叶子；id 以 `组.项` 命名，是规格 4.10.2 的对外契约。
 *
 * 2026-12 删掉的叶子：`read.pdf`（无任何可改项）、`lib.scan` / `lib.net` /
 * `lib.files`（与书库 → 管理书源重复，或只有一段说明没有控件）、
 * `lib.share`（拆成 transfer.io + lan.opds）、`smart.export`（与 transfer.io 重复
 * 的笔记导出跳转）、`data.backup` / `data.lock` / `data.logs` / `data.about`
 * （分别搬到 transfer.backup 与 about.*）。
 *
 * 第三批：`data.sync` 迁出存储组，改名 `transfer.sync` —— 它与「备份与恢复」
 * 里的 WebDAV 快照是两条互补的链路（见 transfer 组注释），放在一起才讲得清。
 */
export type SettingsLeafKey =
  | 'look.theme'
  | 'look.font'
  | 'look.shelf'
  | 'look.motion'
  | 'read.common'
  | 'read.comic'
  | 'read.novel'
  | 'read.audio'
  | 'read.auto'
  | 'read.aids'
  | 'read.rules'
  | 'smart.ai'
  | 'smart.img'
  | 'smart.ocr'
  | 'smart.plugins'
  | 'data.loc'
  | 'data.cache'
  | 'transfer.io'
  | 'transfer.backup'
  | 'transfer.sync'
  | 'lan.access'
  | 'lan.opds'
  | 'about.info'
  | 'about.update'
  | 'about.logs'
  | 'about.lock'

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
      { key: 'smart.plugins', labelKey: 'settings.leaf.smart.plugins' }
    ]
  },
  {
    key: 'data',
    labelKey: 'settings.dock.data',
    leaves: [
      { key: 'data.loc', labelKey: 'settings.leaf.data.loc' },
      { key: 'data.cache', labelKey: 'settings.leaf.data.cache' }
    ]
  },
  {
    key: 'lan',
    labelKey: 'settings.dock.lan',
    leaves: [
      { key: 'lan.access', labelKey: 'settings.web.title' },
      { key: 'lan.opds', labelKey: 'settings.leaf.lan.opds' }
    ]
  },
  /*
   * 导入与导出：出（笔记导出）→ 整库回滚（备份与恢复）→ 日常增量（多设备同步）。
   *
   * 为什么「备份与恢复」和「多设备同步」放在同一组：两者共用同一套 WebDAV 地址与
   * 凭据，但**不是同一件事**，也不互相替代 ——
   *   · 备份与恢复 = 整库时间点快照，用来「退回到某一天」，会替换整个数据库；
   *   · 多设备同步 = 阅读状态（进度 / 书签 / 标注 / 会话 / 设置）按实体合并，
   *     只补差量、不覆盖全库，用来「两台机器读同一本书」。
   * 放一起是为了让用户在一屏里看清分工，而不是让它们合成一个功能。
   */
  {
    key: 'transfer',
    labelKey: 'settings.dock.transfer',
    leaves: [
      { key: 'transfer.io', labelKey: 'settings.leaf.transfer.io' },
      { key: 'transfer.backup', labelKey: 'settings.leaf.transfer.backup' },
      { key: 'transfer.sync', labelKey: 'settings.leaf.transfer.sync' }
    ]
  },
  {
    key: 'about',
    labelKey: 'settings.dock.about',
    leaves: [
      { key: 'about.lock', labelKey: 'settings.leaf.about.lock' },
      { key: 'about.logs', labelKey: 'settings.leaf.about.logs' },
      { key: 'about.update', labelKey: 'settings.leaf.about.update' },
      { key: 'about.info', labelKey: 'settings.leaf.about.info' }
    ]
  }
]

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
 * 七个一级栏目。顺序固定（外观 → 阅读 → 插件 → 存储 → 局域网 → 导入与导出 → 关于与更新）。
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
  },
  {
    key: 'transfer',
    labelKey: 'settings.dock.transfer',
    hintKey: 'settings.dock.transfer-hint',
    icon: ImportIcon
  },
  {
    key: 'about',
    labelKey: 'settings.dock.about',
    hintKey: 'settings.dock.about-hint',
    icon: InfoIcon
  }
]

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
