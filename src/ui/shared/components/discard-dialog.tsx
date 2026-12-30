import { useId } from 'react'
import { Modal } from './dialog'

export function DiscardDraft({ keep, discard }: { keep: () => void; discard: () => void }) {
  const message = useId()
  return (
    <Modal title="Discard this draft?" role="alertdialog" describedBy={message} className="discard-dialog" close={keep}>
      <div className="discard-body">
        <p id={message}>Your unsaved changes will be lost.</p>
        <div className="discard-actions">
          <button type="button" className="button secondary" data-dialog-initial-focus onClick={keep}>
            Keep editing
          </button>
          <button type="button" className="button danger" onClick={discard}>
            Discard
          </button>
        </div>
      </div>
    </Modal>
  )
}
