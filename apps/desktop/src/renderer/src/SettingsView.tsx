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
  const groupRefs = useRef<Record<string, HTMLElement | null>>({})
  const didInitRef = useRef(false)

  const group = SETTINGS_LEAF_GROUPS.find((item) => item.key === active)
  const groupLabel = t(group?.labelKey ?? 'common.settings')
  const activeLeafLabel = leafLabelOf(active, leaf)

  function changeGroup(next: SettingsDockKey): void {
    setActive(next)
    setLeaf(defaultLeafOf(next))
    if (narrow) return
    groupRefs.current[next]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  useEffect(() => {
    if (narrow) return
    const root = scrollRef.current
    if (root === null) return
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
      if (frame !== 0) return
      frame = requestAnimationFrame(update)
    }

    root.addEventListener('scroll', onScroll, { passive: true })
    if (!didInitRef.current) {
      // 既有契约默认落在「阅读」：瀑布流从顶部开始会让滚动检测把外观判成当前组，
      // 所以首帧把阅读组滚到顶部，再交给滚动检测接管。
      didInitRef.current = true
      groupRefs.current.reading?.scrollIntoView({ block: 'start' })
    } else {
      update()
    }
    return () => {
      root.removeEventListener('scroll', onScroll)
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

        <div ref={scrollRef} className="lp-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1180px] px-page py-5">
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
                      ref={(node) => {
                        groupRefs.current[item.key] = node
                      }}
                      className="scroll-mt-6 pb-2"
                    >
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
