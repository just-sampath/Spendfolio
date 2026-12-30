import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, CircleAlert, FileText, Link2, ListChecks, RefreshCw, Undo2 } from 'lucide-react'
import type {
  LaterOpening,
  ReviewCandidates,
  ReviewFlag,
  ReviewRowProjection,
  ReviewView,
} from '../../../domain/statement-reconciliation-work'
import type { Account, CardComponents, Claim, Entry } from '../../../domain/model'
import { hdfcLaterTax, installmentEvidence, installmentParts } from '../../../domain/statement-emi'
import { liquidKinds } from '../../../domain/model'
import { addMonths, dateName, fmt, newId, parseMoney, sum, today } from '../../../domain/math'
import {
  cycleKeys,
  emiParts,
  inlineKinds,
  isReviewLink,
  possibleEmiRow,
  rowBindings,
  sourceRow,
} from '../../../domain/statement-reconciliation'
import { dayDistance } from '../../../domain/statement-rows'
import type { EmiPart, ReviewAction, ReviewPosting, ReviewRowRef } from '../../../domain/statement-reconciliation'
import { simpleAmountCorrection } from '../../../domain/statement-session'
import type { StatementSessionCommand } from '../../../domain/statement-session'
import { defaultStatementPreferences, normalizeMerchant } from '../../../domain/statement-validation'
import { issuerNames, unsupportedStatementType } from '../../../domain/statement-import'
import type { StatementImport, StatementImportRow } from '../../../domain/statement-import'
import { staleReview } from '../../../data/repository'
import { Badge, Field } from '../../shared/components/panels'
import { entryNames } from '../../shared/labels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { IssuerConversion, IssuerInstallment, IssuerTax } from './statement-issuer'
import { StatementEvidence } from './statement-evidence'
import { displayTime, printedTime, StatementValidate } from './statement-validate'
import type { ReviewPosition, ValidatedRow } from './statement-validate'
import { DiscardDraft } from '../../shared/components/discard-dialog'
import { StatementDraftContext, StatementDrafts, useStatementDraft } from './statement-drafts'
import { useLeaveWarning } from '../../shared/leave-warning'
import type { ScreenProps } from '../../shared/types'

const statusNames = {
  staged: 'Staged only',
  'in-review': 'In review',
  'needs-attention': 'Needs attention',
  reconciled: 'Reconciled',
}
const rowNames = {
  open: 'Unreviewed',
  deferred: 'Deferred',
  skipped: 'Skipped',
  linked: 'Linked',
  posted: 'Posted',
  'movement-changed': 'Link needs review',
}
const flags: Record<ReviewFlag, string> = {
  'source-gaps': 'The PDF still has extraction gaps or source warnings.',
  'source-unverified': 'The printed figures cannot be independently checked for this layout.',
  'source-difference': 'The extracted statement totals disagree with the printed figures.',
  'source-summary-only': 'The summary has extra charges without independently mapped transaction lines.',
  'cycle-overlap': 'The confirmed dates overlap another bill.',
  'row-date-outside-cycle': 'One or more source rows are dated outside the confirmed cycle.',
  'unresolved-rows': 'Some source rows are not linked to active movements.',
  'unmatched-ledger': 'Some card movements in this cycle are not in the reviewed source.',
  'later-opening': 'This card’s opening balance is dated after this cycle began, so it may already include these rows.',
  'prior-balance-difference': 'The opening ledger balance differs from the previous balance printed by the issuer.',
  'closing-difference': 'The live closing balance differs from the printed total due.',
  'bill-unlinked': 'No bill is attached to this review.',
  'bill-changed': 'The attached bill was withdrawn or its printed amounts or dates have changed.',
  'bill-rounding-unconfirmed': 'The saved bill has an issuer adjustment that has not been confirmed in this review.',
  'bill-conflict': 'A bill exists for these dates but its printed amount, minimum or due date differs.',
}
const entryType: Record<ReviewPosting['kind'], string> = {
  purchase: 'Purchase',
  fees: 'Standalone fee or interest',
  payment: 'Card payment',
  refund: 'Purchase refund',
  cashback: 'Separate cashback',
  'reward-credit': 'Reward points redeemed to card',
  emi: 'Billed EMI',
  'emi-tax': 'GST on earlier EMI interest',
}
const names: Record<EmiPart, string> = {
  principal: 'Principal',
  interest: 'Interest',
  interestGst: 'GST on interest',
  fee: 'Fees',
  feeGst: 'GST on fees',
  adjustment: 'Issuer rounding',
}
const format = (n?: number) => (n === undefined ? 'Not available' : fmt(n))
const signed = (n: number) => (n > 0 ? '+' + fmt(n) : fmt(n))
const day = (x?: string) => (x ? dateName(x, true) : 'Not read')
const number = (id: string) => id.slice(4)
const charge = (row: StatementImportRow) => row.direction === 'charge'
const blocked = (error: unknown) => errorText(error) === staleReview

type StatementReviewProps = {
  p: ScreenProps
  item: StatementImport
  cardName: string
  close: () => void
  initialNotice?: string
}
export function StatementReviewDialog(props: StatementReviewProps) {
  return <StatementReview key={props.item.id} {...props} />
}
function StatementReview({ p, item, cardName, close, initialNotice }: StatementReviewProps) {
  const [drafts] = useState(() => new StatementDrafts())
  const [position, setPosition] = useState<ReviewPosition>({ filter: 'all', page: 0 })
  const [discard, setDiscard] = useState<{ leave: () => void }>()
  useLeaveWarning(useCallback(() => drafts.dirty, [drafts]))
  const [view, setView] = useState<ReviewView>(),
    [pending, setPending] = useState(false),
    [saving, setSaving] = useState(false),
    [stale, setStale] = useState(false),
    [problem, setProblem] = useState('')
  const [showSource, sourceOpen] = useState(false),
    [editCycle, setEditCycle] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false)
  const [feedback, setFeedback] = useState(initialNotice ? { message: initialNotice, offerUndo: false } : undefined)
  const feedbackId = useId()
  const actionId = useRef<StatementSessionCommand | undefined>(undefined),
    busy = useRef(false)
  const alive = useRef(true)
  const load = async (refresh = false) => {
    setProblem('')
    setPending(true)
    try {
      const next = await p.ledger.statementReview(item.id)
      if (alive.current) {
        setView(next)
        setStale(false)
        actionId.current = undefined
        if (refresh) {
          setUndoOpen(false)
          setEditCycle(false)
          setPosition((previous) => ({ ...previous, active: undefined }))
        }
      }
    } catch (err) {
      if (alive.current) setProblem(errorText(err))
    } finally {
      if (alive.current) setPending(false)
    }
  }
  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [p.ledger, item.id])
  const revisionRead = useRead(view ? item.id + ':' + view.revision : undefined, p.rev, () =>
    p.ledger.adapter.revision(),
  )
  const revisionUnverified = revisionRead.loading || revisionRead.updating || Boolean(revisionRead.error)
  // Its own save moves the ledger on before the refreshed review arrives.
  const needsRefresh =
    stale ||
    (!saving && !revisionUnverified && revisionRead.value !== undefined && revisionRead.value !== view?.revision)
  const reviewDisabled = pending || needsRefresh || revisionUnverified
  async function session(action: StatementSessionCommand['action'], notice: string) {
    if (!view || busy.current || reviewDisabled || showSource) return false
    const label = 'Credit card statement review'
    const earlier = actionId.current
    const next =
      earlier && JSON.stringify(earlier.action) === JSON.stringify(action)
        ? earlier
        : {
            type: 'statement-session' as const,
            id: newId(),
            day: today(),
            label,
            importId: item.id,
            expectedRevision: view.revision,
            action,
          }
    actionId.current = next
    busy.current = true
    setPending(true)
    setSaving(true)
    setProblem('')
    setFeedback(undefined)
    try {
      await p.ledger.command(next)
    } catch (err) {
      if (alive.current) {
        setProblem(errorText(err))
        if (blocked(err)) setStale(true)
        setPending(false)
        setSaving(false)
      }
      busy.current = false
      return false
    }
    if (alive.current) {
      const rows = committedRows(action, view)
      drafts.clearRows(rows)
      if (action.type === 'review' && action.action.type === 'cycle') drafts.write('cycle', 'dates', undefined)
      p.saved()
      // The save already committed; report any refresh failure separately.
      try {
        const fresh = await p.ledger.statementReview(item.id)
        if (alive.current) {
          setView(fresh)
          setStale(false)
          setEditCycle(false)
          actionId.current = undefined
          setPosition((previous) => ({ ...previous, active: undefined }))
        }
      } catch {
        if (alive.current) {
          setStale(true)
          setProblem('Saved. Refresh this view before confirming another action.')
        }
      } finally {
        if (alive.current) {
          setFeedback({ message: notice, offerUndo: action.type === 'add' && action.rows.length > 0 })
          setPending(false)
          setSaving(false)
        }
      }
    }
    busy.current = false
    return true
  }
  const confirm: Save = (action, notice) => session({ type: 'review', action }, notice)
  const leaveReview = (after?: () => void) => {
    if (busy.current) return
    const leave = () => {
      close()
      after?.()
    }
    if (drafts.dirty) setDiscard({ leave })
    else leave()
  }
  const closeIfIdle = () => leaveReview()
  const r = view?.report,
    cycle = view?.review?.cycle
  const reviewed = item.id === view?.source.id ? view?.review : undefined
  const canUndo = Boolean(
    reviewed &&
    !reviewed.undone &&
    (reviewed.decisions.length ||
      reviewed.origins.length ||
      reviewed.bill ||
      reviewed.relatedEntries?.length ||
      reviewed.corrections?.length ||
      reviewed.movedCharges?.length ||
      reviewed.allocatedPayments?.length),
  )
  return (
    <StatementDraftContext.Provider value={drafts}>
      <Modal
        title="Saved statement import"
        close={closeIfIdle}
        className="statement-import-dialog statement-review-dialog"
        describedBy={feedback?.message === initialNotice && initialNotice ? feedbackId : undefined}
        headerFeedback={
          <div className="statement-feedback">
            <p id={feedbackId} role="status" aria-atomic="true">
              {feedback?.message}
            </p>
            {problem && (
              <p className="notice error" role="alert">
                {problem}
              </p>
            )}
            {feedback?.offerUndo && canUndo && !showSource && (
              <button
                type="button"
                className="button small secondary"
                disabled={reviewDisabled}
                onClick={() => setUndoOpen(true)}
              >
                <Undo2 size={15} /> Undo
              </button>
            )}
          </div>
        }
      >
        <div className="entry-form statement-review">
          <header className="review-deck">
            <div className="review-deck-context">
              <span className="eyebrow">
                <ListChecks size={15} /> STATEMENT REVIEW
              </span>
              <Badge tone={r?.status === 'reconciled' ? 'green' : 'amber'}>
                {reviewed?.undone
                  ? 'Undone'
                  : view?.provisionalCycle
                    ? 'Validate'
                    : r
                      ? statusNames[r.status]
                      : 'Staged only'}
              </Badge>
            </div>
            <h3>{issuerNames[item.data.issuer]}</h3>
            <p>
              {cardName} <span aria-hidden="true">·</span>{' '}
              {cycle
                ? dateName(cycle.start) + ' – ' + dateName(cycle.close, true)
                : item.data.rows.length + ' source rows'}
            </p>
            <dl className="review-meters">
              <div>
                <dt>Printed total due</dt>
                <dd>{format(item.data.printed.totalDue)}</dd>
              </div>
              <div>
                <dt>Ledger due at close</dt>
                <dd>{r?.ledger ? fmt(Math.max(0, -r.ledger.closingSigned)) : 'Not checked'}</dd>
              </div>
              <div>
                <dt>Closing difference</dt>
                <dd>
                  {r?.ledger?.closingDifference !== undefined ? signed(r.ledger.closingDifference) : 'Not checked'}
                </dd>
              </div>
              <div>
                <dt>Left to pay</dt>
                <dd>{r?.bill?.remaining !== undefined ? fmt(r.bill.remaining) : 'Bill not attached'}</dd>
              </div>
            </dl>
          </header>
          <div className="review-data-nav" aria-label="Statement review view">
            <button
              className={'button small ' + (!showSource ? 'primary' : 'secondary')}
              aria-pressed={!showSource}
              onClick={() => sourceOpen(false)}
            >
              Review ledger
            </button>
            <button
              className={'button small ' + (showSource ? 'primary' : 'secondary')}
              aria-pressed={showSource}
              onClick={() => sourceOpen(true)}
            >
              <FileText size={15} /> Source PDF evidence
            </button>
            {canUndo && (
              <button
                type="button"
                className="button small secondary validate-undo-link"
                disabled={reviewDisabled}
                onClick={() => {
                  sourceOpen(false)
                  setUndoOpen(true)
                }}
              >
                <Undo2 size={15} /> Undo this import
              </button>
            )}
          </div>
          {view && revisionUnverified && !needsRefresh && !saving && (
            <div role="group" aria-label="Statement review freshness">
              <ReadNotice
                read={revisionRead}
                loading="Checking that this review is current…"
                updating="Checking that this review is current…"
              />
              {revisionRead.error && (
                <p className="caption">
                  The figures are from the last review. Check the current ledger before confirming any action.
                </p>
              )}
            </div>
          )}
          {needsRefresh && (
            <div className="review-alert" role="status">
              <p>Another change affected this preview. No new confirmation can use it.</p>
              <button className="button small secondary" disabled={pending} onClick={() => void load(true)}>
                <RefreshCw size={15} /> Refresh review
              </button>
            </div>
          )}
          {!view && !problem && (
            <p className="caption" role="status">
              Reading the statement and local ledger…
            </p>
          )}
          {!view && problem && (
            <button className="button secondary" disabled={pending} onClick={() => void load(true)}>
              Retry review
            </button>
          )}
          {showSource ? (
            <div className="review-section">
              <StatementEvidence data={item.data} />
              <p className="caption">
                {item.reviewed.issuerRounding === undefined
                  ? 'No issuer rounding was noted when staging.'
                  : 'Rounding noted when staging: ' +
                    signed(item.reviewed.issuerRounding) +
                    '. A source note does not post an adjustment.'}
              </p>
            </div>
          ) : (
            view && (
              <>
                {!cycle || editCycle ? (
                  <CycleForm
                    key={'cycle:' + view.revision}
                    view={view}
                    disabled={reviewDisabled}
                    confirm={confirm}
                    cancel={editCycle ? () => setEditCycle(false) : undefined}
                  />
                ) : (
                  <section className="review-cycle" aria-label="Confirmed cycle">
                    <span className="review-step">01</span>
                    <div>
                      <strong>
                        {view.provisionalCycle ? 'Billing dates from the statement' : 'Billing cycle confirmed'}
                      </strong>
                      <p>
                        {day(cycle.start)} to {day(cycle.close)} · Due {day(cycle.due)}
                      </p>
                    </div>
                    {view.provisionalCycle && (
                      <button
                        type="button"
                        className="button small secondary"
                        disabled={reviewDisabled}
                        onClick={() => setEditCycle(true)}
                      >
                        Review billing dates
                      </button>
                    )}
                    {view.review &&
                      !view.review.bill &&
                      !view.review.decisions.length &&
                      cycleKeys.some((k) => !item.data.period[k]) && (
                        <button
                          className="button small secondary"
                          onClick={() => setEditCycle(true)}
                          disabled={reviewDisabled}
                        >
                          Edit dates
                        </button>
                      )}
                  </section>
                )}
                {cycle && !editCycle && (
                  <>
                    {r!.opening && (
                      <OpeningBox
                        key={'opening:' + view.revision}
                        opening={r!.opening}
                        disabled={reviewDisabled}
                        move={async () => {
                          await session({ type: 'move-opening' }, 'Opening balance moved before this cycle')
                        }}
                      />
                    )}
                    {view.validation && (
                      <StatementValidate
                        key={'check:' + view.revision}
                        statement={view.source}
                        validation={view.validation}
                        projections={r!.rows}
                        catalog={p.data.catalog}
                        disabled={reviewDisabled || Boolean(r!.opening)}
                        reviewDisabled={reviewDisabled}
                        position={position}
                        setPosition={setPosition}
                        add={(rows, includeMatches) =>
                          session(
                            { type: 'add', rows, includeMatches },
                            rows.length
                              ? rows.length +
                                  ' ' +
                                  (rows.length === 1 ? 'entry' : 'entries') +
                                  ' added from the ' +
                                  day(cycle.close) +
                                  ' statement. Undo is available here.'
                              : 'Matches verified. No money moved.',
                          )
                        }
                        editor={(item, state) =>
                          item.row && (
                            <RowEditor
                              key={item.row.id + ':' + view.revision}
                              p={p}
                              view={view}
                              row={item.row}
                              state={state}
                              match={item}
                              disabled={reviewDisabled}
                              save={confirm}
                              act={session}
                              stale={() => setStale(true)}
                              manual={(kind) =>
                                leaveReview(() => {
                                  if (kind === 'emi') p.navigate('plans')
                                  else if (kind === 'reward-credit')
                                    p.open({ kind: 'reward-credit', account: view.source.card })
                                  else if (
                                    kind === 'purchase' ||
                                    kind === 'card-payment' ||
                                    kind === 'refund' ||
                                    kind === 'cashback'
                                  )
                                    p.open({ kind: 'entry', entryKind: kind, account: view.source.card })
                                  else p.navigate('activity')
                                })
                              }
                            />
                          )
                        }
                        bookAction={(match) =>
                          match.entry?.kind === 'purchase' &&
                          !match.entry.statement &&
                          !match.entry.nextCycle?.includes(view.source.card) &&
                          match.entry.day >= cycle.start &&
                          match.entry.day <= cycle.close && (
                            <MoveNext
                              label={match.entry.label}
                              disabled={reviewDisabled}
                              move={() =>
                                session(
                                  { type: 'move-next', entry: match.entry!.id },
                                  'Moved to the next bill. No ledger amounts changed.',
                                )
                              }
                            />
                          )
                        }
                      />
                    )}
                    <BillBox key={'bill:' + view.revision} view={view} disabled={reviewDisabled} save={confirm} />
                  </>
                )}
              </>
            )
          )}
          {undoOpen && view && (
            <UndoImport
              key={'undo:' + view.revision}
              p={p}
              view={view}
              disabled={reviewDisabled}
              keep={() => setUndoOpen(false)}
              undo={async () => {
                const saved = await session({ type: 'undo' }, 'Import undone. Your statement is still saved.')
                if (saved) setUndoOpen(false)
                return saved
              }}
            />
          )}
          <div className="form-actions">
            <button type="button" className="button secondary" disabled={pending} onClick={closeIfIdle}>
              Done
            </button>
          </div>
        </div>
        {discard && <DiscardDraft keep={() => setDiscard(undefined)} discard={discard.leave} />}
      </Modal>
    </StatementDraftContext.Provider>
  )
}
function committedRows(action: StatementSessionCommand['action'], view: ReviewView): string[] {
  if (action.type === 'add')
    return [
      ...action.rows.map(({ row }) => row),
      ...(action.includeMatches
        ? (view.validation?.items.flatMap((item) =>
            item.status === 'matched' && !item.committed && item.row && item.entry && item.as ? [item.row] : [],
          ) ?? [])
        : []),
    ]
  if (action.type === 'correct') return [action.row]
  if (action.type === 'adopt') return action.posting.rows.map(({ row }) => row)
  if (action.type === 'convert') return [action.row, ...(action.posting?.rows.map(({ row }) => row) ?? [])]
  if (action.type === 'review') {
    const decision = action.action
    if (decision.type === 'link' || decision.type === 'post') return decision.rows.map(({ row }) => row)
    if (decision.type === 'dismiss') return [decision.row]
  }
  return []
}
type Save = (a: ReviewAction, notice: string) => Promise<boolean>
type Session = (a: StatementSessionCommand['action'], notice: string) => Promise<boolean>

function MoveNext({ label, disabled, move }: { label: string; disabled: boolean; move: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="button small secondary validate-row-action"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        Move to next bill
      </button>
      {open && (
        <div className="validate-inline-confirm">
          <p>
            Move “{label}” to the next bill? Its date and amount stay the same. The printed totals of past bills do not
            change.
          </p>
          <button type="button" className="button small secondary" disabled={disabled} onClick={() => setOpen(false)}>
            Keep here
          </button>
          <button type="button" className="button small primary" disabled={disabled} onClick={() => void move()}>
            Confirm next bill
          </button>
        </div>
      )}
    </>
  )
}
function UndoImport({
  p,
  view,
  disabled,
  keep,
  undo,
}: {
  p: ScreenProps
  view: ReviewView
  disabled: boolean
  keep: () => void
  undo: () => Promise<boolean>
}) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof p.ledger.statementUndo>>>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    p.ledger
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
  }, [p.ledger, view.source.id, view.revision])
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
function OpeningBox({
  opening,
  disabled,
  move,
}: {
  opening: LaterOpening
  disabled: boolean
  move: (opening: LaterOpening) => Promise<void>
}) {
  const [checked, setChecked] = useState(false),
    { before } = opening
  return (
    <section className="review-section review-opening" aria-labelledby="review-opening-title">
      <header className="review-section-head">
        <CircleAlert size={18} aria-hidden="true" />
        <div>
          <h3 id="review-opening-title">Move the opening balance first</h3>
          <p>{opening.days.map((x) => fmt(x.amount) + ' on ' + day(x.day)).join(', ')}</p>
        </div>
      </header>
      <p>
        This card was added with its balance on that day, which may already include what this statement printed.
        Recording these rows as well would count them twice.
      </p>
      {before ? (
        <>
          <p>
            The card will start at {fmt(before.balance)} on {day(before.day)} instead, the balance before this
            statement.
            {before.derived &&
              ' The statement does not print that balance. It is the total due less every row on it.'}{' '}
            Then record every row here, and add anything newer than the statement yourself.
          </p>
          {!!opening.corrections.length && (
            <p className="caption">
              You also corrected this card’s balance on{' '}
              {opening.corrections.map((x) => day(x.day) + ' (' + signed(x.delta) + ')').join(', ')}. Delete that
              correction in Activity, because it was measured against the old opening balance.
            </p>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {before.derived
              ? 'I checked that this was the balance before the statement.'
              : 'I checked the previous balance on the statement.'}
          </label>
          <button
            type="button"
            className="button primary small"
            disabled={disabled || !checked}
            onClick={() => void move(opening)}
          >
            Move opening balance
          </button>
        </>
      ) : (
        <p className="caption">
          The balance before this statement could not be read, or its figures do not add up. In Activity, add two
          balance corrections: one that cancels the opening balance on its own date, and one dated the day before this
          cycle with the balance the bank shows.
        </p>
      )}
    </section>
  )
}
function CycleForm({
  view,
  disabled,
  confirm,
  cancel,
}: {
  view: ReviewView
  disabled: boolean
  confirm: Save
  cancel?: () => void
}) {
  const [checked, setChecked] = useState(false)
  const m = view.source.data.period
  const [draft, setDraft] = useStatementDraft<Partial<Record<(typeof cycleKeys)[number], string>>>('cycle', 'dates', {})
  const action = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (disabled || !checked) return
    const data = new FormData(e.currentTarget)
    void confirm(
      {
        type: 'cycle',
        cycle: { start: String(data.get('start')), close: String(data.get('close')), due: String(data.get('due')) },
      },
      'Billing cycle confirmed. No money moved.',
    )
  }
  return (
    <section className="review-section">
      <header className="review-section-head">
        <span className="review-step">01</span>
        <div>
          <h3>Confirm billing dates</h3>
          <p>Confirm the dates from the original. A generation date is not a closing date.</p>
        </div>
      </header>
      {!!view.review?.origins.length && (
        <p className="caption">
          If the dates were wrong, take back any still-active posting created from this source before changing the
          cycle.
        </p>
      )}
      {m.statementDate && (
        <p className="caption">Source generation date: {day(m.statementDate)}. This is kept separately.</p>
      )}
      <form autoComplete="off" onSubmit={action} className="review-cycle-form">
        <div className="review-date-grid">
          {cycleKeys.map((k, i) => (
            <Field
              key={k}
              label={['Cycle starts', 'Cycle closes', 'Payment due date'][i]}
              hint={
                m[k]
                  ? m.yearDerived?.includes(k)
                    ? 'Read from source; year derived'
                    : 'Read from source'
                  : 'Not read. Enter the issuer’s date.'
              }
            >
              <input
                type="date"
                name={k}
                value={m[k] ?? draft[k] ?? view.review?.cycle[k] ?? ''}
                readOnly={Boolean(m[k])}
                min="1900-01-01"
                max={k === 'due' ? '2199-12-31' : today()}
                required
                disabled={disabled}
                onChange={(event) => {
                  setDraft({ ...draft, [k]: event.target.value })
                  setChecked(false)
                }}
              />
            </Field>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={disabled} />{' '}
          I checked the card and these billing dates against the issuer’s statement.
        </label>
        <div className="form-actions">
          {cancel && (
            <button type="button" className="button secondary" onClick={cancel}>
              Cancel
            </button>
          )}
          <button className="button primary" disabled={!checked || disabled}>
            Confirm cycle
          </button>
        </div>
      </form>
    </section>
  )
}
function RowEditor({
  p,
  view,
  row,
  state,
  match,
  disabled,
  save,
  act,
  stale,
  manual,
}: {
  p: ScreenProps
  view: ReviewView
  row: StatementImportRow
  state: ReviewRowProjection
  match: ValidatedRow
  disabled: boolean
  save: Save
  act: Session
  stale: () => void
  manual: (kind: string) => void
}) {
  const unsupported = unsupportedStatementType(row)
  const [mode, setMode] = useStatementDraft<'link' | 'post' | 'dismiss'>(
    row.id,
    'mode',
    unsupported ? 'dismiss' : 'link',
    false,
  )
  const [pick, setPick] = useStatementDraft(
    row.id,
    'link',
    match.status === 'matched' || match.status === 'possible' ? (match.entry?.id ?? '') : '',
  )
  const [candidates, setCandidates] = useState<ReviewCandidates>(),
    [problem, setProblem] = useState('')
  const [accept, setAccept] = useState(false),
    [loading, setLoading] = useState(true)
  const [group, setGroup] = useStatementDraft(row.id, 'group', false)
  const [parts, setParts] = useStatementDraft<Record<string, EmiPart>>(row.id, 'parts', {})
  const [later, setLater] = useStatementDraft<'defer' | 'skip'>(row.id, 'later', 'defer')
  const [reason, setReason] = useStatementDraft(row.id, 'reason', '')
  const r = view.review!,
    linked = state.decision && isReviewLink(state.decision) ? state.decision : undefined
  const issuerInstallment = installmentEvidence(view.source, row),
    issuerTax = hdfcLaterTax(view.source, row)
  const issuerRefs = issuerInstallment ? installmentParts(view.source, row) : []
  const refs: ReviewRowRef[] = issuerRefs.length
    ? issuerRefs
    : group
      ? Object.entries(parts).map(([row, component]) => ({ row, component }))
      : [{ row: row.id }]
  const validGroup = issuerRefs.length > 0 || !group || Boolean(parts[row.id] && refs.length > 0 && refs.length <= 24)
  const allowed = inlineKinds(row, view.source)
  const groupable =
    !issuerInstallment &&
    !issuerTax &&
    possibleEmiRow(row) &&
    view.source.data.rows.some((x) => x.id !== row.id && possibleEmiRow(x) && dayDistance(x.day, row.day) <= 7)
  const eligibleParts = groupable
    ? view.source.data.rows
        .filter(
          (x) =>
            possibleEmiRow(x) &&
            dayDistance(x.day, row.day) <= 7 &&
            !r.decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => ref.row === x.id)),
        )
        .slice(0, 70)
    : []
  const key = JSON.stringify(refs)
  useEffect(() => {
    if (linked || disabled || mode !== 'link' || !validGroup) return
    let current = true
    setCandidates(undefined)
    setLoading(true)
    setProblem('')
    p.ledger
      .statementCandidates(
        view.source.id,
        view.revision,
        refs,
        issuerInstallment || group ? 'emi' : issuerTax ? 'emi-tax' : undefined,
      )
      .then((value) => {
        if (current) setCandidates(value)
      })
      .catch((err) => {
        if (current) {
          setProblem(errorText(err))
          if (blocked(err)) stale()
        }
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [p.ledger, view.source.id, view.revision, key, group, mode, validGroup, linked?.movement.entry, disabled])
  const active = candidates?.items.find((c) => c.entry.id === pick && !c.ownedBy && !c.unavailable)
  const groupAmount =
    issuerRefs.length > 1 || (group && validGroup)
      ? sum(refs.map((x) => sourceRow(view.source, x.row).amount))
      : row.amount
  const reset = (next: 'link' | 'post' | 'dismiss') => {
    setMode(next)
    setAccept(false)
    setProblem('')
  }
  const manualEntry = (kind: string) => {
    manual(kind)
  }
  return (
    <>
      <h4 className="review-edit-title" tabIndex={-1}>
        Source row {number(row.id)}
      </h4>
      <p className="review-source-meta">
        {day(row.day)}
        {printedTime(row, view.source)
          ? ' at ' + (row.time === '00:00' ? row.time : displayTime(row.time!))
          : ' · time not printed'}
        {row.postedDay && ' · Posted ' + day(row.postedDay)} · Page {row.page}
      </p>
      {unsupported && (
        <div className="notice">
          <strong>
            {unsupported === 'payment-return'
              ? 'Possible reversed card payment'
              : unsupported === 'return-fee-credit'
                ? 'Possible return fee credit'
                : 'Possible cashback or rewards reversal'}
          </strong>
          <p>
            {unsupported === 'payment-return'
              ? 'Check the original card payment and bank account in Activity.'
              : unsupported === 'return-fee-credit'
                ? 'Check the original fee in Activity.'
                : 'Check the original benefit in Activity or in the related EMI plan.'}{' '}
            This line stays unresolved and will not record a purchase, installment or bank movement.
          </p>
          <button type="button" className="button small secondary" disabled={disabled} onClick={() => manual('')}>
            Open Activity
          </button>
        </div>
      )}
      {linked ? (
        <div className="review-linked">
          {state.changed === 'unsupported-type' ? (
            <p className="notice">
              The old posting stays in Activity until you correct it. This line no longer counts as matched.
            </p>
          ) : state.changed ? (
            <p className="notice">
              The original movement was{' '}
              {state.changed === 'replaced'
                ? 'replaced or restored'
                : state.changed === 'cancelled'
                  ? 'taken back'
                  : state.changed === 'cycle'
                    ? 'moved to another cycle'
                    : 'changed'}
              . Its old link remains in history but no longer counts as matched.
            </p>
          ) : (
            <p>
              <Check size={16} /> {linked.mode === 'post' ? 'Posted and linked' : 'Linked without reposting'} ·{' '}
              {day(linked.movement.day)} · {entryNames[linked.movement.kind]}
            </p>
          )}
          {linked.rows.length > 1 && (
            <p className="caption">
              This is one posting using {linked.rows.length} source rows. Clearing it reopens the whole group.
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} disabled={disabled} />{' '}
            Remove only this review decision. Do not take back or change the journal entry.
          </label>
          <button
            className="button small secondary"
            disabled={disabled || !accept}
            onClick={() => void save({ type: 'clear', row: row.id }, 'Link cleared. The ledger was not changed.')}
          >
            Clear decision
          </button>
        </div>
      ) : (
        <>
          {state.decision && !isReviewLink(state.decision) && (
            <div className="review-linked">
              <p className="notice">
                {rowNames[state.status]}: {state.decision.reason}
              </p>
              <p className="caption">
                Clear this saved decision to reopen the row. Its earlier decision stays in the review history; no
                journal entry will change.
              </p>
              <button
                type="button"
                className="button small secondary"
                disabled={disabled}
                onClick={() => void save({ type: 'clear', row: row.id }, 'Review decision cleared. No money moved.')}
              >
                Clear decision
              </button>
            </div>
          )}
          {!unsupported && issuerInstallment && (
            <IssuerInstallment p={p} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && issuerTax && <IssuerTax p={p} view={view} row={row} disabled={disabled} act={act} />}
          {!unsupported && row.direction === 'credit' && (
            <IssuerConversion p={p} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && match.status === 'possible' && match.possibleReason === 'amount' && match.entry && (
            <PossibleCorrection
              p={p}
              view={view}
              disabled={disabled}
              before={match.entry}
              row={row}
              correct={() =>
                act(
                  { type: 'correct', row: row.id, entry: match.entry!.id },
                  'Entry amount corrected and verified. Undo restores the previous amount.',
                )
              }
            />
          )}
          {!unsupported && (
            <div aria-label="Row decision" className="review-data-nav">
              <button
                className={'button small ' + (mode === 'link' ? 'primary' : 'secondary')}
                aria-pressed={mode === 'link'}
                onClick={() => reset('link')}
              >
                Link existing
              </button>
              {!issuerInstallment && !issuerTax && (
                <button
                  className={'button small ' + (mode === 'post' ? 'primary' : 'secondary')}
                  aria-pressed={mode === 'post'}
                  onClick={() => reset('post')}
                >
                  Record new
                </button>
              )}
              <button
                className={'button small ' + (mode === 'dismiss' ? 'primary' : 'secondary')}
                aria-pressed={mode === 'dismiss'}
                onClick={() => reset('dismiss')}
              >
                Set aside
              </button>
            </div>
          )}
          {mode !== 'dismiss' && groupable && (
            <div className="review-group">
              <label className="check">
                <input
                  type="checkbox"
                  checked={group}
                  onChange={(e) => {
                    setGroup(e.target.checked)
                    setParts({})
                    setPick('')
                    setAccept(false)
                  }}
                  disabled={disabled}
                />{' '}
                Group lines for one billed EMI
              </label>
              {group && (
                <div className="review-emi-rows" aria-label="Choose actual EMI components">
                  <p className="caption">
                    Identify each line’s component from the issuer’s actual bill. Do not use estimates or combine
                    different instalments. You must include this row.
                  </p>
                  {eligibleParts.map((candidate) => (
                    <Field
                      key={candidate.id}
                      label={'#' + number(candidate.id) + ' ' + candidate.description + ' · ' + fmt(candidate.amount)}
                    >
                      <select
                        value={parts[candidate.id] ?? ''}
                        disabled={disabled}
                        onChange={(e) => {
                          const next = { ...parts }
                          if (e.target.value) next[candidate.id] = e.target.value as EmiPart
                          else delete next[candidate.id]
                          setParts(next)
                          setPick('')
                          setAccept(false)
                        }}
                      >
                        <option value="">Not included</option>
                        {emiParts.map((k) => (
                          <option value={k} key={k}>
                            {names[k]}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ))}
                  {validGroup && (
                    <strong>
                      {refs.length} source {refs.length === 1 ? 'row' : 'rows'} · {fmt(groupAmount)} billed
                    </strong>
                  )}
                </div>
              )}
            </div>
          )}
          {mode === 'link' && (
            <>
              {problem && (
                <p className="notice error" role="alert">
                  {problem}
                </p>
              )}
              {!validGroup ? (
                <p className="caption">Select named components, including this row, before matching.</p>
              ) : loading && !problem ? (
                <p className="caption" role="status">
                  Comparing active card movements…
                </p>
              ) : candidates?.status === 'none' ? (
                <p className="caption">
                  No active card movement with this exact signed amount and a nearby date was found in the confirmed
                  cycle.
                </p>
              ) : (
                candidates && (
                  <fieldset className="review-candidates">
                    <legend>{candidates.status === 'uncertain' ? 'Uncertain matches' : 'Possible match'}</legend>
                    <p className="caption">
                      {candidates.status === 'uncertain'
                        ? 'Similar rows, dates or entry types may overlap. Compare the details and choose only if you recognise the movement.'
                        : 'The amount and card agree. Confirm the context before linking.'}
                    </p>
                    {candidates.items.map((c) => (
                      <label
                        className={'review-candidate ' + (c.ownedBy || c.unavailable ? 'owned' : '')}
                        key={c.entry.id}
                      >
                        <input
                          type="radio"
                          name="review-candidate"
                          checked={pick === c.entry.id}
                          disabled={disabled || Boolean(c.ownedBy || c.unavailable)}
                          onChange={() => {
                            setPick(c.entry.id)
                            setAccept(false)
                          }}
                        />
                        <div>
                          <strong>{c.entry.label}</strong>
                          <small>
                            {entryNames[c.entry.kind]} · {day(c.entry.day)}
                            {c.entry.time ? ' at ' + c.entry.time : ' · no time recorded'}
                          </small>
                          {c.as === 'payment' && c.entry.kind === 'emi-payment' && c.entry.spend > 0 && (
                            <small>
                              Card credit only. {fmt(c.entry.spend)} in separate finance costs is not part of this
                              match.
                            </small>
                          )}
                          <small>
                            {c.ownedBy
                              ? 'Already used by ' +
                                (c.ownedBy.source === view.source.id
                                  ? 'source row ' + number(c.ownedBy.row)
                                  : 'a different source')
                              : c.unavailable === 'outside-cycle'
                                ? 'Recorded outside this cycle. Check its billing date in Activity.'
                                : c.unavailable === 'emi-components'
                                  ? 'The component amounts do not agree with this posting.'
                                  : c.timeConflict
                                    ? 'Time differs from source'
                                    : c.exactDate
                                      ? 'Date agrees'
                                      : c.days + ' days from nearest source date'}
                            {c.textContext && !c.ownedBy && !c.unavailable ? ' · related wording' : ''}
                          </small>
                        </div>
                        <strong className="review-candidate-amount">{fmt(groupAmount)}</strong>
                      </label>
                    ))}
                    {candidates.total > candidates.items.length && (
                      <p className="caption">
                        Showing {candidates.items.length} of {candidates.total} possible movements. Use Activity to
                        inspect other entries. This list does not prove uniqueness.
                      </p>
                    )}
                  </fieldset>
                )
              )}
              {active && match.settlement?.entry === active.entry.id && (
                <p className="notice">
                  This links one existing payment and applies {fmt(match.settlement.amount)} to{' '}
                  {match.settlement.billName}. No second payment is recorded, and the older bill’s printed total stays
                  the same.
                </p>
              )}
              {active && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={accept}
                    onChange={(e) => setAccept(e.target.checked)}
                    disabled={disabled}
                  />{' '}
                  I checked that this ledger movement is the one printed on the statement.
                </label>
              )}
              <div className="form-actions">
                <button
                  className="button primary"
                  disabled={disabled || !active || !accept}
                  onClick={() =>
                    active &&
                    void save(
                      { type: 'link', rows: refs, entry: active.entry.id, as: active.as },
                      'Statement row linked. No money moved.',
                    )
                  }
                >
                  <Link2 size={16} /> Link selected movement
                </button>
              </div>
            </>
          )}
          {mode === 'post' && !issuerInstallment && !issuerTax && (
            <>
              {!validGroup ? (
                <p className="caption">Select named components, including this row, before posting.</p>
              ) : (
                <PostForm
                  key={key}
                  p={p}
                  view={view}
                  row={row}
                  refs={refs}
                  types={group ? ['emi'] : allowed}
                  grouped={group}
                  disabled={disabled}
                  save={save}
                  manual={manualEntry}
                  distinct={match.status === 'possible'}
                />
              )}
            </>
          )}
          {mode === 'dismiss' && (
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault()
                if (!disabled && reason.trim())
                  void save(
                    { type: 'dismiss', row: row.id, mode: later, reason },
                    'Review decision saved. No money moved.',
                  )
              }}
              className="review-later"
            >
              <Field label="Review decision">
                <select
                  value={later}
                  disabled={disabled}
                  onChange={(e) => setLater(e.target.value as 'defer' | 'skip')}
                >
                  <option value="defer">Defer until I have more details</option>
                  <option value="skip">Skip this line with a reason</option>
                </select>
              </Field>
              <Field label="Reason">
                <input
                  maxLength={260}
                  required
                  value={reason}
                  disabled={disabled}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="For example, issuer type is unclear"
                />
              </Field>
              <p className="caption">
                Skipped and deferred rows remain unresolved. Neither action posts or makes a bill reconciled.
              </p>
              <div className="form-actions">
                <button className="button primary" disabled={disabled || !reason.trim()}>
                  {later === 'defer' ? 'Defer row' : 'Skip row'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </>
  )
}
function PossibleCorrection({
  p,
  view,
  disabled,
  before,
  row,
  correct,
}: {
  p: ScreenProps
  view: ReviewView
  disabled: boolean
  before: Entry
  row: StatementImportRow
  correct: () => Promise<boolean>
}) {
  const [checked, setChecked] = useState(false),
    [allowed, setAllowed] = useState<boolean>()
  useEffect(() => {
    let live = true
    simpleAmountCorrection(p.ledger, view.source, before.id)
      .then((entry) => {
        if (live) setAllowed(Boolean(entry))
      })
      .catch(() => {
        if (live) setAllowed(false)
      })
    return () => {
      live = false
    }
  }, [p.ledger, view.source, before.id, view.revision])
  const amount = Math.abs(sum(before.legs.filter((x) => x.account === view.source.card).map((x) => x.delta)))
  return (
    <div className="notice">
      <strong>Is this the same purchase?</strong>
      <p>
        “{before.label}” was {fmt(amount)} in your book. The issuer printed {fmt(row.amount)}. Review the original
        before changing your entry.
      </p>
      {allowed === undefined ? (
        <p className="caption" role="status">
          Checking whether this purchase can be corrected safely…
        </p>
      ) : allowed ? (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I checked that this is the same purchase.
          </label>
          <button
            type="button"
            className="button small primary"
            disabled={disabled || !checked}
            onClick={() => void correct()}
          >
            Change entry to {fmt(row.amount)}
          </button>
        </>
      ) : (
        <p className="caption">
          This purchase cannot be corrected here. Review the original entry and any linked refunds, cashback, shared
          funding or EMI in Activity.
        </p>
      )}
    </div>
  )
}
type PurchaseChoice = { e: Entry; claim: Claim }
function PostForm({
  p,
  view,
  row,
  refs,
  types,
  grouped,
  disabled,
  save,
  manual,
  distinct,
}: {
  p: ScreenProps
  view: ReviewView
  row: StatementImportRow
  refs: ReviewRowRef[]
  types: ReviewPosting['kind'][]
  grouped: boolean
  disabled: boolean
  save: Save
  manual: (kind: string) => void
  distinct: boolean
}) {
  const scope = 'post:' + JSON.stringify(refs)
  const [kind, setKind] = useStatementDraft<ReviewPosting['kind'] | ''>(row.id, scope + ':kind', '')
  const [accept, setAccept] = useState(false),
    [error, setError] = useState('')
  const [fields, setFields] = useStatementDraft<Record<string, string>>(row.id, scope + ':fields', {})
  const field = (name: string, fallback = '') => fields[name] ?? fallback
  const updateField = (name: string, value: string) => setFields((current) => ({ ...current, [name]: value }))
  const refundField = (name: string) => 'refund:' + purchase + ':' + name
  const [purchase, setPurchase] = useStatementDraft(row.id, scope + ':purchase', '')
  const [plan, setPlan] = useStatementDraft(row.id, scope + ':plan', '')
  const [paidSources, setPaidSources] = useStatementDraft(row.id, scope + ':sources', 1)
  const [paidFrom, setPaidFrom] = useStatementDraft<string | undefined>(row.id, scope + ':paid-from', undefined)
  const sourceRows = refs.map((x) => sourceRow(view.source, x.row))
  const shownDates = sourceRows.every((r) => r.day === row.day) ? [row.day] : []
  const [pickedDate, setDate] = useStatementDraft(row.id, scope + ':date', shownDates.length === 1 ? shownDates[0] : '')
  const defaultTime =
    view.source.reviewed.defaultTime ??
    view.validation?.preferences.missingTime ??
    defaultStatementPreferences.missingTime
  const sourceTime = printedTime(row, view.source)
  const [pickedTime, setTime] = useStatementDraft(
    row.id,
    scope + ':time',
    shownDates.length === 1 && shownDates[0] === row.day ? (sourceTime ?? defaultTime) : defaultTime,
  )
  const [timeFilled, setTimeFilled] = useStatementDraft(
    row.id,
    scope + ':time-filled',
    !(shownDates.length === 1 && shownDates[0] === row.day && sourceTime),
  )
  const availableDate = shownDates.includes(pickedDate) ? pickedDate : shownDates.length === 1 ? shownDates[0] : ''
  const amount = sum(sourceRows.map((r) => r.amount))
  const options = p.data.accounts.filter((a) => !a.archived && [...liquidKinds, 'person'].includes(a.kind))
  const plans = p.data.plans.filter(
    (x) =>
      x.debt === view.source.card &&
      x.cardTerms &&
      x.emiAccount &&
      !x.closed &&
      !x.cancelled &&
      x.installments.some((i) => !i.actual),
  )
  const installments = plans.find((x) => x.id === plan)?.installments.filter((x) => !x.actual) ?? []
  const needsPurchase = kind === 'refund' || kind === 'cashback' || kind === 'payment'
  const liquid = options.filter((account) => account.kind !== 'person')
  const effective = availableDate || row.day
  const paymentScope =
    kind === 'payment'
      ? JSON.stringify([view.source.card, effective, liquid.map((account) => [account.id, account.name])])
      : undefined
  const historyScope = needsPurchase ? JSON.stringify([view.source.card, effective]) : undefined
  const historyRead = useRead(historyScope, p.rev, async () => {
    const entries = await p.ledger.movements(view.source.card, addMonths(effective, -6), effective)
    const previous = entries
      .filter((entry) => entry.kind === 'card-payment' && !entry.hidden && !entry.voided && entry.split?.length === 1)
      .sort((first, second) => (second.day + (second.time ?? '')).localeCompare(first.day + (first.time ?? '')))[0]
    return { entries, previousPayer: previous?.split?.[0]?.account }
  })
  const laterAccountsRead = useRead(paymentScope, p.rev, async () => {
    const accounts = await Promise.all(
      liquid.map(async (account) =>
        (await p.ledger.movements(account.id, effective, today()))
          .filter((entry) => entry.kind === 'opening')
          .map((entry) => ({ name: account.name, day: entry.day })),
      ),
    )
    return accounts.flat()
  })
  const history = historyRead.updating ? undefined : historyRead.value
  // The source suggestion and original-purchase choices share the same card history read.
  const preferredAccount = history?.previousPayer
  const suggestedFrom =
    preferredAccount && liquid.some((account) => account.id === preferredAccount) ? preferredAccount : ''
  const addedLater = laterAccountsRead.updating ? [] : (laterAccountsRead.value ?? [])
  const purchaseRead = useRead<PurchaseChoice[]>(history ? historyScope : undefined, p.rev, async () => {
    const when = (entry: Entry) => entry.day + (entry.time ?? '')
    const shop = normalizeMerchant(row.description)
    const related = (entry: Entry) => Number(normalizeMerchant(entry.merchant ?? entry.label) === shop)
    const active = (history?.entries ?? [])
      .filter((entry) => entry.kind === 'purchase' && !entry.hidden && !entry.voided)
      .sort((first, second) => related(second) - related(first) || when(second).localeCompare(when(first)))
      .slice(0, 200)
    return (
      await Promise.all(
        active.map(async (entry) => {
          const claim = await p.ledger.document<Claim>(entry.id)
          return claim?.type === 'claim' && !claim.reversed ? { e: entry, claim } : undefined
        }),
      )
    ).flatMap((choice) => (choice ? [choice] : []))
  })
  const purchases = history && !purchaseRead.updating ? (purchaseRead.value ?? []) : []
  const pickedPurchase = purchases.find((choice) => choice.e.id === purchase)
  const paymentUnverified =
    kind === 'payment' && (!history || laterAccountsRead.value === undefined || laterAccountsRead.updating)
  const originalUnverified = (kind === 'refund' || Boolean(needsPurchase && purchase)) && !pickedPurchase
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (
      disabled ||
      paymentUnverified ||
      originalUnverified ||
      !kind ||
      !accept ||
      !availableDate ||
      !pickedTime ||
      !types.includes(kind)
    )
      return
    const f = new FormData(e.currentTarget),
      get = (k: string) => String(f.get(k) ?? ''),
      money = (k: string) => parseMoney(get(k) || '0')
    const meta = {
      day: availableDate,
      time: get('time'),
      label: get('label'),
      ...(timeFilled ? { timeFilled: true as const } : {}),
    }
    try {
      let posting: ReviewPosting
      if (kind === 'purchase')
        posting = { ...meta, kind, category: get('category'), ...(get('project') ? { project: get('project') } : {}) }
      else if (kind === 'fees') posting = { ...meta, kind }
      else if (kind === 'payment') {
        const funding = Array.from({ length: paidSources }, (_, i) => ({
          account: get('fund-account-' + i),
          amount: money('fund-amount-' + i),
        }))
        const link = get('purchase')
        posting = { ...meta, kind, funding, ...(link ? { purchase: link } : {}) }
      } else if (kind === 'refund') {
        const shared = pickedPurchase?.claim.shares ?? []
        posting = {
          ...meta,
          kind,
          purchase: get('purchase'),
          ...(shared.length
            ? {
                allocation: {
                  own: money('own'),
                  shares: shared.map((s) => ({ person: s.person, amount: money(s.person) })),
                },
              }
            : {}),
        }
      } else if (kind === 'cashback')
        posting = { ...meta, kind, ...(get('purchase') ? { purchase: get('purchase') } : {}) }
      else if (kind === 'reward-credit') posting = { ...meta, kind, points: Number(get('points')) }
      else if (kind === 'emi-tax') return
      else
        posting = {
          ...meta,
          kind,
          plan,
          installment: get('installment'),
          ...(!grouped
            ? { components: Object.fromEntries(emiParts.map((k) => [k, money(k)])) as unknown as CardComponents }
            : {}),
          ...(get('remaining') ? { remaining: money('remaining') } : {}),
        }
      setError('')
      void save(
        { type: 'post', rows: refs, posting, ...(distinct ? { distinct: true } : {}) },
        'Movement posted once and linked to the source.',
      )
    } catch (err) {
      setError(errorText(err))
    }
  }
  if (!types.length || !shownDates.length)
    return (
      <div className="notice">
        <strong>Record this separately if confirmed.</strong>
        <p>
          {!types.length
            ? 'This row’s issuer type is not clear enough to create a new movement here. A credit is not automatically a payment.'
            : 'These lines do not share the same printed transaction date.'}{' '}
          Check the original, use the appropriate ledger flow, then link the actual posting.
        </p>
        <button type="button" className="button small secondary" disabled={disabled} onClick={() => manual('')}>
          Open Activity
        </button>
      </div>
    )
  const accounts = new Map<string, Account>(p.data.accounts.map((a) => [a.id, a]))
  return (
    <form
      autoComplete="off"
      className="review-post-form"
      onSubmit={submit}
      onChange={(event) => {
        const target = event.target
        if (!(target instanceof HTMLInputElement && target.name === 'confirm-post')) setAccept(false)
        if (
          (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) &&
          target.hasAttribute('data-statement-draft')
        ) {
          updateField(target.dataset.statementDraft || target.name, target.value)
        }
      }}
    >
      <div className="review-post-summary">
        <span>New {charge(row) ? 'charge' : 'credit'} on this card</span>
        <strong>{fmt(amount)}</strong>
      </div>
      <Field label="Posting type">
        <select
          required
          value={kind}
          disabled={disabled}
          onChange={(e) => {
            setKind(e.target.value as ReviewPosting['kind'] | '')
            setPurchase('')
            setError('')
          }}
        >
          <option value="">Choose the confirmed type</option>
          {types.map((k) => (
            <option key={k} value={k}>
              {entryType[k]}
            </option>
          ))}
        </select>
      </Field>
      {kind && (
        <>
          <Field label="Ledger description">
            <input
              name="label"
              data-statement-draft=""
              maxLength={100}
              required
              defaultValue={field('label', row.description.slice(0, 100))}
              disabled={disabled}
            />
          </Field>
          <div className="review-date-grid two">
            <Field label="Effective date">
              <select
                value={availableDate}
                required
                disabled={disabled}
                onChange={(e) => {
                  setDate(e.target.value)
                  const time = e.target.value === row.day ? sourceTime : undefined
                  setTime(time ?? defaultTime)
                  setTimeFilled(time === undefined)
                }}
              >
                <option value="">Choose the printed date</option>
                {shownDates.map((d) => (
                  <option value={d} key={d}>
                    {day(d)}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Local transaction time"
              hint={
                timeFilled && pickedTime
                  ? displayTime(pickedTime) + ', filled in'
                  : availableDate === row.day && sourceTime === pickedTime
                    ? 'Read from the source. Verify before saving.'
                    : 'Enter the time from your records.'
              }
            >
              <input
                name="time"
                type="time"
                required
                disabled={disabled}
                value={pickedTime}
                onChange={(e) => {
                  setTime(e.target.value)
                  setTimeFilled(false)
                }}
              />
            </Field>
          </div>
          {kind === 'purchase' && (
            <>
              <Field label="Category">
                <select
                  name="category"
                  data-statement-draft=""
                  required
                  disabled={disabled}
                  defaultValue={field('category')}
                >
                  <option value="">Choose a category</option>
                  {p.data.catalog.categories
                    .filter((x) => !x.archived && x.id !== 'fees')
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </Field>
              {!!p.data.projects.length && (
                <Field label="Trip or project">
                  <select name="project" data-statement-draft="" disabled={disabled} defaultValue={field('project')}>
                    <option value="">None</option>
                    {p.data.projects.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <p className="caption">
                This records only the printed card charge. Use manual entry first for split funding, friends’ shares or
                renewals, then link their card leg.
              </p>
            </>
          )}
          {kind === 'fees' && (
            <p className="caption">
              Records a standalone expense in Interest &amp; fees. Do not use this for a component already included in a
              billed EMI.
            </p>
          )}
          {kind === 'payment' && (
            <div className="review-pay-sources">
              <p className="caption">
                Choose the actual sending accounts. A card payment is not another expense. This printed payment is
                inside this cycle, not a payment after its close.
              </p>
              <div role="group" aria-label="Previous payment source">
                <ReadNotice read={historyRead} loading="Checking the last payment source…" />
              </div>
              <div role="group" aria-label="Accounts opened after payment">
                <ReadNotice read={laterAccountsRead} loading="Checking account opening dates…" />
              </div>
              {Array.from({ length: paidSources }, (_, i) => (
                <div key={i} className="review-date-grid two">
                  <Field
                    label={'Paid from ' + (i + 1)}
                    hint={
                      i === 0 && suggestedFrom && (paidFrom ?? suggestedFrom) === suggestedFrom
                        ? 'Used for the previous card payment. Check this payment’s actual source.'
                        : undefined
                    }
                  >
                    <select
                      name={'fund-account-' + i}
                      required
                      {...(i === 0
                        ? {
                            value: paidFrom ?? suggestedFrom,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPaidFrom(e.target.value),
                          }
                        : { 'data-statement-draft': '', defaultValue: field('fund-account-' + i) })}
                      disabled={disabled}
                    >
                      <option value="">Choose the source account</option>
                      {options.map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={'Source amount ' + (i + 1) + ' (₹)'}>
                    <input
                      name={'fund-amount-' + i}
                      data-statement-draft=""
                      defaultValue={field('fund-amount-' + i, i === 0 ? (amount / 100).toFixed(2) : '')}
                      inputMode="decimal"
                      required
                      disabled={disabled}
                    />
                  </Field>
                </div>
              ))}
              {!!addedLater.length && (
                <p className="caption">
                  Added after this payment: {addedLater.map((x) => x.name + ' (' + day(x.day) + ')').join(', ')}. The
                  opening balance there may already include it. If so, reconcile that account after posting.
                </p>
              )}
              <div className="review-data-nav">
                {paidSources < Math.min(options.length, 30) && (
                  <button
                    type="button"
                    className="button small secondary"
                    disabled={disabled}
                    onClick={() => {
                      setPaidSources((n) => n + 1)
                      setAccept(false)
                    }}
                  >
                    Add another source
                  </button>
                )}
                {paidSources > 1 && (
                  <button
                    className="button small secondary"
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setPaidSources((n) => n - 1)
                      setAccept(false)
                    }}
                  >
                    Remove last source
                  </button>
                )}
              </div>
            </div>
          )}
          {needsPurchase && (
            <>
              {kind !== 'payment' && <ReadNotice read={historyRead} loading="Reading recent card movements…" />}
              <ReadNotice read={purchaseRead} loading="Reading original purchases…" />
              <Field
                label={kind === 'refund' ? 'Original purchase' : 'Link original purchase (optional)'}
                hint={
                  kind === 'payment'
                    ? 'Required if a friend paid the card directly.'
                    : 'Showing recent purchases on this card. Use manual entry for older purchases.'
                }
              >
                <select
                  name="purchase"
                  value={purchase}
                  onChange={(e) => setPurchase(e.target.value)}
                  required={kind === 'refund'}
                  disabled={disabled}
                >
                  <option value="">{kind === 'refund' ? 'Choose the original purchase' : 'None'}</option>
                  {purchases.map(({ e }) => (
                    <option value={e.id} key={e.id}>
                      {day(e.day)} · {e.label} · {fmt(e.amount)}
                    </option>
                  ))}
                </select>
              </Field>
              {kind === 'refund' && !!pickedPurchase?.claim.shares.length && (
                <div className="review-date-grid two" key={purchase}>
                  <Field label="Your refund share (₹)">
                    <input
                      name="own"
                      data-statement-draft={refundField('own')}
                      defaultValue={field(refundField('own'))}
                      required
                      inputMode="decimal"
                      disabled={disabled}
                    />
                  </Field>
                  {pickedPurchase.claim.shares.map((s) => (
                    <Field key={s.person} label={'Refund for ' + (accounts.get(s.person)?.name ?? 'friend') + ' (₹)'}>
                      <input
                        name={s.person}
                        data-statement-draft={refundField(s.person)}
                        defaultValue={field(refundField(s.person))}
                        required
                        inputMode="decimal"
                        disabled={disabled}
                      />
                    </Field>
                  ))}
                </div>
              )}
            </>
          )}
          {kind === 'reward-credit' && (
            <>
              <Field label="Actual points redeemed">
                <input
                  type="number"
                  name="points"
                  data-statement-draft=""
                  defaultValue={field('points')}
                  min="1"
                  max="10000000"
                  step="1"
                  inputMode="numeric"
                  required
                  disabled={disabled}
                />
              </Field>
              <p className="caption">
                The issuer credit must match the configured redemption rate, threshold and available points. A PDF line
                does not earn or expire points.
              </p>
            </>
          )}
          {kind === 'emi' && (
            <>
              <Field label="Converted card EMI">
                <select value={plan} onChange={(e) => setPlan(e.target.value)} required disabled={disabled}>
                  <option value="">Choose the converted plan</option>
                  {plans.map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Installment to post">
                <select
                  key={plan}
                  name="installment"
                  data-statement-draft={'installment:' + plan}
                  defaultValue={field('installment:' + plan)}
                  required
                  disabled={disabled}
                >
                  <option value="">Choose an unposted installment</option>
                  {installments.map((x) => (
                    <option value={x.id} key={x.id}>
                      {day(x.due)}
                    </option>
                  ))}
                </select>
              </Field>
              {!grouped ? (
                <>
                  <p className="caption">
                    Enter the actual split from the issuer. Leave a field blank only if that component was not charged.
                  </p>
                  <div className="review-date-grid two">
                    {emiParts.map((k) => (
                      <Field key={k} label={names[k] + ' (₹)'}>
                        <input
                          name={k}
                          data-statement-draft=""
                          defaultValue={field(k)}
                          inputMode="decimal"
                          disabled={disabled}
                          placeholder="0.00"
                        />
                      </Field>
                    ))}
                  </div>
                </>
              ) : (
                <div className="review-group-totals">
                  {refs.length <= 24
                    ? (() => {
                        try {
                          const { components } = rowBindings(view.source, refs, 'emi')
                          return (
                            components &&
                            emiParts
                              .filter((k) => components[k] !== 0)
                              .map((k) => (
                                <span key={k}>
                                  {names[k]} <b>{fmt(components[k])}</b>
                                </span>
                              ))
                          )
                        } catch {
                          return 'Check the selected components before posting.'
                        }
                      })()
                    : null}
                </div>
              )}
              <Field label="Issuer's remaining principal (₹), if known">
                <input
                  name="remaining"
                  data-statement-draft=""
                  defaultValue={field('remaining')}
                  inputMode="decimal"
                  disabled={disabled}
                />
              </Field>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              name="confirm-post"
              checked={accept}
              onChange={(e) => setAccept(e.target.checked)}
              disabled={disabled || paymentUnverified || originalUnverified}
            />{' '}
            {distinct
              ? 'I checked the suggested match. This is a different transaction.'
              : 'I checked the type, date, time and amount. This is not already in the ledger.'}{' '}
            Post and link this movement.
          </label>
        </>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button secondary"
          disabled={disabled}
          onClick={() => manual(kind === 'payment' ? 'card-payment' : kind === 'fees' ? 'purchase' : kind || '')}
        >
          {kind === 'emi' ? 'Open EMI plans' : kind ? 'Use manual entry instead' : 'Open Activity'}
        </button>
        <button
          className="button primary"
          disabled={
            disabled || paymentUnverified || originalUnverified || !kind || !accept || !availableDate || !pickedTime
          }
        >
          Post {fmt(amount)}
        </button>
      </div>
    </form>
  )
}
function BillBox({ view, disabled, save }: { view: ReviewView; disabled: boolean; save: Save }) {
  const [checked, setChecked] = useState(false),
    [rounding, setRounding] = useState(false),
    [unlink, setUnlink] = useState(false)
  const r = view.report,
    bill = r.bill,
    option = view.billOption
  const can = option && option.state !== 'blocked' && !view.review?.bill
  const reasons = [
    ...new Set(
      r.flags.filter((x) => x !== 'bill-unlinked' && !(can && x === 'unresolved-rows' && option.state === 'attach')),
    ),
  ]
  const attach = option?.state === 'attach'
  const adjust = option?.rounding
  const action = () => {
    if (disabled || !checked || !can) return
    const round = rounding && adjust !== undefined ? { rounding: adjust } : {}
    void save(
      attach ? { type: 'attach-bill', bill: option.id!, ...round } : { type: 'record-bill', ...round },
      attach
        ? 'Existing bill attached. No journal changes.'
        : adjust !== undefined
          ? 'Bill recorded with its separately confirmed issuer rounding.'
          : 'Bill recorded. No statement movements were reposted.',
    )
  }
  return (
    <section className="review-section review-bill" aria-labelledby="review-bill-title">
      <header className="review-section-head">
        <span className="review-step">03</span>
        <div>
          <h3 id="review-bill-title">Check the bill</h3>
          <p>Printed amounts are not the balance left to pay.</p>
        </div>
      </header>
      <dl className="review-bill-grid">
        <div>
          <dt>Previous balance (printed)</dt>
          <dd>{format(r.source.printed.previousBalance)}</dd>
        </div>
        <div>
          <dt>Minimum due (printed)</dt>
          <dd>{format(r.source.printed.minimumDue)}</dd>
        </div>
        <div>
          <dt>Payments counted on this bill</dt>
          <dd>{format(bill?.paid)}</dd>
        </div>
        <div>
          <dt>Issuer credits applied</dt>
          <dd>{format(bill?.creditsApplied)}</dd>
        </div>
        {r.ledger?.previousDifference !== undefined && (
          <div>
            <dt>Previous balance difference</dt>
            <dd>{signed(r.ledger.previousDifference)}</dd>
          </div>
        )}
        {r.ledger?.closingDifference !== undefined && (
          <div>
            <dt>Closing difference</dt>
            <dd>{signed(r.ledger.closingDifference)}</dd>
          </div>
        )}
        {bill?.roundingApplied !== undefined && (
          <div>
            <dt>Issuer adjustment posted</dt>
            <dd>{signed(bill.roundingApplied)}</dd>
          </div>
        )}
      </dl>
      {!!reasons.length && (
        <div className="review-alert">
          <CircleAlert size={17} />
          <ul>
            {reasons.map((x) => (
              <li key={x}>
                {flags[x]}
                {x === 'unmatched-ledger' && ' (' + r.ledger?.unmatched.length + ' movements)'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!r.ledger?.unmatched.length && (
        <details className="review-extra">
          <summary>See unmatched ledger movements</summary>
          <ul>
            {r.ledger.unmatched.slice(0, 30).map((e) => (
              <li key={e.entry}>
                {day(e.day)} · {entryNames[e.kind]} · {signed(e.delta)}
              </li>
            ))}
          </ul>
          {r.ledger.unmatched.length > 30 && (
            <p className="caption">First 30 shown. Review the full cycle in Credit cards.</p>
          )}
        </details>
      )}
      {view.review?.bill ? (
        <div className="review-bill-action">
          <p className="caption">
            {bill?.status === 'attached'
              ? 'This review is attached to the saved bill. The paid amount and amount left reflect the live ledger.'
              : 'Remove this stale association before attaching a different bill.'}
          </p>
          <label className="check">
            <input type="checkbox" checked={unlink} disabled={disabled} onChange={(e) => setUnlink(e.target.checked)} />{' '}
            Remove only the association. Keep the bill, postings and rounding in the ledger.
          </label>
          <button
            className="button small secondary"
            disabled={!unlink || disabled}
            onClick={() =>
              void save({ type: 'detach-bill' }, 'Bill association removed. The saved bill was not changed.')
            }
          >
            Detach bill
          </button>
        </div>
      ) : can ? (
        <div className="review-bill-action">
          <p className="caption">
            {attach
              ? 'A bill already exists for this card, cycle and printed amount. Attaching it will not change it.'
              : 'Save the printed bill once. Existing rows stay as they are; any subsequent payments remain separate.'}
          </p>
          {adjust !== undefined && (
            <label className="check">
              <input
                type="checkbox"
                checked={rounding}
                disabled={disabled}
                onChange={(e) => {
                  setRounding(e.target.checked)
                  setChecked(false)
                }}
              />{' '}
              I verified that {signed(adjust)} is issuer rounding{' '}
              {attach ? 'already posted on this bill.' : 'and want one separate adjustment on the closing date.'}
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {attach
              ? 'Attach this existing bill without changing its amounts or payments.'
              : 'I checked the original figures and want to record this bill.'}
          </label>
          <button
            className="button primary"
            disabled={disabled || !checked || (!attach && adjust !== undefined && !rounding)}
            onClick={action}
          >
            {attach ? 'Attach existing bill' : 'Record statement bill'}
          </button>
        </div>
      ) : (
        <p className="caption">
          Nothing will be recorded while there are unexplained differences. Check the rows and the original PDF, or use
          the existing manual bill flow to record a snapshot without claiming reconciliation.
        </p>
      )}
    </section>
  )
}
