import { Paperclip, Plus, Trash2 } from 'lucide-react'
import type { Entry } from '../../../../domain/core/model'
import { dateName } from '../../../../domain/core/math'
import { ReadNotice } from '../../../shared/components/reading'
import { Button } from '../../../shared/components/button'
import type { useSave } from '../../../shared/forms/save'
import type { ScreenProps } from '../../../shared/core/types'
import type { EntryRecord } from './use-entry-record'
import { useReceiptActions } from './use-receipt-actions'

export function EntryReceipts({
  ledger,
  day,
  open,
  current,
  activeReceipts,
  links,
  detailRead,
  unrefreshedRemoval,
  receiptRemoved,
  busy,
  save,
  setProblem,
}: Pick<ScreenProps, 'ledger' | 'day' | 'open'> &
  Pick<EntryRecord, 'activeReceipts' | 'links' | 'detailRead' | 'unrefreshedRemoval' | 'receiptRemoved'> &
  Pick<ReturnType<typeof useSave>, 'busy' | 'save' | 'setProblem'> & { current: Entry }) {
  const { preview, clearPreview, remove, setRemove, receipt, removeAttachment } = useReceiptActions({
    ledger,
    day,
    entry: current.id,
    save,
    setProblem,
    removed: receiptRemoved,
  })
  return (
    <section className="receipt-section">
      <div className="form-set-head">
        <strong>Encrypted receipts</strong>
        <Button tone="text" onClick={() => open({ kind: 'receipt-add', source: current })}>
          <Plus size={16} /> Add receipt
        </Button>
      </div>
      <ReadNotice
        read={{
          ...detailRead,
          error:
            detailRead.error && unrefreshedRemoval
              ? 'The receipt was removed, but this page could not refresh.'
              : detailRead.error,
        }}
        loading="Reading entry details…"
        updating="Updating entry details…"
      />
      {activeReceipts.map((id, i) => {
        const l = links.find((x) => x.receipt === id)
        return (
          <div className="receipt-row" key={id}>
            <Paperclip size={16} />
            <span>
              {l?.name ?? 'Receipt ' + (i + 1)}
              <small>Encrypted local file{l?.size ? ' (' + Math.ceil(l.size / 1024) + ' KiB)' : ''}</small>
            </span>
            <Button size="compact" disabled={busy} onClick={() => receipt(id, true)}>
              {l?.mime === 'application/pdf' ? 'Download' : 'View'}
            </Button>
            <Button tone="text" disabled={busy} onClick={() => receipt(id, false)}>
              Save file
            </Button>
            <Button tone="icon" disabled={busy} aria-label={'Remove receipt ' + (i + 1)} onClick={() => setRemove(id)}>
              <Trash2 size={16} />
            </Button>
          </div>
        )
      })}
      {!activeReceipts.length && <p className="muted">No active attachments.</p>}
      {links
        .filter((l) => l.removed)
        .map((l) => (
          <p className="caption" key={l.id}>
            Removed {l.name ?? 'attachment'} on {dateName(l.removed!, true)}. Encrypted bytes were deleted; the audit
            record remains.
          </p>
        ))}
      {remove && (
        <div className="notice">
          <div>
            Remove this attachment from the vault? Its bytes are deleted, and its history stays.{' '}
            <div className="toolbar inline">
              <Button size="compact" disabled={busy} onClick={() => setRemove(undefined)}>
                Cancel
              </Button>
              <Button tone="primary" size="compact" disabled={busy} onClick={removeAttachment}>
                Remove attachment permanently
              </Button>
            </div>
          </div>
        </div>
      )}
      {preview && activeReceipts.includes(preview.id) && (
        <div className="receipt-preview">
          <Button tone="text" onClick={clearPreview}>
            Close preview
          </Button>
          <img
            src={preview.url}
            alt="Locally decrypted receipt preview"
            width={preview.width}
            height={preview.height}
          />
        </div>
      )}
    </section>
  )
}
