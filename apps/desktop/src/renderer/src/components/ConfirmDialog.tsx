import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { t } from '@/lib/i18n'

interface ConfirmDialogProps {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  testId?: string
  onConfirm(): void
  onCancel(): void
}

/**
 * 应用内确认框：统一的 ui/Dialog（模态焦点陷阱、Esc、归还焦点），
 * 不再自己维护一套 fixed inset-0。
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = t('common.ok'),
  cancelLabel = t('common.cancel'),
  danger = false,
  testId = 'confirm-dialog',
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element {
  return (
    <Dialog
      open
      onClose={onCancel}
      title={title}
      tone={danger ? 'danger' : 'default'}
      closeLabel={cancelLabel}
      testId={testId}
      actions={
        <>
          <Button variant="quiet" size="sm" onClick={onCancel} data-testid={`${testId}-cancel`}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message}
    </Dialog>
  )
}
