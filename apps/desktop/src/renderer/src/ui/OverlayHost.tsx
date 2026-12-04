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

/** 浮层宿主：只渲染栈顶，Esc 只关一层；关闭后下一层自然浮现。 */
export function OverlayHost(): JSX.Element {
  const overlays = useAppStore((state) => state.overlays)
  const popOverlay = useAppStore((state) => state.popOverlay)
  const toasts = useAppStore((state) => state.overlayToasts)
  const dismissOverlayToast = useAppStore((state) => state.dismissOverlayToast)

  const top = overlays[overlays.length - 1]
  const close = (): void => {
    if (top) popOverlay(top.id)
  }
  const render = top ? CONTENT.get(top.content) : undefined
  const context: OverlayRenderContext = { close, returnFocus: top?.returnFocus ?? null }

  return (
    <>
      {top?.kind === 'menu' ? (
        <Menu
          open
          anchor={top.anchor ?? { x: 24, y: 24 }}
          items={top.items ?? []}
          label={top.label ?? top.content}
          returnFocus={top.returnFocus ?? null}
          onClose={close}
        />
      ) : null}
      {top?.kind === 'popover' ? (
        <Popover
          open
          anchor={top.anchor ?? { x: 24, y: 24 }}
          label={top.label ?? top.content}
          returnFocus={top.returnFocus ?? null}
          onClose={close}
        >
          {render ? render(context) : null}
        </Popover>
      ) : null}
      {top?.kind === 'sheet' ? (
        <Sheet open onClose={close} title={top.label ?? top.content} description={top.description} side={top.side}>
          {render ? render(context) : null}
        </Sheet>
      ) : null}
      {top?.kind === 'dialog' ? (
        <Dialog
          open
          onClose={close}
          title={top.label ?? top.content}
          description={top.description}
          tone={top.tone}
          closeLabel={t('overlay.close')}
        >
          {render ? render(context) : null}
        </Dialog>
      ) : null}
      <ToastViewport toasts={toasts} onDismiss={dismissOverlayToast} label={t('overlay.notifications')} />
    </>
  )
}
