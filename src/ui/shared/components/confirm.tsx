import type { ReactNode } from 'react'
import { useSave } from '../forms/save'
import type { BeginEditorSave } from '../core/types'
import { Modal } from './dialog'
import { Button } from './button'

/** Ask before an action, then keep the dialog open if the ledger refuses it. */
export function Confirm({
  title,
  action,
  danger = false,
  close,
  run,
  children,
  beginSave,
}: {
  title: string
  action: string
  danger?: boolean
  close: () => void
  run: () => Promise<void>
  children: ReactNode
  beginSave?: BeginEditorSave
}) {
  const { busy, problem, save } = useSave(beginSave)
  const confirm = () => save(run)
  return (
    <Modal
      title={title}
      className="confirm-modal"
      close={() => {
        if (!busy) close()
      }}
      saving={busy}
    >
      <div className="entry-form">
        <div className="confirm-body">{children}</div>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <div className="modal-foot">
          <Button disabled={busy} onClick={close}>
            Keep it
          </Button>
          <Button tone={danger ? 'danger' : 'primary'} disabled={busy} onClick={confirm}>
            {busy ? 'Saving…' : action}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
