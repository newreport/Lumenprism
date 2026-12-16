import { useEffect, useState } from 'react'
import {
  SETTINGS_DOCK_ITEMS,
  SETTINGS_LEAF_GROUPS,
  type SettingsDockKey
} from '@/components/SettingsDock'
import { RemoteMountDialog } from '@/components/RemoteMountDialog'
import { Button, Dialog, Icon } from '@/ui'
import type { IconName } from '@/ui'
import { t, useT } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { cn } from '@/lib/cn'
import type { MobileSettingsGroup } from '@/store/slices/mobile'
import { SettingsProvider, useSettingsModel } from '@/features/settings/model'
import { SettingsLeafPane } from '@/features/settings/SettingsLeafPane'
import { TabletPageHeader } from '../../shell/TabletPageHeader'
import { useRememberScroll } from '../../shell/scrollMemory'

/** 7 个设置组的真 SVG 图标（@/ui Icon），与 SETTINGS_DOCK_ITEMS 一一对应。 */
const GROUP_ICONS: Record<SettingsDockKey, IconName> = {
  appearance: 'grid',
  reading: 'book',
  plugins: 'spark',
  data: 'server',
  lan: 'network',
  transfer: 'download',
  about: 'info'
}

function groupHint(key: SettingsDockKey): string {
  const item = SETTINGS_DOCK_ITEMS.find((dock) => dock.key === key)
  return t(item?.hintKey ?? 'settings.dock.reading-hint')
}

function groupLabel(key: SettingsDockKey): string {
  const item = SETTINGS_DOCK_ITEMS.find((dock) => dock.key === key)
  return t(item?.labelKey ?? 'settings.dock.reading')
}

/**
 * 设置屏（第十七批从零重建，QQ 式两级）。
 *
 * - 根屏：7 组一列（36 图标 + 组名 + 单行摘要 + 叶子数 + 右箭头），行高 ≥56；
 * - 详情：返回 / 组名 / 叶子计数 / 回到顶部，该组全部叶子连续铺一列；
 * - medium 平板：左 260px 常驻组列表 + 右详情双栏；
 * - 组状态在 store 的 mobileSettingsGroup；dock 再点设置时 TabletDock 先清组
 *   再派发 lp-scroll-top(detail='settings')，页面接住后让根列表回顶。
 *
 * 叶子本体仍由 SettingsLeafPane 渲染（含应用锁 / 更新检查等），本文件只负责
 * 手机外壳与滚动；两处历史高度红项在 v17-settings.css 里用同/更高特异性收口。
 */
export function TabletSettingsScreen(): JSX.Element {
  const { state, actions, shell } = useSettingsModel()
  const tier = useLayoutTier()
  const medium = tier === 'medium'
  const group = useAppStore((store) => store.mobileSettingsGroup)
  const setGroup = useAppStore((store) => store.setMobileSettingsGroup)
  const { pending, setPending, editing, setEditing, removing, confirmRemove } = shell

  const [rootTopSignal, setRootTopSignal] = useState(0)

  useEffect(() => {
    const handler = (event: Event): void => {
      if ((event as CustomEvent<string>).detail !== 'settings') return
      setRootTopSignal((value) => value + 1)
    }
    window.addEventListener('lp-scroll-top', handler)
    return () => window.removeEventListener('lp-scroll-top', handler)
  }, [])

  const modalOpen = pending !== null || editing !== null

  return (
    <SettingsProvider state={state} actions={actions}>
      <div
        className="lp-v17-settings"
        data-testid="settings-page"
        data-lp-screen="settings"
        data-settings-layout={medium ? 'two-pane' : 'stack'}
      >
        {medium ? (
          <div className="lp-v17-settings-panes">
            <SettingsGroupList
              active={group}
              onPick={setGroup}
              topSignal={rootTopSignal}
              className="lp-v17-settings-rail"
            />
            <div className="lp-v17-settings-detail-pane">
              {group === null ? (
                <SettingsRootIntro />
              ) : (
                <SettingsGroupDetail
                  group={group}
                  onBack={() => setGroup(null)}
                  modalOpen={modalOpen}
                />
              )}
            </div>
          </div>
        ) : group === null ? (
          <SettingsGroupList
            active={null}
            onPick={setGroup}
            topSignal={rootTopSignal}
            className="lp-v17-settings-root"
          />
        ) : (
          <SettingsGroupDetail
            group={group}
            onBack={() => setGroup(null)}
            modalOpen={modalOpen}
          />
        )}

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
              <Button variant="secondary" size="secondary" onClick={() => setPending(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                size="primary"
                loading={removing}
                onClick={() => void confirmRemove()}
              >
                {removing
                  ? t('settings.sources.removing')
                  : t('settings.sources.confirm-remove')}
              </Button>
            </>
          }
        />

        {editing !== null ? (
          <RemoteMountDialog source={editing} onClose={() => setEditing(null)} />
        ) : null}
      </div>
    </SettingsProvider>
  )
}

/** 组列表：手机全屏一列，平板是 260px 常驻左栏。 */
function SettingsGroupList({
  active,
  onPick,
  topSignal,
  className
}: {
  active: MobileSettingsGroup | null
  onPick: (key: SettingsDockKey) => void
  topSignal: number
  className?: string
}): JSX.Element {
  const tr = useT()
  const scrollRef = useRememberScroll<HTMLDivElement>('settings:root')

  // dock 再点「设置」：根列表挂载后（或已在屏上时）滚回顶部。
  useEffect(() => {
    if (topSignal === 0) return
    const frame = window.requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: 0 })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [topSignal, scrollRef])

  return (
    <div
      className={cn('lp-v17-settings-list', className)}
      data-testid="settings-groups"
    >
      <TabletPageHeader
        title={tr('mobile.settings.title')}
        subtitle={tr('mobile.settings.subtitle')}
        testid="settings-root-header"
      />

      <div
        ref={scrollRef}
        className="lp-v17-scroll lp-v17-settings-list-scroll"
        data-lp-scroll
        data-testid="settings-groups-scroll"
      >
        {SETTINGS_DOCK_ITEMS.map((item) => {
          const selected = active === item.key
          const leafCount =
            SETTINGS_LEAF_GROUPS.find((group) => group.key === item.key)?.leaves.length ?? 0
          return (
            <button
              key={item.key}
              type="button"
              data-testid="settings-group"
              data-settings-group={item.key}
              data-settings-group-id={item.key}
              data-dock-key={item.key}
              aria-current={selected ? 'page' : undefined}
              aria-label={`${tr(item.labelKey)} ${tr('mobile.settings.open-group')}`}
              onClick={() => onPick(item.key)}
              className={cn(
                'lp-v17-settings-group-row',
                selected && 'lp-v17-settings-group-row--active'
              )}
            >
              <span className="lp-v17-settings-group-icon" aria-hidden="true">
                <Icon name={GROUP_ICONS[item.key]} size={20} />
              </span>
              <span className="lp-v17-settings-group-text">
                <span className="lp-v17-settings-group-title">{tr(item.labelKey)}</span>
                <span className="lp-v17-settings-group-hint">{tr(item.hintKey)}</span>
              </span>
              <span
                className="lp-v17-settings-group-count"
                data-testid="settings-group-count"
                data-leaf-count={leafCount}
              >
                {tr('mobile.settings.leaf-count', { count: leafCount })}
              </span>
              <Icon
                name="chevron-right"
                size={20}
                className="lp-v17-settings-group-chevron"
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 平板：还没选组时的右栏说明（不是空白 —— 空白右栏会被布局断言记成空页）。 */
function SettingsRootIntro(): JSX.Element {
  const tr = useT()
  return (
    <div
      className="lp-v17-scroll lp-v17-settings-intro"
      data-lp-scroll
      data-testid="settings-intro"
    >
      {/* 第十七批：平板右栏空态标题不再复读页头标题「设置」，直接给提示句（qa-layout-overflow 卫生闸门守「标题撞页头」）。 */}
      <h2 className="lp-v17-settings-intro-title">{tr('mobile.settings.subtitle')}</h2>
      <ul className="lp-v17-settings-intro-list">
        {SETTINGS_DOCK_ITEMS.map((item) => (
          <li key={item.key} className="lp-v17-settings-intro-item">
            <span className="lp-v17-settings-intro-icon" aria-hidden="true">
              <Icon name={GROUP_ICONS[item.key]} size={20} />
            </span>
            <span className="lp-v17-settings-intro-text">
              <span className="lp-v17-settings-intro-name">{tr(item.labelKey)}</span>
              <span className="lp-v17-settings-intro-hint">{tr(item.hintKey)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 组详情：页头返回 / 组名 / 叶子计数 / 回到顶部，正文连续铺全部叶子。 */
function SettingsGroupDetail({
  group,
  onBack,
  modalOpen
}: {
  group: SettingsDockKey
  onBack: () => void
  modalOpen: boolean
}): JSX.Element {
  const tr = useT()
  const leaves =
    SETTINGS_LEAF_GROUPS.find((item) => item.key === group)?.leaves ?? []
  const scrollRef = useRememberScroll<HTMLDivElement>(`settings:${group}`)

  // Esc 返回；确认对话框打开时不抢 Esc（它自己处理关闭）。
  useEffect(() => {
    if (modalOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onBack, modalOpen])

  return (
    <div
      className="lp-v17-settings-detail"
      data-testid="settings-group-detail"
      data-settings-group-detail={group}
    >
      <TabletPageHeader
        title={groupLabel(group)}
        count={leaves.length}
        subtitle={groupHint(group)}
        onBack={onBack}
        backLabel={tr('mobile.settings.back')}
        testid="settings-header"
      />

      <div
        ref={scrollRef}
        className="lp-v17-scroll lp-v17-settings-leaves-scroll"
        data-lp-scroll
        data-testid="settings-leaves-scroll"
      >
        <div
          className="lp-v17-settings-leaves"
          data-testid="settings-leaves"
          data-settings-leaves=""
          data-leaf-count={leaves.length}
        >
          {leaves.map((leaf) => (
            <section
              key={leaf.key}
              id={`settings-leaf-${leaf.key}`}
              data-settings-leaf={leaf.key}
              data-settings-leaf-mounted="true"
              className="lp-v17-settings-leaf"
            >
              <h3 className="lp-v17-settings-leaf-title">{tr(leaf.labelKey)}</h3>
              <div className="lp-v17-settings-leaf-body">
                <SettingsLeafPane leaf={leaf.key} />
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
