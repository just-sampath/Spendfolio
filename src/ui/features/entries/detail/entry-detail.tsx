import { useSave } from '../../../shared/forms/save'
import { useState } from 'react'
import type { Entry } from '../../../../domain/core/model'
import { dateName } from '../../../../domain/core/math'
import { Badge, Money } from '../../../shared/components/panels'
import { entryNames } from '../../../shared/core/labels'
import { errorText } from '../../../shared/core/errors'
import { Modal } from '../../../shared/components/dialog'
import { ReadNotice } from '../../../shared/components/reading'
import { BillPosition } from './bill-position'
import { DeleteEntry } from './delete-entry'
import { VoidedNote } from '../list/deleted-entries'
import { EntryActions } from './entry-actions'
import { CashbackTracking } from './entry-cashback'
import { EntryHistory } from './entry-history'
import { EntryMovements } from './entry-movements'
import { EntryNotes } from './entry-notes'
import { EntryReceipts } from './entry-receipts'
import { useEntryRecord } from './use-entry-record'
import { useLinkedEntry } from './use-linked-entry'
import type { BeginEditorSave, ScreenProps } from '../../../shared/core/types'
import { Button } from '../../../shared/components/button'

export function Detail({
  ledger,
  rev,
  day,
  demo,
  data,
  inspect,
  open,
  navigate,
  saved,
  entry,
  close,
  beginSave,
  saving,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'day' | 'demo' | 'inspect' | 'open' | 'navigate' | 'saved'> & {
  data: Pick<ScreenProps['data'], 'accounts' | 'plans' | 'statements' | 'deletions'>
  entry: Entry
  close: () => void
  beginSave: BeginEditorSave
  saving: boolean
}) {
  const { problem, setProblem, busy, save } = useSave(beginSave)
  const record = useEntryRecord(ledger, rev, entry)
  const { current, amendments, corrections } = record
  const { linkedEntry, openEntry } = useLinkedEntry(ledger, inspect)
  const active = !current.voided && current.kind !== 'reversal',
    [deleting, setDeleting] = useState(false)
  return (
    <Modal title={current.label} close={close} className="detail-modal" saving={saving}>
      <fieldset className="entry-detail editor-detail-fields" disabled={saving}>
        <div className="entry-amount">
          <div>
            <Badge>{entryNames[current.kind]}</Badge>
            <p>
              {dateName(current.day, true)}
              {current.time ? ' at ' + current.time : ' (time not recorded)'}
            </p>
          </div>
          <Money value={current.amount} />
        </div>
        {current.voided && (
          <VoidedNote
            ledger={ledger}
            day={day}
            demo={demo}
            saved={saved}
            deletions={data.deletions}
            entry={current}
            how={current.voided.how}
            openEntry={openEntry}
            beginSave={beginSave}
          />
        )}
        <EntryNotes current={current} plans={data.plans} statements={data.statements} />
        {current.kind === 'cashback' && current.linked && (
          <Button tone="text" onClick={() => openEntry(current.linked!)}>
            View original purchase
          </Button>
        )}
        {linkedEntry && (
          <ReadNotice
            read={{
              loading: !linkedEntry.error,
              updating: false,
              error: linkedEntry.error,
              again: () => {
                if (linkedEntry) openEntry(linkedEntry.id).catch((error) => setProblem(errorText(error)))
              },
            }}
            loading="Reading linked entry…"
          />
        )}
        {current.kind === 'purchase' && (
          <CashbackTracking
            read={record.cashbackRead}
            current={current}
            open={open}
            navigate={navigate}
            openEntry={openEntry}
          />
        )}
        <EntryMovements current={current} accounts={data.accounts} />
        {active && (
          <BillPosition
            ledger={ledger}
            day={day}
            saved={saved}
            accounts={data.accounts}
            statements={data.statements}
            entry={current}
            beginSave={beginSave}
          />
        )}
        <EntryReceipts
          ledger={ledger}
          day={day}
          open={open}
          current={current}
          activeReceipts={record.activeReceipts}
          links={record.links}
          detailRead={record.detailRead}
          unrefreshedRemoval={record.unrefreshedRemoval}
          receiptRemoved={record.receiptRemoved}
          busy={busy}
          save={save}
          setProblem={setProblem}
        />
        <EntryActions
          current={current}
          active={active}
          accounts={data.accounts}
          open={open}
          askDelete={() => setDeleting(true)}
          setProblem={setProblem}
        />
        {(corrections.length > 0 || amendments.length > 0) && (
          <EntryHistory corrections={corrections} amendments={amendments} openEntry={openEntry} />
        )}
        <small className="entry-reference">
          Ref. <code>{current.id}</code>
        </small>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
      </fieldset>
      {deleting && (
        <DeleteEntry
          ledger={ledger}
          day={day}
          saved={saved}
          entry={current}
          close={() => setDeleting(false)}
          beginSave={beginSave}
        />
      )}
    </Modal>
  )
}
