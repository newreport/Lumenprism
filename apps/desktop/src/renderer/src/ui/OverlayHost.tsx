import type { ReactNode } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { Dialog, Menu, Popover, Sheet, ToastViewport } from '@/ui'
import type { OverlayRenderContext } from '@/ui'

/**
 * 内容注册表：调用方只往栈里放一个 `content` id，真正的 React 节点在这里注册。
 * 这样 store 保持纯数据（可被 verify 直接调用），也不会把组件塞进全局状态。
 */
const CONTENT = new Map<string, (context: OverlayRenderContext) => ReactNode>()

export function registerOverlayContent(id: string, render: (context: OverlayRenderContext) => ReactNode): () => void {
  CONTENT.set(id, render)
  return () => {
    CONTENT.delete(id)
  }
}

/**
 * 浮层宿主：渲染整个栈。
 *
 * 下层不卸载（抽屉上再弹确认框时，抽屉里的输入状态必须还在），但被设为
 * `inert` + `aria-hidden`，指针与键盘都到不了；只有栈顶响应 Esc 与焦点。
 */
export function OverlayHost(): JSX.Element {
  const overlays = useAppStore((state) => state.overlays)
  const popOverlay = useAppStore((state) => state.popOverlay)
  const toasts = useAppStore((state) => state.overlayToasts)
  const dismissOverlayToast = useAppStore((state) => state.dismissOverlayToast)

  return (
    <>
      {overlays.map((entry, index) => {
        const interactive = index === overlays.length - 1
        const close = (): void => popOverlay(entry.id)
        const render = CONTENT.get(entry.content)
        const context: OverlayRenderContext = {
          close,
          returnFocus: entry.returnFocus ?? null
        }
        return (
          <div key={entry.id} data-overlay-id={entry.id} data-overlay-interactive={interactive}>
            {entry.kind === 'menu' ? (
              <Menu
                open
                interactive={interactive}
                anchor={entry.anchor ?? { x: 24, y: 24 }}
                items={entry.items ?? []}
                label={entry.label ?? entry.content}
                menuId={interactive ? entry.content : undefined}
                returnFocus={entry.returnFocus ?? null}
                onClose={close}
              />
            ) : null}
            {entry.kind === 'popover' ? (
              <Popover
                open
                interactive={interactive}
                anchor={entry.anchor ?? { x: 24, y: 24 }}
                label={entry.label ?? entry.content}
                menuId={interactive ? entry.content : undefined}
                returnFocus={entry.returnFocus ?? null}
                onClose={close}
              >
                {render ? render(context) : null}
              </Popover>
            ) : null}
            {entry.kind === 'sheet' ? (
              <Sheet
                open
                interactive={interactive}
                onClose={close}
                title={entry.label ?? entry.content}
                description={entry.description}
                side={entry.side}
                width={entry.width ?? (entry.side === 'right' ? 360 : undefined)}
              >
                {render ? render(context) : null}
              </Sheet>
            ) : null}
            {entry.kind === 'dialog' ? (
              <Dialog
                open
                interactive={interactive}
                onClose={close}
                title={entry.label ?? entry.content}
                description={entry.description}
                tone={entry.tone}
                closeLabel={t('overlay.close')}
              >
                {render ? render(context) : null}
              </Dialog>
            ) : null}
          </div>
        )
      })}
      <ToastViewport
        toasts={toasts}
        onDismiss={dismissOverlayToast}
        label={t('overlay.notifications')}
      />
    </>
  )
}
