import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { SegmentedControl } from '@/ui'
import type { OrganizeView } from '@/store/slices/route'
import { OrganizeCollectionsPage } from './OrganizeCollectionsPage'
import { OrganizeHealthPage } from './OrganizeHealthPage'
import { OrganizeTagsPage } from './OrganizeTagsPage'

/** 分段条横向滚动位置：切走整理一级页后再回来仍恢复。 */
const organizeTabScroll = new Map<string, number>()

/**
 * 整理页路由：标签、合集、书库体检是三个独立页面，不再共用一个页面模块 + 分段切换。
 * 桌面端二级栏（OrganizeSub）负责导航；compact/medium 二级栏让位，改用页顶分段控件。
 *
 * 外层结构在所有档位保持一致（分段条默认 hidden，仅触控档由 CSS 显示），
 * 这样拖窗口跨断点时只是 display 变化，页面组件不会重挂载、滚动位置不丢。
 */
export function OrganizeScreen(): JSX.Element {
  const view = useAppStore((state) => (state.route.name === 'organize' ? state.route.view : 'tags'))
  const pushRoute = useAppStore((state) => state.pushRoute)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el === null) return
    const saved = organizeTabScroll.get('organize-tabs')
    if (saved !== undefined) el.scrollLeft = saved
    const onScroll = (): void => {
      organizeTabScroll.set('organize-tabs', el.scrollLeft)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      organizeTabScroll.set('organize-tabs', el.scrollLeft)
    }
  }, [])

  const options: Array<{ value: OrganizeView; label: string }> = [
    { value: 'tags', label: t('organize.sub.tags') },
    { value: 'collections', label: t('organize.sub.collections') },
    { value: 'health', label: t('health.title') }
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="lp-organize-tabs hidden shrink-0 border-b-2 border-ink-900 bg-surface px-page py-2">
        <div ref={scrollRef} className="lp-tabs-scroll overflow-x-auto" data-lp-scroll>
          <SegmentedControl
            label={t('shell.rail.organize')}
            value={view}
            onChange={(next) => pushRoute({ name: 'organize', view: next })}
            options={options}
            testId="organize-view-tabs"
            itemData={(value) => ({ 'data-lp-organize-view': value })}
            className="lp-organize-seg w-max"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {view === 'collections' ? <OrganizeCollectionsPage /> : null}
        {view === 'health' ? <OrganizeHealthPage /> : null}
        {view === 'tags' ? <OrganizeTagsPage /> : null}
      </div>
    </div>
  )
}
