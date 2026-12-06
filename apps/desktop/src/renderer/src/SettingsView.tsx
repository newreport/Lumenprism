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

/**
 * 设置页壳层。
 *
 * 桌面：左侧 168px 一级 dock 固定，右侧把 5 组 28 片叶子按组纵向铺开；
 * 页头与左栏 sticky，叶子由 `SettingsLeafSlot` 在视口 600px 内懒挂载。
 * 窄屏：保留原来的「横向 chip + 单叶」行为，不把手机宽度也变成瀑布流。
 */
export function SettingsView(): JSX.Element {
  const model = useSettingsModel()
  const [active, setActive] = useState<SettingsDockKey>('reading')
  const [leaf, setLeaf] = useState<SettingsLeafKey>(defaultLeafOf('reading'))
  const { narrow, pending, setPending, editing, setEditing, removing, confirmRemove } = model
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const groupRefs = useRef<Record<string, HTMLElement | null>>({})
  const didInitRef = useRef(false)
  /** 切组后等待懒挂载落定；落定前一旦上方内容变高，就重钉到组头。 */
  const pendingGroupRef = useRef<SettingsDockKey | null>(null)
  const anchorOffsetRef = useRef<number | null>(null)
  const pinSettledRef = useRef(false)
  const autoPinningRef = useRef(false)
  const pinnedScrollTopRef = useRef<number | null>(null)

  const group = SETTINGS_LEAF_GROUPS.find((item) => item.key === active)
  const groupLabel = t(group?.labelKey ?? 'common.settings')
  const activeLeafLabel = leafLabelOf(active, leaf)

  function anchorOffsetOf(node: HTMLElement): number {
    const content = contentRef.current
    if (content === null) return node.offsetTop
    return node.getBoundingClientRect().top - content.getBoundingClientRect().top
  }

  function pinGroup(key: SettingsDockKey, behavior: ScrollBehavior): void {
    const node = groupRefs.current[key]
    if (node === null || node === undefined) return
    pendingGroupRef.current = key
    pinSettledRef.current = false
    autoPinningRef.current = true
    node.scrollIntoView({ behavior, block: 'start' })
    // 记录的是内容流里的偏移，不受滚动位置影响。
    anchorOffsetRef.current = anchorOffsetOf(node)
    pinnedScrollTopRef.current = scrollRef.current?.scrollTop ?? null
    // 自动定位是同步完成的；下一帧才把 settled 打开，让定位自身产生的
    // scroll 事件被忽略，而用户随后（含 QA 程序化滚动）的第一个 scroll
    // 能立刻释放 pending。
    requestAnimationFrame(() => {
      autoPinningRef.current = false
      if (pendingGroupRef.current === key) pinSettledRef.current = true
    })
  }

  function autoPinGroup(key: SettingsDockKey): void {
    pinGroup(key, 'auto')
  }

  function changeGroup(next: SettingsDockKey): void {
    setActive(next)
    setLeaf(defaultLeafOf(next))
    if (narrow) return
    pinGroup(next, 'auto')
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
      // 切组已经落定后，再出现的滚动只可能来自用户滚轮 / 拖动 / 键盘。
      // 此时释放 pending，让滚动检测接管高亮；程序化重钉自己产生的滚动不算。
      if (
        pendingGroupRef.current !== null &&
        pinSettledRef.current &&
        !autoPinningRef.current
      ) {
        pendingGroupRef.current = null
        anchorOffsetRef.current = null
        pinnedScrollTopRef.current = null
      }
      if (frame !== 0) return
      frame = requestAnimationFrame(update)
    }

    const cancelPin = (): void => {
      pendingGroupRef.current = null
      anchorOffsetRef.current = null
      pinnedScrollTopRef.current = null
      pinSettledRef.current = false
    }

    /*
     * 懒挂载改变上方叶子高度时，ResizeObserver 会在同一帧布局后回调。
     * 此时把目标组头重新钉到滚动口：一次真实的「偏移复核」，不靠 setTimeout 猜时间。
     * 用户滚进组内后 pending 已被 onScroll 释放，这里不会再抢回组头。
     */
    const observer = new ResizeObserver(() => {
      const key = pendingGroupRef.current
      if (key === null) return
      const node = groupRefs.current[key]
      if (node === null || node === undefined) return
      const pinnedTop = pinnedScrollTopRef.current
      if (pinnedTop !== null && Math.abs(root.scrollTop - pinnedTop) > 4) {
        // scrollTop 不再是上次钉住的位置：这是用户 / QA 自己滚了，不是布局变化。
        pendingGroupRef.current = null
        anchorOffsetRef.current = null
        pinnedScrollTopRef.current = null
        pinSettledRef.current = false
        return
      }
      const offset = anchorOffsetOf(node)
      const previous = anchorOffsetRef.current
      if (previous !== null && Math.abs(offset - previous) >= 0.5) {
        autoPinGroup(key)
      }
      anchorOffsetRef.current = anchorOffsetOf(node)
    })
    observer.observe(content)

    root.addEventListener('scroll', onScroll, { passive: true })
    root.addEventListener('wheel', cancelPin, { passive: true })
    root.addEventListener('pointerdown', cancelPin)
    root.addEventListener('keydown', cancelPin)
    if (!didInitRef.current) {
      // 既有契约默认落在「阅读」：瀑布流从顶部开始会让滚动检测把外观判成当前组，
      // 所以首帧把阅读组滚到顶部，再交给滚动检测接管。
      didInitRef.current = true
      pinGroup('reading', 'auto')
    } else {
      update()
    }
    return () => {
      observer.disconnect()
      root.removeEventListener('scroll', onScroll)
      root.removeEventListener('wheel', cancelPin)
      root.removeEventListener('pointerdown', cancelPin)
      root.removeEventListener('keydown', cancelPin)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [narrow])

  return (
    <SettingsProvider value={model}>
      <div className="flex h-full flex-col bg-confetti" data-testid="settings-page">
        <header
          data-testid="settings-header"
          className="shrink-0 border-b-2 border-ink-900 bg-confetti/95 px-page py-4 backdrop-blur"
        >
          <div className="mx-auto flex w-full max-w-[1180px] flex-wrap items-end justify-between gap-3">
            <div className="min-w-[10rem] flex-1">
              <h1 className="text-title-1 font-extrabold tracking-tight text-ink-900">
                {narrow ? activeLeafLabel : groupLabel}
              </h1>
              <p className="mt-1 text-callout text-ink-500">{narrow ? groupLabel : activeLeafLabel}</p>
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
          <div ref={contentRef} className="mx-auto w-full max-w-[1180px] px-page py-5">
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
                        <h2 className="text-title-2 font-extrabold tracking-tight text-ink-900">{t(item.labelKey)}</h2>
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
