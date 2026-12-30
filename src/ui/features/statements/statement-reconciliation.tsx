import { useId } from 'react'
import { FileText, ListChecks, RefreshCw, Undo2 } from 'lucide-react'
import { dateName, fmt } from '../../../domain/math'
import { cycleKeys } from '../../../domain/statement-reconciliation'
import { issuerNames } from '../../../domain/statement-import'
import { Badge } from '../../shared/components/panels'
import { Modal } from '../../shared/components/dialog'
import { ReadNotice } from '../../shared/components/reading'
import { StatementEvidence } from './statement-evidence'
import { StatementValidate } from './statement-validate'
import { DiscardDraft } from '../../shared/components/discard-dialog'
import { StatementDraftContext } from './statement-drafts'
import { statusNames, format, signed, day } from './review-labels'
import type { StatementReviewProps } from './use-statement-review'
import { useStatementReview } from './use-statement-review'
import { UndoImport } from './undo-import'
import { OpeningBox } from './opening-box'
import { CycleForm } from './cycle-form'
import { RowEditor, MoveNext } from './row-editor'
import { BillBox } from './bill-box'

export function StatementReviewDialog(props: StatementReviewProps) {
  return <StatementReview key={props.item.id} {...props} />
}
function StatementReview({ p, item, cardName, close, initialNotice }: StatementReviewProps) {
  const {
    drafts,
    position,
    setPosition,
    discard,
    setDiscard,
    view,
    pending,
    saving,
    setStale,
    problem,
    showSource,
    sourceOpen,
    editCycle,
    setEditCycle,
    undoOpen,
    setUndoOpen,
    feedback,
    load,
    revisionRead,
    revisionUnverified,
    needsRefresh,
    reviewDisabled,
    session,
    confirm,
    busy,
  } = useStatementReview({ p, item, cardName, close, initialNotice })
  const feedbackId = useId()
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
              ledger={p.ledger}
              view={view}
              disabled={reviewDisabled}
              stale={() => setStale(true)}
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
