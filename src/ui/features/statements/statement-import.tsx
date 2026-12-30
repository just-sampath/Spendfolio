import { useSave } from '../../shared/save'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { importStatus } from '../../../data/statement-import-status'
import { lazy, Suspense, useState } from 'react'
import { ArrowUpFromLine } from 'lucide-react'
import { dateName, newId, today } from '../../../domain/math'
import { issuerNames, newestImports } from '../../../domain/statement-import'
import type { StatementImport } from '../../../domain/statement-import'
import { Badge, Panel } from '../../shared/components/panels'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/types'
import type { Statement } from '../../../domain/model'
import { loadView } from '../../shared/components/recovery-boundary'
import { ImportDialog } from './import-dialog'

const reviewDate = (day?: string) => (day ? dateName(day, true) : 'Not read')
const pageSize = 6
const StatementReviewDialog = lazy(() =>
  loadView(async () => ({ default: (await import('./statement-reconciliation')).StatementReviewDialog })),
)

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
              : 'Cycle not read'}{' '}
          · {item.data.rows.length} rows · Saved {reviewDate(item.stagedOn)}
          {item.discarded?.reusedBy ? ' · Reused in a new review' : ''}
          {status?.phase ? ' · ' + status?.phase : ''}
        </small>
      </div>

      <Badge tone={status?.tone ?? 'soft'}>
        {item.discarded ? 'Discarded' : problem ? 'Open to validate' : (status?.label ?? 'Checking review')}
      </Badge>
      {!item.discarded && (
        <div className="import-stage-actions">
          <button type="button" className="button small secondary" onClick={review}>
            Review import
          </button>
          {status?.canDiscard && (
            <button type="button" className="text-button" onClick={discard}>
              Discard unposted import
            </button>
          )}
        </div>
      )}
      {problem && <ReadNotice read={{ ...read, error: problem }} />}
    </li>
  )
}
export function CardStatementImports({ p, card }: { p: ScreenProps; card: string }) {
  const [open, setOpen] = useState(false),
    [saved, setSaved] = useState<{ item: StatementImport; notice?: string }>()
  const [discard, setDiscard] = useState<StatementImport>(),
    [id, setId] = useState(newId)
  const { busy: discarding, problem: discardError, setProblem: setDiscardError, save } = useSave()
  const [shown, setShown] = useState(pageSize)
  const cardName = p.data.accounts.find((a) => a.id === card)?.name ?? 'Selected card'

  const read = useRead(card, p.rev, async () => {
    const items = newestImports(await p.ledger.related<StatementImport>('statement-import', 'card', card))
    let pending: Promise<Statement[]> | undefined
    const bills = () =>
      (pending ??= p.ledger.related<Statement>('statement', 'card', card).catch((error) => {
        pending = undefined
        throw error
      }))
    return { items, bills }
  })
  const list = read.value
  async function discardImport() {
    if (!discard) return
    await save(
      () =>
        p.ledger.command({
          type: 'statement-import-discard',
          id,
          day: today(),
          label: 'Discard staged credit card PDF',
          importId: discard.id,
        }),
      () => {
        setId(newId())
        setDiscard(undefined)
        read.again()
        p.saved('Import discarded. No transactions or balances changed.')
      },
    )
  }
  return (
    <Panel title="Statement imports" eyebrow="LOCAL PDF REVIEW" className="separate statement-imports">
      <div className="statement-import-intro">
        <div>
          <p className="caption">
            Read issuer PDFs on this device, including supported scans. Staging the PDF does not change balances.
            Nothing posts without your confirmation.
          </p>
        </div>
        <button type="button" className="button secondary" onClick={() => setOpen(true)}>
          <ArrowUpFromLine size={17} /> Import PDF
        </button>
      </div>
      {p.demo && (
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
              ledger={p.ledger}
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
        <button className="text-button" type="button" onClick={() => setShown((n) => n + pageSize)}>
          Load more imports
        </button>
      )}
      {discard && (
        <Modal
          title="Discard unposted import?"
          close={() => {
            if (!discarding) setDiscard(undefined)
          }}
        >
          <div className="entry-form">
            <p>
              The saved evidence, confirmed dates and earlier review decisions stay in your local history. You can
              choose a different PDF for this cycle or select this same PDF on the right card to start a fresh review.
              No ledger entries or balances will change.
            </p>
            {discardError && (
              <p role="alert" className="notice error">
                {discardError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                disabled={discarding}
                onClick={() => setDiscard(undefined)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button primary"
                disabled={discarding}
                onClick={() => void discardImport()}
              >
                {discarding ? 'Discarding…' : 'Discard import'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {open && (
        <ImportDialog
          accounts={p.data.accounts}
          ledger={p.ledger}
          card={card}
          cardName={cardName}
          close={() => setOpen(false)}
          stored={(item, notice) => {
            setSaved({ item, notice })
            setOpen(false)
            read.again()
            p.saved()
          }}
        />
      )}
      {saved && (
        <Suspense
          fallback={
            <Modal title="Saved statement import" close={() => setSaved(undefined)}>
              <p className="entry-form" role="status">
                Opening the local statement review…
              </p>
            </Modal>
          }
        >
          <StatementReviewDialog
            p={p}
            item={saved.item}
            initialNotice={saved.notice}
            cardName={cardName}
            close={() => setSaved(undefined)}
          />
        </Suspense>
      )}
    </Panel>
  )
}
