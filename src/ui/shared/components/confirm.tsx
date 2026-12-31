import type { ReactNode } from 'react'
import { useSave } from '../save'
import type { BeginEditorSave } from '../types'
import { Modal } from './dialog'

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
      <div className="confirm-body">{children}</div>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <div className="modal-foot">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>
          Keep it
        </button>
        <button type="button" className={'button ' + (danger ? 'danger' : 'primary')} disabled={busy} onClick={confirm}>
          {busy ? 'Saving…' : action}
        </button>
      </div>
    </Modal>
  )
}
