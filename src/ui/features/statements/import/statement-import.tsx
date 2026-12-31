import { useSave } from '../../../shared/forms/save'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import { importStatus } from '../../../../data/statements/statement-import-status'
import { useState } from 'react'
import { ArrowUpFromLine } from 'lucide-react'
import { issuerNames, newestImports } from '../../../../domain/statements/statement-import'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { Badge, Panel } from '../../../shared/components/panels'
import { Modal } from '../../../shared/components/dialog'
import type { ScreenProps } from '../../../shared/core/types'
import type { ReviewData } from '../review/use-statement-review'
import type { Statement } from '../../../../domain/core/model'
import { SavedReview } from '../review/saved-review'
import { ImportDialog } from './import-dialog'
import { Button } from '../../../shared/components/button'
import { day as reviewDate } from '../review/review-labels'
import { discardImportCommand } from '../commands/staging'

const pageSize = 6

function StagedImport({
  ledger,
  item,
  bills,
  review,
  discard,
}: {
  ledger: ScreenProps['ledger']
  item: StatementImport
  bills: () => Promise<Statement[]>
  review: () => void
  discard: () => void
}) {
  const read = useRead(item.id, bills, () => importStatus(ledger, item, bills))
  const status = read.updating ? undefined : read.value
  const problem = read.error ?? status?.problem
  return (
    <li>
      <div>
        <strong>{issuerNames[item.data.issuer]}</strong>
        <small>
          {item.data.period.close
            ? 'Closed ' + reviewDate(item.data.period.close)
            : item.data.period.statementDate
              ? 'Statement dated ' + reviewDate(item.data.period.statementDate)
              : 'Closing date not read'}
        </small>
        <small>
          {item.data.rows.length} rows, saved {reviewDate(item.stagedOn)}
        </small>
        {item.discarded?.reusedBy && <small>Reused in a new review</small>}
        {status?.phase && <small>{status.phase}</small>}
      </div>

      <Badge tone={status?.tone ?? 'soft'}>
        {item.discarded ? 'Discarded' : problem ? 'Open to validate' : (status?.label ?? 'Checking review')}
      </Badge>
      {!item.discarded && (
        <div className="import-stage-actions">
          <Button size="compact" onClick={review}>
            Review import
          </Button>
          {status?.canDiscard && (
            <Button tone="text" onClick={discard}>
              Discard this import
            </Button>
          )}
        </div>
      )}
      {problem && <ReadNotice read={{ ...read, error: problem }} />}
    </li>
  )
}
export function CardStatementImports({
  ledger,
  rev,
  demo,
  data,
  navigate,
  open: openForm,
  saved: reportSaved,
  card,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'demo' | 'navigate' | 'open' | 'saved'> & { data: ReviewData; card: string }) {
  const [open, setOpen] = useState(false),
    [saved, setSaved] = useState<{ item: StatementImport; notice?: string }>()
  const [discard, setDiscard] = useState<StatementImport>()
  const { busy: discarding, problem: discardError, setProblem: setDiscardError, save, operation } = useSave()
  const [shown, setShown] = useState(pageSize)
  const cardName = data.accounts.find((a) => a.id === card)?.name ?? 'Selected card'

  const read = useRead(card, rev, async () => {
    const items = newestImports(await ledger.related<StatementImport>('statement-import', 'card', card))
    let pending: Promise<Statement[]> | undefined
    const bills = () =>
      (pending ??= ledger.related<Statement>('statement', 'card', card).catch((error) => {
        pending = undefined
        throw error
      }))
    return { items, bills }
  })
  const list = read.value
  async function discardImport() {
    if (!discard) return
    await save(
      () => ledger.command(discardImportCommand(operation(discard.id), discard.id)),
      () => {
        setDiscard(undefined)
        read.again()
        reportSaved('Import discarded. No transactions or balances changed.')
      },
    )
  }
  return (
    <Panel title="Statement imports" className="separate statement-imports">
      <div className="statement-import-intro">
        <div>
          <p className="caption">
            Read card statements on this device, including supported scans. Your entries and balances change only when
            you confirm changes in the review.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <ArrowUpFromLine size={17} /> Import PDF
        </Button>
      </div>
      {demo && (
        <p className="caption">
          In the sample book, saved imports are temporary. Try only a synthetic or redacted PDF here.
        </p>
      )}
      <ReadNotice read={read} />
      {list && list.items.length > 0 && (
        <ul className="statement-list import-staged-list">
          {list.items.slice(0, shown).map((item) => (
            <StagedImport
              key={item.id}
              ledger={ledger}
              item={item}
              bills={list.bills}
              review={() => setSaved({ item })}
              discard={() => {
                setDiscardError('')
                setDiscard(item)
              }}
            />
          ))}
        </ul>
      )}
      {list && list.items.length > shown && (
        <Button tone="text" onClick={() => setShown((n) => n + pageSize)}>
          Load more imports
        </Button>
      )}
      {discard && (
        <Modal
          title="Discard this import?"
          close={() => {
            if (!discarding) setDiscard(undefined)
          }}
        >
          <div className="entry-form">
            <p>
              The saved evidence, confirmed dates and earlier review decisions stay in your local history. You can
              choose a different PDF for this cycle or select this same PDF on the right card to start a fresh review.
              Your entries and balances will not change.
            </p>
            {discardError && (
              <p role="alert" className="notice error">
                {discardError}
              </p>
            )}
            <div className="form-actions">
              <Button disabled={discarding} onClick={() => setDiscard(undefined)}>
                Cancel
              </Button>
              <Button tone="primary" disabled={discarding} onClick={() => discardImport()}>
                {discarding ? 'Discarding…' : 'Discard import'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {open && (
        <ImportDialog
          accounts={data.accounts}
          ledger={ledger}
          card={card}
          cardName={cardName}
          close={() => setOpen(false)}
          stored={(item, notice) => {
            setSaved({ item, notice })
            setOpen(false)
            read.again()
            reportSaved()
          }}
        />
      )}
      {saved && (
        <SavedReview
          ledger={ledger}
          rev={rev}
          data={data}
          navigate={navigate}
          open={openForm}
          saved={reportSaved}
          item={saved.item}
          initialNotice={saved.notice}
          cardName={cardName}
          close={() => setSaved(undefined)}
        />
      )}
    </Panel>
  )
}
