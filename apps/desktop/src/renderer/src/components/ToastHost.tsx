import { AnimatePresence, motion } from 'framer-motion'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'

const TONE_CLASS = {
  info: 'bg-surface/85 text-ink-700 border-surface/70',
  success: 'bg-surface/85 text-ink-700 border-surface/70',
  error: 'bg-rose-soft text-rose-deep border-rose/25'
} as const

const DOT_CLASS = {
  info: 'bg-ink-300',
  success: 'bg-emerald-400',
  error: 'bg-[#e5484d]'
} as const

const EASE = [0.22, 1, 0.36, 1] as const

export function ToastHost(): JSX.Element {
  const toasts = useAppStore((state) => state.toasts)
  const dismiss = useAppStore((state) => state.dismissToast)

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex flex-col items-center gap-2 px-4">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const hasActions = (toast.actions?.length ?? 0) > 0
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.28, ease: EASE }}
              onClick={() => dismiss(toast.id)}
              className={cn(
                'pointer-events-auto flex max-w-[460px] cursor-pointer items-center gap-2.5 border shadow-lift backdrop-blur-xl',
                hasActions
                  ? 'flex-wrap justify-center rounded-2xl px-4 py-3'
                  : 'rounded-full px-4 py-2.5',
                TONE_CLASS[toast.tone]
              )}
            >
              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_CLASS[toast.tone])} />
              <span className="line-clamp-2 text-left text-[12.5px] font-medium">
                {toast.text}
              </span>
              {hasActions ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  {toast.actions?.map((action) => (
                    <button
                      key={action.label}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        dismiss(toast.id)
                        action.onSelect()
                      }}
                      className="rounded-full border border-ink-900/10 bg-surface/75 px-2.5 py-1 text-[11.5px] font-medium text-inherit transition-colors hover:bg-surface"
                    >
                      {action.label}
                    </button>
                  ))}
                </span>
              ) : null}
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
