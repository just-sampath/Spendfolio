import type { ScreenProps } from '../../shared/types'
import { isTime, fmt, must, parseMoney, rupees } from '../../../domain/math'
import { useMemo, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { billTotal, expectedRow } from '../../../domain/card-emi'
import {
  confirmedIssuerPlan,
  emptyComponents,
  installmentChoices,
  installmentEvidence,
  installmentParts,
  issuerLoanOpening,
  statementInstallmentLabel,
} from '../../../domain/statement-emi'
import type { InstallmentAction } from '../../../domain/statement-session'
import { statementTime } from '../../../domain/statement-validation'
import { Field } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { useStatementDraft } from './statement-drafts'
import type { CashText, DraftTerms } from './commands/issuer-terms'
import { textOf, partValue, termsOf } from './commands/issuer-terms'
import {
  date,
  rowTime,
  choiceId,
  amountFor,
  partsFor,
  used,
  TermsFields,
  SplitFields,
  Components,
  DateTime,
} from './statement-issuer'
import type { Props } from './statement-issuer'

export function IssuerInstallment(props: Props & { plans: ScreenProps['data']['plans'] }) {
  const { plans, view, row, disabled, act } = props
  const evidence = installmentEvidence(view.source, row)
  const refs = useMemo(() => installmentParts(view.source, row), [view.source, row])
  const parts = partsFor(view.source, refs),
    amount = amountFor(view.source, refs),
    combined = evidence?.part === 'combined'
  const choices = installmentChoices(view.source, row, plans, refs)
  const pending = choices.filter((x) => !x.installment.actual && x.plan.emiAccount),
    already = choices.filter((x) => x.installment.actual)
  const sameKnown = plans.some(
    (x) =>
      x.debt === view.source.card &&
      !x.cancelled &&
      x.issuerLoan &&
      (x.issuerLoan === evidence?.reference || x.issuerLoan === evidence?.identity),
  )
  const canBringIn = !pending.length && !sameKnown
  const usual = pending.length ? 'choose' : 'new'
  const [picked, setMode] = useStatementDraft<'choose' | 'running' | 'new'>(row.id, 'installment:mode', usual, false)
  // A choice made earlier may no longer be offered.
  const mode = picked === 'running' && canBringIn ? picked : usual
  const [pick, setPick] = useStatementDraft(
    row.id,
    'installment:pick',
    pending.length === 1 ? choiceId(pending[0].plan, pending[0].installment.id) : '',
  )
  const match = pending.find((x) => choiceId(x.plan, x.installment.id) === pick)
  const name = (evidence?.name ?? (evidence?.reference ? 'EMI ' + evidence.reference : row.description)).slice(0, 100)
  const issuerProof = issuerLoanOpening(view.source, row, refs),
    loan = issuerProof?.loan
  const [draft, setDraft] = useStatementDraft<DraftTerms>(row.id, 'installment:terms', {
    name,
    booked: issuerProof ? rupees(issuerProof.booked) : '',
    first: evidence?.index ? String(evidence.index) : '',
    months: evidence?.count || loan ? String(evidence?.count ?? loan?.months) : '',
    rate: loan ? String(loan.rateBps / 100) : '',
    fee: evidence?.issuer === 'hdfc' ? rupees(parts.fee) : '',
    tax: '18',
  })
  const [split, setSplit] = useStatementDraft<CashText | undefined>(row.id, 'installment:split', undefined)
  const [confirmed, setConfirmed] = useState(false),
    [opening, setOpening] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [time, setTime] = useStatementDraft(row.id, 'installment:time', rowTime(view, row))
  const [filled, setFilled] = useStatementDraft(row.id, 'installment:filled', !statementTime(row, view.source))
  const [remaining, setRemaining] = useStatementDraft(row.id, 'installment:remaining', '')
  const terms = termsOf(draft, evidence)
  const forecast = useMemo(() => {
    if (!terms || mode !== 'running') return
    try {
      return expectedRow(confirmedIssuerPlan(terms, view.source.card, row.day, 'estimate-issuer-plan').installments[0])
    } catch {
      return undefined
    }
  }, [draft, mode, view.source.card, row.day])
  const estimate = mode === 'running' ? forecast : match?.expected
  const values = split ?? textOf(estimate ?? emptyComponents()),
    actual = combined ? partValue(values) : parts
  const validSplit = Boolean(
    actual &&
    actual.principal > 0 &&
    billTotal(actual) === amount &&
    (mode === 'choose' || (terms && actual.principal <= terms.booked)),
  )
  const activeMode = mode === 'running' || (mode === 'choose' && Boolean(match))
  const enable =
    activeMode &&
    validSplit &&
    isTime(time) &&
    confirmed &&
    !disabled &&
    !busy &&
    (!combined || Boolean(estimate)) &&
    (mode !== 'running' || Boolean(terms && opening && forecast))
  const update = (change: Partial<DraftTerms>) => {
    setDraft((d) => ({ ...d, ...change }))
    setConfirmed(false)
    setOpening(false)
  }
  const choose = (m: typeof mode) => {
    setMode(m)
    setConfirmed(false)
    setOpening(false)
    setSplit(undefined)
    setError('')
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!enable || !actual) return
    let left: number | undefined
    try {
      left = remaining.trim() ? parseMoney(remaining) : undefined
      must(left === undefined || left >= 0, "Issuer's remaining principal cannot be negative.")
    } catch (err) {
      setError(errorText(err))
      return
    }
    const group = refs.some((x) => x.component !== undefined)
    const posting: InstallmentAction = {
      rows: refs,
      time,
      ...(filled ? { timeFilled: true as const } : {}),
      ...(!group ? { components: actual } : {}),
      ...(left !== undefined ? { remaining: left } : {}),
    }
    if (!match && (mode !== 'running' || !terms)) return
    setBusy(true)
    try {
      if (mode === 'choose' && match)
        await act(
          {
            type: 'review',
            action: {
              type: 'post',
              rows: refs,
              posting: {
                kind: 'emi',
                day: row.day,
                label: statementInstallmentLabel(match.plan.name, match.index),
                plan: match.plan.id,
                installment: match.installment.id,
                time,
                ...(filled ? { timeFilled: true as const } : {}),
                ...(!group ? { components: actual } : {}),
                ...(left !== undefined ? { remaining: left } : {}),
              },
            },
          },
          'Actual installment recorded and verified.',
        )
      else if (mode === 'running' && terms)
        await act(
          { type: 'adopt', terms, posting, openingChecked: true },
          'Existing EMI debt and actual installment recorded.',
        )
    } finally {
      setBusy(false)
    }
  }
  if (!evidence || !refs.length) return null
  const usable = combined || refs.some((x) => x.component === 'principal')
  return (
    <div className="review-issuer-panel">
      <header>
        <ReceiptText size={18} />
        <div>
          <strong>Issuer installment{evidence.index ? ' ' + evidence.index + ' of ' + evidence.count : ''}</strong>
          <p className="caption">
            {fmt(amount)} on this statement · {date(row.day)}
            {evidence.reference ? ' · Ref ' + evidence.reference : ''}
          </p>
        </div>
      </header>
      {!combined && <Components parts={parts} />}
      {!usable ? (
        <p className="notice">
          This component is not enough to establish an installment. Find the corresponding printed principal before
          recording it.
        </p>
      ) : used(view, refs) ? (
        <p className="notice">
          Part of this installment is already linked. Check the existing decision before recording anything else.
        </p>
      ) : already.length > 0 ? (
        <p className="notice">
          A matching actual installment is already in your book. Use Link existing below so it is not posted twice.
        </p>
      ) : (
        <>
          <div className="review-data-nav" aria-label="EMI choice">
            {pending.length > 0 ? (
              <button
                type="button"
                className={'button small ' + (mode === 'choose' ? 'primary' : 'secondary')}
                aria-pressed={mode === 'choose'}
                disabled={disabled || busy}
                onClick={() => choose('choose')}
              >
                Use existing plan
              </button>
            ) : (
              <button
                type="button"
                className={'button small ' + (mode === 'new' ? 'primary' : 'secondary')}
                aria-pressed={mode === 'new'}
                disabled={disabled || busy}
                onClick={() => choose('new')}
              >
                This is a new EMI
              </button>
            )}
            {canBringIn && (
              <button
                type="button"
                className={'button small ' + (mode === 'running' ? 'primary' : 'secondary')}
                aria-pressed={mode === 'running'}
                disabled={disabled || busy}
                onClick={() => choose('running')}
              >
                Bring in running EMI
              </button>
            )}
          </div>
          {mode === 'new' && (
            <p className="caption">
              {sameKnown
                ? 'A plan with this issuer reference already exists. An earlier installment may already be included in its opening balance. Check that plan before posting.'
                : 'For a new EMI, start with its original purchase and conversion credit. This installment alone does not create a purchase or new debt.'}
            </p>
          )}
          {(mode === 'choose' || mode === 'running') && (
            <form autoComplete="off" className="review-issuer-form" onSubmit={submit} onChange={() => setError('')}>
              {mode === 'choose' && (
                <Field label="Installment on an existing plan">
                  <select
                    value={pick}
                    required
                    disabled={disabled || busy}
                    onChange={(e) => {
                      setPick(e.target.value)
                      setSplit(undefined)
                      setConfirmed(false)
                    }}
                  >
                    <option value="">Choose the plan and installment</option>
                    {pending.map((x) => (
                      <option key={choiceId(x.plan, x.installment.id)} value={choiceId(x.plan, x.installment.id)}>
                        {x.plan.name} · #{x.index} · {date(x.installment.due)} · expected {fmt(billTotal(x.expected))}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {mode === 'running' && (
                <>
                  <p className="caption">
                    Bring in only the principal still owed before this installment. The original purchase and
                    already-paid installments stay outside this book.
                  </p>
                  <TermsFields
                    draft={draft}
                    update={update}
                    disabled={disabled || busy}
                    proof={evidence}
                    issuerLoan={loan}
                  />
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={opening}
                      disabled={disabled || busy}
                      onChange={(e) => setOpening(e.target.checked)}
                    />{' '}
                    I confirmed the opening balance does not already include this debt and the plan isn’t already in my
                    book.
                  </label>
                </>
              )}
              {activeMode && (
                <>
                  {combined ? (
                    <SplitFields
                      estimate={estimate}
                      amount={amount}
                      value={values}
                      edit={(k, v) => {
                        setSplit({ ...values, [k]: v })
                        setConfirmed(false)
                      }}
                      reset={() => {
                        setSplit(undefined)
                        setConfirmed(false)
                      }}
                      disabled={disabled || busy || !estimate}
                    />
                  ) : (
                    estimate && (
                      <p className="caption">
                        Plan estimate {fmt(billTotal(estimate))} · actual issuer components {fmt(amount)}.
                      </p>
                    )
                  )}
                  <DateTime
                    row={row}
                    view={view}
                    time={time}
                    filled={filled}
                    change={(v) => {
                      setTime(v)
                      setFilled(false)
                      setConfirmed(false)
                    }}
                    disabled={disabled || busy}
                  />
                  <Field label="Issuer's remaining principal after this installment (₹), if known">
                    <input
                      inputMode="decimal"
                      value={remaining}
                      disabled={disabled || busy}
                      onChange={(e) => {
                        setRemaining(e.target.value)
                        setConfirmed(false)
                      }}
                    />
                  </Field>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={disabled || busy}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />{' '}
                    I checked the issuer terms and actual amount for this installment.
                  </label>
                  {error && (
                    <p className="notice error" role="alert">
                      {error}
                    </p>
                  )}
                  <button className="button primary" disabled={!enable}>
                    {busy ? 'Saving…' : mode === 'running' ? 'Bring in EMI debt' : 'Record actual installment'}
                  </button>
                </>
              )}
            </form>
          )}
        </>
      )}
    </div>
  )
}
