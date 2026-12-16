import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import type { Route } from '@/store/slices/route'
import { railRouteFor, type RailKey } from './railRoutes'
import { preloadRouteChunk, type RouteChunkKey } from './routeChunks'

interface RailItem {
  key: RailKey
  label: string
  icon: IconName
  /** 图标盘外圈的颜色环；空串 = 中性无色环（设置项） */
  ring: string
  /** 悬停 / 聚焦时预热的 chunk；书库常驻，不需要预热 */
  chunk?: RouteChunkKey
}

/**
 * 一级栏：78px 图标条，固定六项，任何页面都不隐藏。
 * 每一项都是单入口：具体子页由 AppSubSidebar 与路由决定，这里不展开二级。
 *
 * 六色靠图标盘外圈的彩色环区分，盘本身一律「纸白底 + 主文字色」：
 * 这是全库唯一保证前景压在底上读得清的一对令牌（浅色纸面 = 近黑字，
 * 深色纸面 = 近白字）。早先盘用 bg-cN 彩底、图标继承按钮的
 * text-accent-contrast / text-ink-700，换来两种翻车：选中项白底白图标，
 * 赛博主题里霓虹彩底配浅色图标（对比度 1.1，等于看不见）。
 * 想让盘重新上色，必须同时提供成对的 on-color，不能只换底色。
 */
export function AppRail(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const pushRoute = useAppStore((state) => state.pushRoute)

  const items: RailItem[] = [
    { key: 'library', label: t('shell.rail.library'), icon: 'book', ring: 'ring-c2' },
    { key: 'continue', label: t('shell.rail.continue'), icon: 'play', ring: 'ring-c3', chunk: 'continue' },
    { key: 'notes', label: t('shell.rail.notes'), icon: 'note', ring: 'ring-c5', chunk: 'notes' },
    { key: 'organize', label: t('shell.rail.organize'), icon: 'tag', ring: 'ring-c6', chunk: 'organize' },
    { key: 'stats', label: t('shell.rail.stats'), icon: 'chart', ring: 'ring-c4', chunk: 'stats' },
    { key: 'settings', label: t('shell.rail.settings'), icon: 'sliders', ring: '', chunk: 'settings' }
  ]

  return (
    <nav
      aria-label={t('shell.rail.label')}
      data-lp-rail
      className="bg-dots lp-rail flex w-rail shrink-0 flex-col items-center gap-2 border-r-2 border-ink-900 py-3"
    >
      {items.map((item) => {
        const active = route.name === item.key
        return (
          <button
            key={item.key}
            type="button"
            data-rail={item.key}
            aria-current={active ? 'page' : undefined}
            aria-label={item.label}
            title={item.label}
            onPointerEnter={() => {
              if (item.chunk !== undefined) preloadRouteChunk(item.chunk)
            }}
            onFocus={() => {
              if (item.chunk !== undefined) preloadRouteChunk(item.chunk)
            }}
            onClick={() => {
              if (active) return
              pushRoute(railRouteFor(item.key, route, sources))
            }}
            className={cn(
              'lp-pressable lp-rail-item flex h-[62px] w-[60px] flex-col items-center justify-center gap-1 rounded-item border-2 text-caption font-semibold transition-[transform,box-shadow,background-color] duration-hover',
              active
                ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard'
                : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-surface'
            )}
          >
            <span
              /*
               * 盘底与图标色成对写死：`bg-surface` + `text-ink-900`。
               * 选中时靠按钮的 accent 底 + 硬投影区分，未选中时靠外圈彩环区分。
               * 别再用 accent-contrast 压 surface / paper / cream。
               *
               * 圆角走 `rounded-item`（不用 rounded-full）：内置 18px / 黏土 26px /
               * Y2K 32px 在 32px 的盘上都已经是正圆，而粗野的 2px 会真的变成方块 ——
               * 硬写 rounded-full 会让「0 圆角」主题下留一颗圆钉子。
               */
              className={cn(
                'grid h-8 w-8 place-items-center rounded-item border-2 border-ink-900 bg-surface text-ink-900',
                active ? '' : item.ring === '' ? '' : cn('ring-2', item.ring)
              )}
            >
              <Icon name={item.icon} size={20} />
            </span>
            <span className="max-w-full truncate px-1">{item.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

