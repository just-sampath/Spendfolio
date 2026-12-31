import { statementField } from '../field-contract'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import { useState } from 'react'
import { Link2 } from 'lucide-react'
import type { ReviewRowProjection, ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import { hdfcLaterTax, installmentEvidence } from '../../../../domain/statements/statement-emi'
import { fmt } from '../../../../domain/core/math'
import { inlineKinds, isReviewLink } from '../../../../domain/statements/statement-reconciliation'
import { reviewGroup } from '../../../../domain/statements/statement-choices'
import type { EmiPart } from '../../../../domain/statements/statement-reconciliation'
import { unsupportedStatementType } from '../../../../domain/statements/statement-import'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import { entryNames } from '../../../shared/core/labels'
import { IssuerConversion } from '../emi/issuer-conversion'
import { IssuerInstallment } from '../emi/issuer-installment'
import { IssuerTax } from '../emi/issuer-tax'
import { useStatementDraft } from '../review/statement-drafts'
import type { ScreenProps } from '../../../shared/core/types'
import type { ReviewData } from '../review/use-statement-review'
import { rowNames, day, number, blocked, displayTime, printedTime } from '../review/review-labels'
import type { Save, Session, ValidatedRow } from '../review/review-labels'
import { PossibleCorrection } from './possible-correction'
import { PostForm } from '../posting/post-form'
import { Button } from '../../../shared/components/button'
import { RadioInput, Tick } from '../../../shared/components/inputs'
import { LinkedDecision } from './linked-decision'
import { EmiGroup } from '../emi/emi-group'
import { SetAside } from './set-aside'

export function RowEditor({
  ledger,
  rev,
  data,
  view,
  row,
  state,
  match,
  disabled,
  save,
  act,
  stale,
  manual,
}: Pick<ScreenProps, 'ledger' | 'rev'> & {
  data: ReviewData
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
  const [accept, setAccept] = useState(false)
  const [group, setGroup] = useStatementDraft(row.id, 'group', false)
  const [parts, setParts] = useStatementDraft<Record<string, EmiPart>>(row.id, 'parts', {})
  const [later, setLater] = useStatementDraft<'defer' | 'skip'>(row.id, 'later', 'defer')
  const [reason, setReason] = useStatementDraft(row.id, 'reason', '')
  const linked = state.decision && isReviewLink(state.decision) ? state.decision : undefined
  const issuerInstallment = installmentEvidence(view.source, row),
    issuerTax = hdfcLaterTax(view.source, row)
  const {
    groupable,
    eligible: eligibleParts,
    refs,
    valid: validGroup,
    amount: groupAmount,
  } = reviewGroup(view.source, row, view.review!.decisions, group, parts)
  const allowed = inlineKinds(row, view.source)
  const key = JSON.stringify([view.source.id, refs, group])
  const read = useRead(linked || mode !== 'link' || !validGroup ? undefined : key, view.revision, async (signal) => {
    try {
      return await ledger.statementCandidates(
        view.source.id,
        view.revision,
        refs,
        issuerInstallment || group ? 'emi' : issuerTax ? 'emi-tax' : undefined,
      )
    } catch (err) {
      if (!signal.aborted && blocked(err)) stale()
      throw err
    }
  })
  const candidates = read.updating ? undefined : read.value
  const active = candidates?.items.find((c) => c.entry.id === pick && !c.ownedBy && !c.unavailable)
  const reset = (next: 'link' | 'post' | 'dismiss') => {
    setMode(next)
    setAccept(false)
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
          <Button size="compact" disabled={disabled} onClick={() => manual('')}>
            Open Activity
          </Button>
        </div>
      )}
      {linked ? (
        <LinkedDecision
          changed={state.changed}
          link={linked}
          accept={accept}
          setAccept={setAccept}
          disabled={disabled}
          clear={() => save({ type: 'clear', row: row.id }, 'Link cleared. The ledger was not changed.')}
        />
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
              <Button
                size="compact"
                disabled={disabled}
                onClick={() => save({ type: 'clear', row: row.id }, 'Review decision cleared. No money moved.')}
              >
                Clear decision
              </Button>
            </div>
          )}
          {!unsupported && issuerInstallment && (
            <IssuerInstallment plans={data.plans} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && issuerTax && (
            <IssuerTax ledger={ledger} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && row.direction === 'credit' && (
            <IssuerConversion plans={data.plans} ledger={ledger} view={view} row={row} disabled={disabled} act={act} />
          )}
          {!unsupported && match.status === 'possible' && match.possibleReason === 'amount' && match.entry && (
            <PossibleCorrection
              ledger={ledger}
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
              <Button
                tone={mode === 'link' ? 'primary' : 'secondary'}
                size="compact"
                aria-pressed={mode === 'link'}
                onClick={() => reset('link')}
              >
                Link existing
              </Button>
              {!issuerInstallment && !issuerTax && (
                <Button
                  tone={mode === 'post' ? 'primary' : 'secondary'}
                  size="compact"
                  aria-pressed={mode === 'post'}
                  onClick={() => reset('post')}
                >
                  Record new
                </Button>
              )}
              <Button
                tone={mode === 'dismiss' ? 'primary' : 'secondary'}
                size="compact"
                aria-pressed={mode === 'dismiss'}
                onClick={() => reset('dismiss')}
              >
                Set aside
              </Button>
            </div>
          )}
          {mode !== 'dismiss' && groupable && (
            <EmiGroup
              eligibleParts={eligibleParts}
              group={group}
              setGroup={setGroup}
              parts={parts}
              setParts={setParts}
              setPick={setPick}
              setAccept={setAccept}
              refs={refs}
              validGroup={validGroup}
              groupAmount={groupAmount}
              disabled={disabled}
            />
          )}
          {mode === 'link' && (
            <>
              <ReadNotice read={read} loading="Comparing active card movements…" />
              {!validGroup ? (
                <p className="caption">Select named components, including this row, before matching.</p>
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
                        <RadioInput
                          name={statementField.candidate}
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
                <Tick checked={accept} onChange={(e) => setAccept(e.target.checked)} disabled={disabled}>
                  I checked that this ledger movement is the one printed on the statement.
                </Tick>
              )}
              <div className="form-actions">
                <Button
                  tone="primary"
                  disabled={disabled || !active || !accept}
                  onClick={() =>
                    active &&
                    save(
                      { type: 'link', rows: refs, entry: active.entry.id, as: active.as },
                      'Statement row linked. No money moved.',
                    )
                  }
                >
                  <Link2 size={16} /> Link selected movement
                </Button>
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
                  accounts={data.accounts}
                  plans={data.plans}
                  catalog={data.catalog}
                  projects={data.projects}
                  ledger={ledger}
                  rev={rev}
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
            <SetAside
              row={row}
              later={later}
              setLater={setLater}
              reason={reason}
              setReason={setReason}
              disabled={disabled}
              save={save}
            />
          )}
        </>
      )}
    </>
  )
}
