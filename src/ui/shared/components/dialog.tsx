import { Button } from './button'
import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

function showDialog(dialog: HTMLDialogElement) {
  dialog.showModal()
  dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus()
}
export function Modal({
  title,
  close,
  children,
  className = '',
  role,
  describedBy,
  headerFeedback,
  saving,
}: {
  title: string
  close: () => void
  children: ReactNode
  className?: string
  role?: 'alertdialog'
  describedBy?: string
  headerFeedback?: ReactNode
  saving?: boolean
}) {
  const dialogRef = useRef<HTMLDialogElement>(null),
    unmounting = useRef(false)
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    unmounting.current = false
    showDialog(dialog)
    // Close while still connected so the browser can restore the opener's focus.
    return () => {
      unmounting.current = true
      dialog.close()
    }
  }, [])
  return (
    <dialog
      className={'modal ' + className}
      ref={dialogRef}
      aria-label={title}
      role={role}
      aria-describedby={describedBy}
      onCancel={(event) => {
        // An input picker or a nested dialog can report its own cancellation.
        if (event.target !== event.currentTarget || !event.cancelable) return
        event.preventDefault()
        close()
      }}
      onClose={(event) => {
        const dialog = event.currentTarget
        if (event.target !== dialog || unmounting.current || !dialog.isConnected || dialog.open) return
        // Repeated platform close requests can be non-cancelable. Restore the
        // surface before asking React whether the user's work may be discarded.
        showDialog(dialog)
        close()
      }}
    >
      <div className="modal-inner">
        <header className="modal-head">
          <div>
            <span className="eyebrow">Spendfolio</span>
            <h2>{title}</h2>
            {headerFeedback}
            {saving !== undefined && (
              <span className="caption" role="status">
                {saving ? 'Saving… Please wait.' : ''}
              </span>
            )}
          </div>
          <Button tone="icon" disabled={saving} onClick={close} aria-label="Close dialog">
            <X size={21} />
          </Button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
