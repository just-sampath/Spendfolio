import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowUpFromLine } from 'lucide-react'
import { dateName, newId, today } from '../../../domain/math'
import { issuerNames, newestImports } from '../../../domain/statement-import'
import type { StatementImport } from '../../../domain/statement-import'
import { Badge, Panel } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/types'
import type { Statement } from '../../../domain/model'
import { canDiscardStatementReview, reviewCreatedBill, reviewId } from '../../../domain/statement-reconciliation'
import type { StatementReconciliation } from '../../../domain/statement-reconciliation'
import { loadView } from '../../shared/components/recovery-boundary'
import { ImportDialog } from './import-dialog'

const reviewDate = (day?: string) => (day ? dateName(day, true) : 'Not read')
const pageSize = 6
type ImportBadge = { label: string; tone: 'soft' | 'amber' | 'green'; canDiscard: boolean; phase?: string }
const StatementReviewDialog = lazy(() =>
  loadView(async () => ({ default: (await import('./statement-reconciliation')).StatementReviewDialog })),
)

export function CardStatementImports({ p, card }: { p: ScreenProps; card: string }) {
  const [open, setOpen] = useState(false),
    [saved, setSaved] = useState<{ item: StatementImport; notice?: string }>()
  const [discard, setDiscard] = useState<StatementImport>(),
    [discarding, setDiscarding] = useState(false),
    [discardError, setDiscardError] = useState('')
  const discardRequest = useRef(false)
  const [items, setItems] = useState<StatementImport[]>([]),
    [next, setNext] = useState<number>(),
    [problem, setProblem] = useState('')
  const [reviewedItems, setReviewedItems] = useState<ReadonlyMap<string, ImportBadge>>(new Map())
  const [loading, setLoading] = useState(true),
    [listRevision, setListRevision] = useState(0)
  const requestId = useRef(0)
  const cardName = p.data.accounts.find((a) => a.id === card)?.name ?? 'Selected card'
  const readMore = async (after = 0) => {
    const n = ++requestId.current
    setLoading(true)
    setProblem('')
    try {
      const all = newestImports(await p.ledger.related<StatementImport>('statement-import', 'card', card)),
        shown = all.slice(after, after + pageSize)
      if (requestId.current !== n) return
      setItems((xs) => (after ? [...xs, ...shown] : shown))
      setNext(all.length > after + pageSize ? after + pageSize : undefined)
      if (!after) setReviewedItems(new Map())
      let bills: Promise<Statement[]> | undefined
      for (const item of shown) {
        if (item.discarded || requestId.current !== n) continue
        let status: ImportBadge = { label: 'Saved for validation', tone: 'soft', canDiscard: false }
        try {
          const review = await p.ledger.document<StatementReconciliation>(reviewId(item.id))
          const last =
            review && !review.decisions.length && (review.undone || !review.origins.length) && !review.bill
              ? await p.ledger.recorded(review.operation)
              : undefined
          status.canDiscard =
            !review ||
            (canDiscardStatementReview(review, last) &&
              !(await reviewCreatedBill(
                p.ledger,
                item.id,
                await (bills ??= p.ledger.related<Statement>('statement', 'card', card)),
              )))
          if (review?.undone) status.label = 'Undone'
          else {
            if (review) status.phase = status.canDiscard ? 'Dates confirmed' : 'Review started'
            const { report, validation } = await p.ledger.statementReview(item.id)
            const count = validation?.counts
            if (report.status === 'reconciled') {
              status.label = 'Reconciled'
              status.tone = 'green'
            } else if (count?.missing) {
              status.label = count.missing + ' missing'
              status.tone = 'amber'
            } else if (count && count['needs-you'] + count.possible) {
              status.label = count['needs-you'] + count.possible + ' need you'
              status.tone = 'amber'
            } else if (count?.['book-only']) {
              status.label = count['book-only'] + ' only in your book'
              status.tone = 'amber'
            } else if (count?.matched) {
              status.label = 'Matches ready'
              status.tone = 'green'
            } else if (review) status.label = 'Review started'
          }
        } catch {
          status.label = 'Open to validate'
        }
        if (requestId.current === n) setReviewedItems((xs) => new Map([...xs, [item.id, status]]))
      }
    } catch (e) {
      if (requestId.current === n) setProblem(errorText(e))
    } finally {
      if (requestId.current === n) setLoading(false)
    }
  }
  useEffect(() => {
    void readMore()
    return () => {
      requestId.current++
    }
  }, [p.ledger, p.rev, card, listRevision])
  async function discardImport() {
    if (!discard || discardRequest.current) return
    discardRequest.current = true
    setDiscarding(true)
    setDiscardError('')
    try {
      await p.ledger.command({
        type: 'statement-import-discard',
        id: newId(),
        day: today(),
        label: 'Discard staged credit card PDF',
        importId: discard.id,
      })
      setDiscard(undefined)
      setListRevision((n) => n + 1)
      p.saved('Import discarded. No transactions or balances changed.')
    } catch (e) {
      setDiscardError(errorText(e))
    } finally {
      discardRequest.current = false
      setDiscarding(false)
    }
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
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {items.length > 0 && (
        <ul className="statement-list import-staged-list">
          {items.map((item) => (
            <li key={item.id}>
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
                  {reviewedItems.get(item.id)?.phase ? ' · ' + reviewedItems.get(item.id)?.phase : ''}
                </small>
              </div>
              <Badge tone={item.discarded ? 'soft' : (reviewedItems.get(item.id)?.tone ?? 'soft')}>
                {item.discarded ? 'Discarded' : (reviewedItems.get(item.id)?.label ?? 'Checking review')}
              </Badge>
              {!item.discarded && (
                <div className="import-stage-actions">
                  <button type="button" className="button small secondary" onClick={() => setSaved({ item })}>
                    Review import
                  </button>
                  {reviewedItems.get(item.id)?.canDiscard && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setDiscardError('')
                        setDiscard(item)
                      }}
                    >
                      Discard unposted import
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <button className="text-button" type="button" disabled={loading} onClick={() => void readMore(next)}>
          {loading ? 'Reading…' : 'Load more imports'}
        </button>
      )}
      {discard && (
        <Modal
          title="Discard unposted import?"
          close={() => {
            if (!discardRequest.current) setDiscard(undefined)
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
          p={p}
          card={card}
          cardName={cardName}
          close={() => setOpen(false)}
          stored={(item, notice) => {
            setSaved({ item, notice })
            setOpen(false)
            setListRevision((n) => n + 1)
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
