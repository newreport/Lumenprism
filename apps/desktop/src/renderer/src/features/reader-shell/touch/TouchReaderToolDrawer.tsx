import type { ReactNode } from 'react'
import { t } from '@/lib/i18n'
import {
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  msToSeconds
} from '@reader/core'
import { ReaderMobileDrawer, ReaderMobileSwitch } from '../ReaderBottomBar'
import { TouchReaderIntervalSlider } from './TouchReaderIntervalSlider'

export interface TouchReaderToolDrawerProps {
  open: boolean
  onClose: () => void
  directionControl: ReactNode
  volumeKeyPageTurn: boolean
  onVolumeChange: (value: boolean) => void
  autoRead: {
    enabled: boolean
    paused: boolean
    stopped: boolean
    intervalMs: number
  }
  onAutoReadToggle: () => void
  onIntervalStep: (deltaSeconds: number) => void
  zoomControl: ReactNode
  chrome: boolean
  onImmersiveChange: (next: boolean) => void
}

/**
 * 触控档阅读器工具抽屉（WP-D 重写）。
 *
 * 首屏第一项为自动阅读：开关 + 间隔滑块（取代 −/+ 步进）；
 * 其后依次为音量键翻页、阅读方向、缩放、沉浸。
 * 容器 / 拖拽条 / 开关 / 各 data-testid 契约沿用 ReaderMobileDrawer。
 */
export function TouchReaderToolDrawer({
  open,
  onClose,
  directionControl,
  volumeKeyPageTurn,
  onVolumeChange,
  autoRead,
  onAutoReadToggle,
  onIntervalStep,
  zoomControl,
  chrome,
  onImmersiveChange
}: TouchReaderToolDrawerProps): JSX.Element {
  const autoReadActive = autoRead.enabled && !autoRead.paused && !autoRead.stopped
  const autoReadSeconds = msToSeconds(autoRead.intervalMs)

  return (
    <ReaderMobileDrawer
      open={open}
      label={t('reader.panel.collapse')}
      onClose={onClose}
    >
      <section
        data-lp-drawer-group="auto-read"
        className="lp-drawer-group lp-t-drawer-group-first"
      >
        <div
          className="lp-drawer-row lp-t-drawer-row-stack"
          data-lp-auto-read="true"
          data-auto-read-enabled={autoRead.enabled ? 'true' : 'false'}
        >
          <div className="lp-t-drawer-row-head">
            <span className="lp-drawer-row-label">{t('auto-read.title')}</span>
            <ReaderMobileSwitch
              checked={autoReadActive}
              onChange={onAutoReadToggle}
              label={t('auto-read.title')}
              testId="auto-read-toggle"
              buttonData={{ 'data-auto-read-enabled': autoRead.enabled ? 'true' : 'false' }}
            />
          </div>
          <TouchReaderIntervalSlider
            seconds={autoReadSeconds}
            minSeconds={AUTO_READ_MIN_INTERVAL_MS / 1000}
            maxSeconds={AUTO_READ_MAX_INTERVAL_MS / 1000}
            onCommitDelta={onIntervalStep}
          />
        </div>
      </section>

      <section data-lp-drawer-group="reading" className="lp-drawer-group">
        <div className="lp-drawer-row">
          <span className="lp-drawer-row-label">{t('reader.volume-key-page-turn')}</span>
          <ReaderMobileSwitch
            checked={volumeKeyPageTurn}
            onChange={onVolumeChange}
            label={t('reader.volume-key-page-turn')}
            testId="reader-volume-key-toggle"
            buttonData={{ 'data-lp-volume-key-page-turn': volumeKeyPageTurn ? 'true' : 'false' }}
          />
        </div>
      </section>

      {directionControl ? (
        <section data-lp-drawer-group="direction" className="lp-drawer-group">
          <h3 className="lp-drawer-group-title">{t('reader.comic.direction')}</h3>
          {directionControl}
        </section>
      ) : null}

      <section data-lp-drawer-group="zoom" className="lp-drawer-group">
        <h3 className="lp-drawer-group-title">{t('reader.zoom')}</h3>
        {zoomControl}
      </section>

      <section data-lp-drawer-group="immersive" className="lp-drawer-group">
        <div className="lp-drawer-row">
          <span className="lp-drawer-row-label">{t('reader.immersive')}</span>
          <ReaderMobileSwitch
            checked={!chrome}
            onChange={onImmersiveChange}
            label={t('reader.immersive')}
            testId="reader-immersive-toggle"
            buttonData={{ 'data-lp-immersive': chrome ? 'false' : 'true' }}
          />
        </div>
      </section>
    </ReaderMobileDrawer>
  )
}
