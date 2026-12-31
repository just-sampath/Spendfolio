import { useId } from 'react'
import { Modal } from './dialog'
import { Button } from './button'

export function DiscardDraft({ keep, discard }: { keep: () => void; discard: () => void }) {
  const message = useId()
  return (
    <Modal title="Discard this draft?" role="alertdialog" describedBy={message} className="discard-dialog" close={keep}>
      <div className="discard-body">
        <p id={message}>Your unsaved changes will be lost.</p>
        <div className="discard-actions">
          <Button data-dialog-initial-focus onClick={keep}>
            Keep editing
          </Button>
          <Button tone="danger" onClick={discard}>
            Discard
          </Button>
        </div>
      </div>
    </Modal>
  )
}
