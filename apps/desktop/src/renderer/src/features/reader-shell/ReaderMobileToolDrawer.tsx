import type { ReactNode } from 'react'
import { IconButton } from '@/ui'
import { t } from '@/lib/i18n'
import {
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  formatAutoReadSeconds,
  msToSeconds
} from '@reader/core'
import { ReaderMobileDrawer, ReaderMobileSwitch } from './ReaderBottomBar'

interface ReaderMobileToolDrawerProps {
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
 * 触控档「⋯」底部抽屉：方向 / 音量键翻页 / 自动阅读 / 缩放 / 沉浸。
 * 从 ReaderShell.tsx 机械抽取；状态与回调仍由主组件提供。
 */
export function ReaderMobileToolDrawer({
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
}: ReaderMobileToolDrawerProps): JSX.Element {
  const autoReadActive = autoRead.enabled && !autoRead.paused && !autoRead.stopped
  const autoReadSeconds = msToSeconds(autoRead.intervalMs)

  return (

    <ReaderMobileDrawer
      open={open}
      label={t('reader.panel.collapse')}
      onClose={onClose}
    >
      {directionControl ? (
        <section data-lp-drawer-group="direction" className="lp-drawer-group">
          <h3 className="lp-drawer-group-title">{t('reader.comic.direction')}</h3>
          {directionControl}
        </section>
      ) : null}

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

        <div
          className="lp-drawer-row"
          data-lp-auto-read="true"
          data-auto-read-enabled={autoRead.enabled ? 'true' : 'false'}
        >
          <span className="lp-drawer-row-label">{t('auto-read.title')}</span>
          <ReaderMobileSwitch
            checked={autoReadActive}
            onChange={onAutoReadToggle}
            label={t('auto-read.title')}
            testId="auto-read-toggle"
            buttonData={{ 'data-auto-read-enabled': autoRead.enabled ? 'true' : 'false' }}
          />
          <div
            data-testid="auto-read-interval"
            data-lp-auto-read-interval="true"
            data-interval-ms={autoRead.intervalMs}
            data-interval-seconds={autoReadSeconds}
            className="lp-drawer-stepper"
          >
            <IconButton
              icon="minus"
              label={t('auto-read.slower')}
              size="md"
              variant="quiet"
              data-testid="auto-read-interval-decrease"
              disabled={autoReadSeconds <= AUTO_READ_MIN_INTERVAL_MS / 1000}
              onClick={() => onIntervalStep(-1)}
            />
            <span
              data-testid="auto-read-interval-value"
              role="slider"
              aria-label={t('auto-read.interval')}
              aria-valuemin={AUTO_READ_MIN_INTERVAL_MS / 1000}
              aria-valuemax={AUTO_READ_MAX_INTERVAL_MS / 1000}
              aria-valuenow={autoReadSeconds}
              aria-valuetext={formatAutoReadSeconds(autoRead.intervalMs)}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
                  event.preventDefault()
                  onIntervalStep(-1)
                } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  onIntervalStep(1)
                }
              }}
              className="lp-drawer-stepper-value"
            >
              {formatAutoReadSeconds(autoRead.intervalMs)}
            </span>
            <IconButton
              icon="plus"
              label={t('auto-read.faster')}
              size="md"
              variant="quiet"
              data-testid="auto-read-interval-increase"
              disabled={autoReadSeconds >= AUTO_READ_MAX_INTERVAL_MS / 1000}
              onClick={() => onIntervalStep(1)}
            />
          </div>
        </div>
      </section>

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

