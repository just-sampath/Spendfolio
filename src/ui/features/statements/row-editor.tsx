import { useEffect, useState } from 'react'
import { Check, Link2 } from 'lucide-react'
import type { ReviewCandidates, ReviewRowProjection, ReviewView } from '../../../domain/statement-reconciliation-work'
import { hdfcLaterTax, installmentEvidence, installmentParts } from '../../../domain/statement-emi'
import { fmt, sum } from '../../../domain/math'
import {
  emiParts,
  inlineKinds,
  isReviewLink,
  possibleEmiRow,
  sourceRow,
} from '../../../domain/statement-reconciliation'
import { dayDistance } from '../../../domain/statement-rows'
import type { EmiPart, ReviewRowRef } from '../../../domain/statement-reconciliation'
import { unsupportedStatementType } from '../../../domain/statement-import'
import type { StatementImportRow } from '../../../domain/statement-import'
import { Field } from '../../shared/components/panels'
import { entryNames } from '../../shared/labels'
import { errorText } from '../../shared/errors'
import { IssuerConversion } from './issuer-conversion'
import { IssuerInstallment } from './issuer-installment'
import { IssuerTax } from './issuer-tax'
import { displayTime, printedTime } from './statement-validate'
import type { ValidatedRow } from './statement-validate'
import { useStatementDraft } from './statement-drafts'
import type { ScreenProps } from '../../shared/types'
import { rowNames, names, day, number, blocked } from './review-labels'
import type { Save, Session } from './review-labels'
import { PossibleCorrection } from './possible-correction'
import { PostForm } from './post-form'

export function MoveNext({
  label,
  disabled,
  move,
}: {
  label: string
  disabled: boolean
  move: () => Promise<boolean>
}) {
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
export function RowEditor({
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
            <IssuerInstallment plans={p.data.plans} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && issuerTax && (
            <IssuerTax ledger={p.ledger} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && row.direction === 'credit' && (
            <IssuerConversion
              plans={p.data.plans}
              ledger={p.ledger}
              view={view}
              row={row}
              disabled={disabled}
              act={act}
            />
          )}
          {!unsupported && match.status === 'possible' && match.possibleReason === 'amount' && match.entry && (
            <PossibleCorrection
              ledger={p.ledger}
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
                  accounts={p.data.accounts}
                  plans={p.data.plans}
                  catalog={p.data.catalog}
                  projects={p.data.projects}
                  ledger={p.ledger}
                  rev={p.rev}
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
