import { useEffect, useState } from 'react'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/types'

export function UndoImport({
  ledger,
  view,
  disabled,
  keep,
  undo,
}: {
  ledger: ScreenProps['ledger']
  view: ReviewView
  disabled: boolean
  keep: () => void
  undo: () => Promise<boolean>
}) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof ledger.statementUndo>>>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    ledger
      .statementUndo(view.source.id)
      .then((x) => {
        if (alive) setPreview(x)
      })
      .catch((e) => {
        if (alive) setError(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [ledger, view.source.id, view.revision])
  async function confirm() {
    if (!preview?.hasChanges || preview.blocked.length || busy || disabled) return
    setBusy(true)
    setError('')
    const saved = await undo()
    if (!saved) {
      setBusy(false)
      setError('Nothing was undone. Close this preview and check the review message.')
    }
  }
  const close = () => {
    if (!busy) keep()
  }
  return (
    <Modal
      title="Undo this import?"
      role="alertdialog"
      describedBy="validate-undo-desc"
      close={close}
      className="validate-undo-dialog"
    >
      <div className="entry-form">
        <p id="validate-undo-desc">
          Entries you typed yourself stay. Changes made by this import are reversed, and the statement stays saved so
          you can review it again.
        </p>
        {!preview && !error && (
          <p className="caption" role="status">
            Checking for later changes and dependencies…
          </p>
        )}
        {preview && (
          <>
            <ul className="validate-undo-summary">
              <li>
                {preview.entries.length} imported {preview.entries.length === 1 ? 'entry' : 'entries'} will be taken
                back (including payments and EMI lines).
              </li>
              {!!preview.corrected.length && (
                <li>
                  {preview.corrected.length}{' '}
                  {preview.corrected.length === 1 ? 'entry’s previous amount will' : 'entries’ previous amounts will'}{' '}
                  be restored.
                </li>
              )}
              {!!preview.moved.length && (
                <li>
                  {preview.moved.length} bill placement {preview.moved.length === 1 ? 'change' : 'changes'} will be
                  reversed.
                </li>
              )}
              {!!preview.edited && (
                <li>
                  {preview.edited} of the entries being removed {preview.edited === 1 ? 'was' : 'were'} edited after
                  import. Those edits will go too.
                </li>
              )}
              {preview.bill && <li>The bill created from this import will be removed.</li>}
              <li>If this import moved the card’s opening balance, its previous opening balance will be restored.</li>
            </ul>
            {!!preview.blocked.length && (
              <div className="notice" role="status">
                <strong>The import cannot be undone yet.</strong>
                <ul>
                  {preview.blocked.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button secondary" data-dialog-initial-focus disabled={busy} onClick={close}>
            Keep it
          </button>
          <button
            type="button"
            className="button danger"
            disabled={disabled || busy || !preview?.hasChanges || preview.blocked.length > 0}
            onClick={() => void confirm()}
          >
            {busy ? 'Undoing…' : 'Undo import'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
