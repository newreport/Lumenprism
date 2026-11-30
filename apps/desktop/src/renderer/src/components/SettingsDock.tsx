import type { SVGProps } from 'react'
import { cn } from '@/lib/cn'
import { useT } from '@/lib/i18n'
import { BookIcon, FolderTreeIcon, GridIcon, ServerIcon, SparkIcon } from './icons'

/**
 * 设置页一级栏目的 key。
 *
 * 顺序即渲染顺序，是对外契约：`data-dock-key` 的取值集合由 GUI 冒烟断言锁定，
 * 新增栏目只能往后追加，不能重排或改名。
 */
export type SettingsDockKey = 'appearance' | 'reading' | 'plugins' | 'sources' | 'data'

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
 * 五个一级栏目。顺序固定（外观 → 阅读 → 插件 → 挂载源 → 数据）。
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
                ? 'h-8 shrink-0 rounded-full px-3 text-[12px]'
                : 'h-9 w-full rounded-md px-2.5 text-[13px] text-left',
              selected
                ? cn(
                    'bg-surface/85 text-ink-900 shadow-card',
                    narrow ? 'border border-ink-900/10' : 'border border-surface/70'
                  )
                : 'border border-transparent text-ink-500 hover:bg-surface/50 hover:text-ink-900'
            )}
          >
            <Icon size={14} className={selected ? 'text-accent' : 'text-ink-300'} />
            <span className="truncate">{t(item.labelKey)}</span>
          </button>
        )
      })}
    </nav>
  )
}
