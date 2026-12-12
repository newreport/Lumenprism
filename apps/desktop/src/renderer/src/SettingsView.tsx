import { useEffect, useRef, useState } from 'react'
import {
  SETTINGS_DOCK_ITEMS,
  SETTINGS_LEAF_GROUPS,
  SettingsDock,
  SettingsLeafNav,
  defaultLeafOf,
  type SettingsDockKey,
  type SettingsLeafKey
} from '@/components/SettingsDock'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { Button, Dialog } from '@/ui'
import { t } from '@/lib/i18n'
import { SettingsProvider, useSettingsModel } from './features/settings/model'
import { SettingsLeafPane, SettingsLeafSlots } from './features/settings/SettingsLeafPane'

function leafLabelOf(group: SettingsDockKey, leaf: SettingsLeafKey): string {
  const found = SETTINGS_LEAF_GROUPS.find((item) => item.key === group)?.leaves.find((item) => item.key === leaf)
  return found === undefined ? t('common.settings') : t(found.labelKey)
}

function groupOfLeaf(leaf: SettingsLeafKey): SettingsDockKey {
  return (
    SETTINGS_LEAF_GROUPS.find((group) => group.leaves.some((item) => item.key === leaf))?.key ??
    'reading'
  )
}

/** 设置页每次打开都落在「阅读」：这是导航契约，不跨次记忆上次停留的叶子。 */
const DEFAULT_SETTINGS_LEAF: SettingsLeafKey = defaultLeafOf('reading')

/**
 * 设置页壳层。
 *
 * 桌面：左侧 168px 一级 dock 固定，右侧把 6 组 29 片叶子按组纵向铺开；
 * 页头与左栏 sticky，叶子由 `SettingsLeafSlot` 在视口 600px 内懒挂载。
 * 窄屏：保留原来的「横向 chip + 单叶」行为，不把手机宽度也变成瀑布流。
 */
export function SettingsView(): JSX.Element {
  const model = useSettingsModel()
  const [active, setActive] = useState<SettingsDockKey>(() => groupOfLeaf(DEFAULT_SETTINGS_LEAF))
  const [leaf, setLeaf] = useState<SettingsLeafKey>(DEFAULT_SETTINGS_LEAF)
  const { narrow, pending, setPending, editing, setEditing, removing, confirmRemove } = model
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const groupRefs = useRef<Record<string, HTMLElement | null>>({})
  const didInitRef = useRef(false)
  /** 程序化切组后仍允许「按实测偏移重钉」的窗口；用户一旦滚动或按键就解除。 */
  const armedGroupRef = useRef<SettingsDockKey | null>(null)
  const targetScrollTopRef = useRef<number | null>(null)
  const anchorOffsetRef = useRef<number | null>(null)
  const rePinInFlightRef = useRef(false)

  const group = SETTINGS_LEAF_GROUPS.find((item) => item.key === active)
  const groupLabel = t(group?.labelKey ?? 'common.settings')
  const activeLeafLabel = leafLabelOf(active, leaf)

  function anchorOffsetOf(node: HTMLElement): number {
    const content = contentRef.current
    if (content === null) return node.offsetTop
    return node.getBoundingClientRect().top - content.getBoundingClientRect().top
  }

  function disarmPin(): void {
    armedGroupRef.current = null
    targetScrollTopRef.current = null
    anchorOffsetRef.current = null
    rePinInFlightRef.current = false
  }

  function pinGroup(key: SettingsDockKey): void {
    const node = groupRefs.current[key]
    const root = scrollRef.current
    if (node === null || node === undefined || root === null) return
    /*
     * 自己算目标位置，而不是 `scrollIntoView`：
     * - 目标值可以在滚动事件里逐像素核对，用来区分「这次滚动是定位」还是「用户动了」；
     * - `scrollIntoView` 的平滑/瞬时行为由浏览器决定，重钉时可能叠两次。
     * `scroll-mt-6`（24px）是组头与滚动口之间的既有留白，必须保留。
     */
    const margin = Number.parseFloat(window.getComputedStyle(node).scrollMarginTop) || 0
    const top = Math.max(
      0,
      root.scrollTop + node.getBoundingClientRect().top - root.getBoundingClientRect().top - margin
    )
    armedGroupRef.current = key
    anchorOffsetRef.current = anchorOffsetOf(node)
    rePinInFlightRef.current = true
    root.scrollTo({ top, behavior: 'auto' })
    targetScrollTopRef.current = root.scrollTop
    requestAnimationFrame(() => {
      rePinInFlightRef.current = false
    })
  }

  function changeGroup(next: SettingsDockKey): void {
    setActive(next)
    setLeaf(defaultLeafOf(next))
    if (narrow) return
    pinGroup(next)
  }

  useEffect(() => {
    if (narrow) return
    const root = scrollRef.current
    const content = contentRef.current
    if (root === null || content === null) return
    let frame = 0

    const update = (): void => {
      frame = 0
      const top = root.getBoundingClientRect().top + 96
      let nextGroup: SettingsDockKey = SETTINGS_LEAF_GROUPS[0]!.key
      for (const item of SETTINGS_LEAF_GROUPS) {
        const node = groupRefs.current[item.key]
        if (node !== undefined && node !== null && node.getBoundingClientRect().top <= top) nextGroup = item.key
      }
      setActive((current) => (current === nextGroup ? current : nextGroup))

      const currentGroup = SETTINGS_LEAF_GROUPS.find((item) => item.key === nextGroup)
      if (currentGroup === undefined) return
      let nextLeaf: SettingsLeafKey = currentGroup.leaves[0]!.key
      for (const item of currentGroup.leaves) {
        const node = root.querySelector<HTMLElement>(`[data-settings-leaf="${item.key}"]`)
        if (node !== null && node.getBoundingClientRect().top <= top) nextLeaf = item.key
      }
      setLeaf((current) => (current === nextLeaf ? current : nextLeaf))
    }

    const onScroll = (): void => {
      const target = targetScrollTopRef.current
      if (armedGroupRef.current !== null && target !== null) {
        /*
         * 只认「自己写进去的那个 scrollTop」。差 2px 以内是浏览器取整；
         * 超出的每一次滚动都当作非程序写入，立刻解除 armed —— 用户滚动后
         * 上方叶子再变高也不能把页面抢回组头。
         */
        if (Math.abs(root.scrollTop - target) <= 2) {
          rePinInFlightRef.current = false
        } else {
          disarmPin()
        }
      }
      if (frame !== 0) return
      frame = requestAnimationFrame(update)
    }

    /*
     * 懒挂载 / 叶子实测高度回填会改变上方偏移。只在 armed 窗口内、并且
     * 滚动位置仍停在上次程序化目标时复钉；用户已经接管滚动就不碰。
     */
    const observer = new ResizeObserver(() => {
      const key = armedGroupRef.current
      if (key === null || rePinInFlightRef.current) return
      const node = groupRefs.current[key]
      const target = targetScrollTopRef.current
      if (node === null || node === undefined || target === null) return
      if (Math.abs(root.scrollTop - target) > 2) {
        disarmPin()
        return
      }
      const offset = anchorOffsetOf(node)
      const previous = anchorOffsetRef.current
      if (previous !== null && Math.abs(offset - previous) >= 0.5) {
        pinGroup(key)
      } else {
        anchorOffsetRef.current = offset
      }
    })
    observer.observe(content)

    root.addEventListener('scroll', onScroll, { passive: true })
    root.addEventListener('wheel', disarmPin, { passive: true })
    root.addEventListener('pointerdown', disarmPin)
    root.addEventListener('keydown', disarmPin)
    if (!didInitRef.current) {
      // 既有契约默认落在「阅读」：瀑布流从顶部开始会让滚动检测把外观判成当前组，
      // 所以首帧把阅读组滚到顶部，再交给滚动检测接管。
      didInitRef.current = true
      pinGroup(groupOfLeaf(DEFAULT_SETTINGS_LEAF))
    } else {
      update()
    }
    return () => {
      observer.disconnect()
      root.removeEventListener('scroll', onScroll)
      root.removeEventListener('wheel', disarmPin)
      root.removeEventListener('pointerdown', disarmPin)
      root.removeEventListener('keydown', disarmPin)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [narrow])

  return (
    <SettingsProvider value={model}>
      <div className="flex h-full flex-col bg-confetti" data-testid="settings-page">
        <header
          data-testid="settings-header"
          className="shrink-0 border-b-2 border-ink-900 bg-confetti px-page pb-4 pt-6"
        >
          <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-end justify-between gap-3">
            <div className="min-w-[10rem] flex-1">
              <h1 className="text-large-title text-ink-900">
                {narrow ? activeLeafLabel : t('shell.rail.settings')}
              </h1>
              {narrow ? <p className="mt-1 text-callout text-ink-500">{groupLabel}</p> : null}
            </div>
            {narrow ? (
              <div className="flex w-full flex-col gap-2">
                <SettingsDock active={active} onChange={changeGroup} narrow />
                <SettingsLeafNav group={active} active={leaf} onChange={setLeaf} narrow />
              </div>
            ) : null}
          </div>
        </header>

        <div
          ref={scrollRef}
          className="lp-scroll min-h-0 flex-1 overflow-y-auto"
          // 瀑布流懒挂载会频繁改变上方高度；交给 ResizeObserver 显式重钉，
          // 关掉浏览器 scroll anchoring，避免它偷偷改 scrollTop 让组头越过视口。
          style={{ overflowAnchor: 'none' }}
        >
          {/*
            * 末组「局域网」只有一片叶子，视口 820px 时滚到底也顶不到 24px 留白；
            * 多留 7.5rem 让任意一级栏都能被 pinGroup 停到组头位置，同时不改变卡片间距。
            */}
          <div ref={contentRef} className="mx-auto w-full max-w-[1180px] px-page pb-[7.5rem] pt-6">
            {narrow ? (
              <div data-testid="settings-pane" data-pane-key={active} data-leaf-key={leaf}>
                <SettingsLeafPane leaf={leaf} />
              </div>
            ) : (
              <div className="grid grid-cols-[190px_minmax(0,1fr)] gap-6">
                <aside className="min-w-0">
                  <div className="sticky top-0 pt-1">
                    <SettingsDock active={active} onChange={changeGroup} narrow={false} />
                  </div>
                </aside>
                <div
                  className="min-w-0"
                  data-testid="settings-pane"
                  data-pane-key={active}
                  data-leaf-key={leaf}
                >
                  {SETTINGS_LEAF_GROUPS.map((item) => (
                    <section
                      key={item.key}
                      data-settings-group={item.key}
                      className="pb-2"
                    >
                      <div
                        ref={(node) => {
                          groupRefs.current[item.key] = node
                        }}
                        data-settings-group-anchor={item.key}
                        aria-hidden="true"
                        className="h-0 scroll-mt-6"
                      />
                      <header className="mb-4 border-b-2 border-ink-900/10 pb-2">
                        <h2 className="text-title-1 text-ink-900">{t(item.labelKey)}</h2>
                        <p className="mt-1 text-callout text-ink-500">
                          {t(SETTINGS_DOCK_ITEMS.find((dock) => dock.key === item.key)?.hintKey ?? 'settings.dock.reading-hint')}
                        </p>
                      </header>
                      <SettingsLeafSlots leaves={item.leaves} rootRef={scrollRef} />
                    </section>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={t('settings.sources.remove-title')}
        description={t('settings.sources.remove-desc', { label: pending?.label ?? '' })}
        tone="danger"
        closeLabel={t('common.cancel')}
        testId="settings-remove-source-dialog"
        actions={
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={removing} onClick={() => void confirmRemove()}>
              {removing ? t('settings.sources.removing') : t('settings.sources.confirm-remove')}
            </Button>
          </>
        }
      />

      {editing !== null ? <RemoteMountDialog source={editing} onClose={() => setEditing(null)} /> : null}
    </SettingsProvider>
  )
}
