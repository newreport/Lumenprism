import { useState } from 'react'
import { PageScaffold } from '@/features/pages/PageKit'
import {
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
import { SettingsLeafPane } from './features/settings/SettingsLeafPane'

/**
 * 设置页壳层。
 *
 * 只做三件事：组 / 叶子的导航状态、PageKit 页头、删除确认与远程编辑弹窗。
 * 28 片叶子的内容在 `features/settings/*Leaves.tsx`，每片独立挂载；共用状态在
 * `features/settings/model.tsx`。这里不再按栏目拼 JSX。
 */
export function SettingsView(): JSX.Element {
  const model = useSettingsModel()
  const [active, setActive] = useState<SettingsDockKey>('reading')
  const [leaf, setLeaf] = useState<SettingsLeafKey>(defaultLeafOf('reading'))
  const { narrow, pending, setPending, editing, setEditing, removing, confirmRemove } = model

  function changeGroup(next: SettingsDockKey): void {
    setActive(next)
    setLeaf(defaultLeafOf(next))
  }

  const group = SETTINGS_LEAF_GROUPS.find((item) => item.key === active)
  const leafLabel =
    group?.leaves.find((item) => item.key === leaf)?.labelKey !== undefined
      ? t(group.leaves.find((item) => item.key === leaf)?.labelKey ?? 'common.settings')
      : t('common.settings')
  const groupLabel = t(group?.labelKey ?? 'common.settings')

  return (
    <SettingsProvider value={model}>
      <PageScaffold
        title={leafLabel}
        subtitle={groupLabel}
        testid="settings-page"
        toolbar={
          <div className={narrow ? 'flex flex-col gap-2' : 'flex flex-col gap-3'}>
            <SettingsDock active={active} onChange={changeGroup} narrow={narrow} />
            <SettingsLeafNav group={active} active={leaf} onChange={setLeaf} narrow={narrow} />
          </div>
        }
      >
        <div data-testid="settings-pane" data-pane-key={active} data-leaf-key={leaf}>
          <SettingsLeafPane leaf={leaf} />
        </div>
      </PageScaffold>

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

      {editing !== null ? (
        <RemoteMountDialog source={editing} onClose={() => setEditing(null)} />
      ) : null}
    </SettingsProvider>
  )
}
