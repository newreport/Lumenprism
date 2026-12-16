import { useRef, useState } from 'react'
import {
  SETTINGS_DOCK_ITEMS,
  SETTINGS_LEAF_GROUPS,
  SettingsDock,
  type SettingsDockKey,
  type SettingsLeafKey
} from '@/components/SettingsDock'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { Button, Dialog } from '@/ui'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { SettingsProvider, useSettingsModel } from './features/settings/model'
import { SettingsLeafPane } from './features/settings/SettingsLeafPane'

function groupOfLeaf(leaf: SettingsLeafKey): SettingsDockKey {
  return (
    SETTINGS_LEAF_GROUPS.find((group) => group.leaves.some((item) => item.key === leaf))?.key ??
    'reading'
  )
}

/** 设置页每次打开都落在「阅读」：这是导航契约，不跨次记忆上次停留的栏目。 */
const DEFAULT_SETTINGS_LEAF: SettingsLeafKey = 'read.common'

/**
 * 设置页壳层。
 *
 * 一级目录（6 栏）只负责导航：点「外观」，右侧就把外观这一组的所有叶子
 * （主题 → 字体 → 书架 → 动效）连续铺成一条可滚动的列；点「阅读」，右侧
 * 就是通用 → 漫画 → 小说 → 朗读 → 自动阅读 → 辅助 → 文本规则。
 *
 * 2026-12 两轮口径合并后的结论：
 * - 「外观的东西只应该在外观里」→ 不再把 6 组叶子铺成一条长瀑布流；
 * - 「外观的一级菜单里可以在主题到动效之间翻」→ 也不再要求逐片点二级项，
 *   组内叶子全部挂载，滚动即可从第一片翻到最后一片。
 */
export function SettingsView(): JSX.Element {
  const { state, actions, shell } = useSettingsModel()
  // 第十一批：设置当前组存进 store（`mobileSettingsGroup`）。手机树用它做两级导航，
  // 桌面树用它做「切档回来还停在同一组」——两边共一个字段，切档断言才立得住。
  const storedGroup = useAppStore((store) => store.mobileSettingsGroup)
  const setStoredGroup = useAppStore((store) => store.setMobileSettingsGroup)
  const [active, setActive] = useState<SettingsDockKey>(
    () => storedGroup ?? groupOfLeaf(DEFAULT_SETTINGS_LEAF)
  )
  const { pending, setPending, editing, setEditing, removing, confirmRemove } = shell
  const scrollRef = useRef<HTMLDivElement>(null)

  const group = SETTINGS_LEAF_GROUPS.find((item) => item.key === active)
  const groupLabel = t(group?.labelKey ?? 'common.settings')
  const groupHint = t(
    SETTINGS_DOCK_ITEMS.find((dock) => dock.key === active)?.hintKey ?? 'settings.dock.reading-hint'
  )
  const leaves = group?.leaves ?? []

  function changeGroup(next: SettingsDockKey): void {
    if (next === active) {
      // 再点一次当前栏目 = 回到这一栏顶部，等于「从第一片叶子重新看」
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setActive(next)
    setStoredGroup(next)
    // 换栏回到顶部：上一栏滚到一半的位置对下一栏没有意义
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }

  return (
    <SettingsProvider state={state} actions={actions}>
      <div className="flex h-full flex-col bg-confetti" data-testid="settings-page">
        <header
          data-testid="settings-header"
          className="shrink-0 border-b-2 border-ink-900 bg-confetti px-page pb-4 pt-6"
        >
          <div className="lp-settings-header-inner mx-auto flex w-full max-w-[1180px] flex-wrap items-end justify-between gap-3">
            <div className="min-w-[10rem] flex-1">
              <h1 className="text-large-title text-ink-900">{t('shell.rail.settings')}</h1>
              <p className="mt-1 text-callout text-ink-500">{`${groupLabel} · ${groupHint}`}</p>
            </div>
          </div>
        </header>

        <div ref={scrollRef} className="lp-scroll min-h-0 flex-1 overflow-y-auto" data-lp-scroll>
          <div className="mx-auto w-full max-w-[1180px] px-page pb-[7.5rem] pt-6">
            <div className="lp-settings-body-grid grid grid-cols-[168px_minmax(0,1fr)] gap-8">
              <aside className="min-w-0">
                <div className="sticky top-0 pt-1">
                  <SettingsDock active={active} onChange={changeGroup} narrow={false} />
                </div>
              </aside>
              <div className="min-w-0" data-testid="settings-pane" data-pane-key={active}>
                <header className="mb-6 border-b-2 border-ink-900/10 pb-3">
                  <h2 className="text-title-1 text-ink-900">{groupLabel}</h2>
                  <p className="mt-1 text-callout text-ink-500">{groupHint}</p>
                </header>
                <div className="flex flex-col gap-10" data-testid="settings-leaves" data-leaf-count={leaves.length}>
                  {leaves.map((leaf) => (
                    <section
                      key={leaf.key}
                      id={`settings-leaf-${leaf.key}`}
                      data-settings-leaf={leaf.key}
                      data-settings-leaf-mounted="true"
                      className="min-w-0 scroll-mt-4"
                    >
                      <h3 className="mb-3 text-title-2 text-ink-900">{t(leaf.labelKey)}</h3>
                      <SettingsLeafPane leaf={leaf.key} />
                    </section>
                  ))}
                </div>
              </div>
            </div>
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
