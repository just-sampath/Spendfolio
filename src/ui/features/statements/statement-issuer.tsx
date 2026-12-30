import { useEffect, useMemo, useState } from 'react'
import { CircleCheck, ReceiptText } from 'lucide-react'
import { billTotal, expectedRow } from '../../../domain/card-emi'
import { addMonths, dateName, fmt, parseMoney, rupees, sum } from '../../../domain/math'
import type { CardComponents, Entry, Plan } from '../../../domain/model'
import {
  confirmedIssuerPlan,
  readConversionCandidates,
  conversionFirstOptions,
  emptyComponents,
  installmentChoices,
  installmentEvidence,
  installmentParts,
  issuerLoanOpening,
  statementInstallmentLabel,
} from '../../../domain/statement-emi'
import type { InstallmentEvidence, IssuerLoan, IssuerPlanInput, TaxChoice } from '../../../domain/statement-emi'
import type { StatementImport, StatementImportRow } from '../../../domain/statement-import'
import { emiParts, isReviewLink, sourceRow } from '../../../domain/statement-reconciliation'
import type { EmiPart, ReviewRowRef } from '../../../domain/statement-reconciliation'
import { readStatementTaxChoices } from '../../../domain/statement-reconciliation-work'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import type { InstallmentAction, StatementSessionAction } from '../../../domain/statement-session'
import { defaultStatementPreferences, statementTime } from '../../../domain/statement-validation'
import { errorText, Field } from '../../shared/components/common'
import { displayTime } from './statement-validate'
import { useStatementDraft } from './statement-drafts'
import type { ScreenProps } from '../../shared/types'

const partNames: Record<EmiPart, string> = {
  principal: 'Principal',
  interest: 'Interest',
  interestGst: 'GST on interest',
  fee: 'Fee',
  feeGst: 'GST on fee',
  adjustment: 'Issuer rounding',
}
const date = (d: string) => dateName(d, true)
const rowTime = (view: ReviewView, row: StatementImportRow) =>
  statementTime(row, view.source) ??
  view.source.reviewed.defaultTime ??
  view.validation?.preferences.missingTime ??
  defaultStatementPreferences.missingTime
const fieldTime = (view: ReviewView, row: StatementImportRow) => ({
  time: rowTime(view, row),
  ...(!statementTime(row, view.source) ? { timeFilled: true as const } : {}),
})
const choiceId = (plan: Plan, installment: string) => plan.id + '|' + installment
const validTime = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
const amountFor = (source: StatementImport, refs: ReviewRowRef[]) =>
  sum(refs.map((r) => sourceRow(source, r.row).amount))
const partsFor = (source: StatementImport, refs: ReviewRowRef[]) =>
  Object.assign(
    emptyComponents(),
    Object.fromEntries(
      refs.flatMap((ref) => (ref.component ? [[ref.component, sourceRow(source, ref.row).amount]] : [])),
    ),
  )
const used = (view: ReviewView, refs: ReviewRowRef[]) =>
  view.review?.decisions.some((d) => isReviewLink(d) && d.rows.some((r) => refs.some((w) => w.row === r.row)))

type Props = {
  p: ScreenProps
  view: ReviewView
  row: StatementImportRow
  disabled: boolean
  act: (a: StatementSessionAction, notice: string) => Promise<boolean>
}
type CashText = Record<EmiPart, string>
type DraftTerms = {
  name: string
  booked: string
  first: string
  months: string
  rate: string
  fee: string
  tax: string
}
const textOf = (money: CardComponents): CashText =>
  Object.fromEntries(emiParts.map((k) => [k, rupees(money[k])])) as CashText
const partValue = (raw: CashText) => {
  try {
    const x = Object.fromEntries(emiParts.map((k) => [k, parseMoney(raw[k] || '0')])) as unknown as CardComponents
    return emiParts.every((k) => (k === 'adjustment' ? Math.abs(x[k]) <= 100 : x[k] >= 0)) ? x : undefined
  } catch {
    return undefined
  }
}
const percentage = (text: string) => (/^\d{1,3}(?:\.\d{1,2})?$/.test(text.trim()) ? Number(parseMoney(text)) : NaN)
function termsOf(draft: DraftTerms, proof?: InstallmentEvidence) {
  try {
    const reference = proof?.identity ?? proof?.reference
    const t: IssuerPlanInput = {
      name: draft.name.trim(),
      booked: parseMoney(draft.booked),
      first: Number(draft.first),
      months: Number(draft.months),
      rateBps: percentage(draft.rate),
      fee: parseMoney(draft.fee),
      taxBps: percentage(draft.tax),
      ...(reference ? { reference } : {}),
    }
    if (
      t.name &&
      t.booked > 0 &&
      Number.isInteger(t.first) &&
      Number.isInteger(t.months) &&
      t.first >= 1 &&
      t.months >= t.first &&
      t.months <= 360 &&
      t.rateBps >= 0 &&
      t.rateBps <= 15000 &&
      t.taxBps >= 0 &&
      t.taxBps <= 10000 &&
      t.fee >= 0
    )
      return t
  } catch {
    /* Incomplete drafts never submit */
  }
}
function TermsFields({
  draft,
  update,
  disabled,
  proof,
  conversion = false,
  issuerLoan,
}: {
  draft: DraftTerms
  update: (d: Partial<DraftTerms>) => void
  disabled: boolean
  proof?: InstallmentEvidence
  conversion?: boolean
  issuerLoan?: IssuerLoan
}) {
  const input = (
    k: keyof DraftTerms,
    label: string,
    type: 'decimal' | 'numeric' | 'text' = 'decimal',
    locked = false,
  ) => {
    const isCount = type === 'numeric'
    return (
      <Field label={label}>
        <input
          inputMode={type}
          type={isCount ? 'number' : 'text'}
          min={isCount ? 1 : undefined}
          max={isCount ? 360 : undefined}
          step={isCount ? 1 : undefined}
          required
          value={draft[k]}
          maxLength={k === 'name' ? 100 : 16}
          readOnly={locked}
          disabled={disabled}
          onChange={(e) => update({ [k]: e.target.value })}
        />
      </Field>
    )
  }
  return (
    <div className="review-issuer-terms">
      {issuerLoan && (
        <p className="caption">
          The PDF prints {fmt(issuerLoan.original)} originally financed, {fmt(issuerLoan.remaining)} remaining,{' '}
          {issuerLoan.months} installments and {issuerLoan.rateBps / 100}% APR. Confirm which balance was left before
          this installment.
        </p>
      )}
      {input('name', 'EMI name', 'text')}
      <div className="review-date-grid two">
        {input(
          'booked',
          conversion ? 'Original principal converted (₹)' : 'Unbilled principal before installment (₹)',
          'decimal',
          conversion,
        )}
        {!conversion && input('first', 'This installment number', 'numeric', Boolean(proof?.index))}
        {input('months', 'Total installments', 'numeric', Boolean(proof?.count || issuerLoan))}
        {input('rate', 'Annual interest (%)')}
        {input('fee', 'Fee in this schedule (₹)')}
        {input('tax', 'GST rate (%)')}
      </div>
    </div>
  )
}
function SplitFields({
  estimate,
  amount,
  value,
  edit,
  reset,
  disabled,
}: {
  estimate?: CardComponents
  amount: number
  value: CashText
  edit: (k: EmiPart, v: string) => void
  reset: () => void
  disabled: boolean
}) {
  const actual = partValue(value)
  return (
    <div className="review-issuer-split">
      <p className="caption">
        {estimate ? 'Terms estimate: ' + fmt(billTotal(estimate)) + ' · ' : ''}On statement: {fmt(amount)}. Copy the
        actual split from your issuer; the estimate alone does not post anything.
      </p>
      <div className="review-date-grid two">
        {emiParts.map((k) => (
          <Field label={partNames[k] + ' (₹)'} key={k}>
            <input
              inputMode="decimal"
              name={k}
              value={value[k]}
              disabled={disabled}
              onChange={(e) => edit(k, e.target.value)}
              required
            />
          </Field>
        ))}
      </div>
      <div className="review-data-nav">
        <span className="caption" role="status">
          {actual
            ? 'Confirmed split: ' +
              fmt(billTotal(actual)) +
              (billTotal(actual) === amount ? ' · matches the printed amount' : ' · must equal the printed amount')
            : 'Check the component amounts.'}
        </span>
        {estimate && (
          <button type="button" className="button small secondary" disabled={disabled} onClick={reset}>
            Use the latest estimate
          </button>
        )}
      </div>
    </div>
  )
}
function Components({ parts }: { parts: CardComponents }) {
  return (
    <div className="review-group-totals">
      {emiParts
        .filter((k) => parts[k] !== 0)
        .map((k) => (
          <span key={k}>
            {partNames[k]} <b>{fmt(parts[k])}</b>
          </span>
        ))}
    </div>
  )
}
function DateTime({
  row,
  view,
  time,
  filled,
  change,
  disabled,
}: {
  row: StatementImportRow
  view: ReviewView
  time: string
  filled: boolean
  change: (time: string) => void
  disabled: boolean
}) {
  return (
    <div className="review-date-grid two">
      <Field label="Printed transaction date">
        <input type="date" value={row.day} readOnly disabled={disabled} />
      </Field>
      <Field
        label="Local transaction time"
        hint={
          filled
            ? displayTime(rowTime(view, row)) + ', filled in'
            : time === '00:00' && statementTime(row, view.source) === '00:00'
              ? '00:00 printed by the issuer'
              : undefined
        }
      >
        <input type="time" value={time} required disabled={disabled} onChange={(e) => change(e.target.value)} />
      </Field>
    </div>
  )
}
export function IssuerInstallment(props: Props) {
  const { p, view, row, disabled, act } = props
  const evidence = installmentEvidence(view.source, row)
  const refs = useMemo(() => installmentParts(view.source, row), [view.source, row])
  const parts = partsFor(view.source, refs),
    amount = amountFor(view.source, refs),
    combined = evidence?.part === 'combined'
  const choices = installmentChoices(view.source, row, p.data.plans, refs)
  const pending = choices.filter((x) => !x.installment.actual && x.plan.emiAccount),
    already = choices.filter((x) => x.installment.actual)
  const [mode, setMode] = useStatementDraft<'choose' | 'running' | 'new'>(
    row.id,
    'installment:mode',
    pending.length ? 'choose' : 'new',
    false,
  )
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
    [busy, setBusy] = useState(false)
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
    validTime(time) &&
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
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!enable || !actual) return
    let left: number | undefined
    try {
      left = remaining.trim() ? parseMoney(remaining) : undefined
    } catch {
      return
    }
    if (left !== undefined && left < 0) return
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
  const sameKnown = p.data.plans.some(
    (x) =>
      x.debt === view.source.card &&
      !x.cancelled &&
      x.issuerLoan &&
      (x.issuerLoan === evidence.reference || x.issuerLoan === evidence.identity),
  )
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
            {!pending.length && !sameKnown && (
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
            <form autoComplete="off" className="review-issuer-form" onSubmit={submit}>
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

export function IssuerTax({ p, view, row, disabled, act }: Props) {
  const [result, setResult] = useState<{ choices: TaxChoice[]; duplicate: boolean; duplicateChoices: TaxChoice[] }>()
  const [selection, setPick] = useStatementDraft<string | undefined>(row.id, 'tax:pick', undefined)
  const pick =
    selection ??
    (result?.choices.length === 1 ? choiceId(result.choices[0].plan, result.choices[0].installment.id) : '')
  const [checked, setChecked] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [time, setTime] = useStatementDraft(row.id, 'tax:time', rowTime(view, row))
  const [filled, setFilled] = useStatementDraft(row.id, 'tax:filled', !statementTime(row, view.source))
  useEffect(() => {
    let alive = true
    readStatementTaxChoices(p.ledger, view.source, row)
      .then((value) => {
        if (!alive) return
        setResult(value)
      })
      .catch((e) => {
        if (alive) setError(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [p.ledger, view.source, row, view.revision])
  const choice = result?.choices.find((x) => choiceId(x.plan, x.installment.id) === pick)
  const enabled =
    result &&
    !result.duplicate &&
    !disabled &&
    !busy &&
    checked &&
    validTime(time) &&
    Boolean(choice || (pick === 'unlinked' && !result.choices.length))
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!enabled) return
    setBusy(true)
    try {
      await act(
        {
          type: 'review',
          action: {
            type: 'post',
            rows: [{ row: row.id }],
            posting: {
              kind: 'emi-tax',
              day: row.day,
              time,
              ...(filled ? { timeFilled: true as const } : {}),
              label: 'Issuer GST on EMI interest',
              ...(choice ? { plan: choice.plan.id, installment: choice.installment.id } : {}),
            },
          },
        },
        'GST verified on its printed date and kept on this statement.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <form autoComplete="off" className="review-issuer-panel review-issuer-form" onSubmit={submit}>
      <header>
        <ReceiptText size={18} />
        <div>
          <strong>GST on earlier EMI interest</strong>
          <p className="caption">
            {fmt(row.amount)} expense on {date(row.day)} · billed on this statement. This does not change principal.
          </p>
        </div>
      </header>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {!result && !error && (
        <p className="caption" role="status">
          Checking earlier issuer installment evidence…
        </p>
      )}
      {result?.duplicate && (
        <p className="notice">
          This may already have been charged on{' '}
          {result.duplicateChoices.map((x) => x.plan.name + ' (' + date(x.actual.day) + ')').join(', ')}. It cannot be
          posted again here.
        </p>
      )}
      {result && !result.duplicate && (
        <>
          <Field label="Earlier installment to link">
            <select
              value={pick}
              required
              disabled={disabled || busy}
              onChange={(e) => {
                setPick(e.target.value)
                setChecked(false)
              }}
            >
              <option value="">Choose after checking the original interest</option>
              {result.choices.map((c) => (
                <option key={choiceId(c.plan, c.installment.id)} value={choiceId(c.plan, c.installment.id)}>
                  {c.plan.name} · {date(c.actual.issuerDay ?? c.actual.day)} · Interest {fmt(c.actual.interest)}
                </option>
              ))}
              {!result.choices.length && (
                <option value="unlinked">Earlier installment is outside this book: record GST only</option>
              )}
            </select>
          </Field>
          <DateTime
            row={row}
            view={view}
            time={time}
            filled={filled}
            change={(v) => {
              setTime(v)
              setFilled(false)
              setChecked(false)
            }}
            disabled={disabled || busy}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled || busy}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I checked this GST and its earlier interest. Keep the original printed expense date.
          </label>
          <button className="button primary" disabled={!enabled}>
            {busy ? 'Saving…' : 'Record issuer GST'}
          </button>
        </>
      )}
    </form>
  )
}

export function IssuerConversion({ p, view, row, disabled, act }: Props) {
  const [matches, setMatches] = useState<Entry[]>(),
    [later, setLater] = useState<StatementImport[]>([]),
    [error, setError] = useState('')
  const [open, setOpen] = useStatementDraft(row.id, 'conversion:open', false, false)
  const [purchaseChoice, setPurchase] = useStatementDraft<string | undefined>(row.id, 'conversion:purchase', undefined)
  const [actualChoice, setActualRow] = useStatementDraft<string | undefined>(row.id, 'conversion:actual', undefined)
  const [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false)
  const [split, setSplit] = useStatementDraft<CashText | undefined>(row.id, 'conversion:split', undefined)
  const onThisStatement = (buyer: Entry, sources: StatementImport[]) =>
    conversionFirstOptions(view.source, row, buyer, sources).filter(
      (x) => x.source === view.source && !used(view, x.refs),
    )
  const purchase = purchaseChoice ?? (matches?.length === 1 ? matches[0].id : '')
  const buyer = matches?.find((x) => x.id === purchase)
  const possible = buyer ? onThisStatement(buyer, later) : []
  const actualRow = actualChoice ?? (possible.length === 1 ? possible[0].row.id : '')
  const selected = possible.find((x) => x.row.id === actualRow)
  const expectedPlan = p.data.plans.find(
    (x) => x.purchase === purchase && !x.converted && !x.cancelled && !x.closed && x.cardTerms,
  )
  const expectedDraft = (x?: Entry, index?: typeof selected): DraftTerms => {
    const quote = x
      ? p.data.plans.find((q) => q.purchase === x.id && !q.converted && !q.cancelled && !q.closed && q.cardTerms)
      : undefined
    const terms = quote?.cardTerms
    const loan = view.source.data.issuerLoans?.find(
      (l) => l.reference === index?.evidence.reference || l.reference === index?.evidence.identity,
    )
    const printed = index && partsFor(view.source, index.refs)
    return {
      name: (quote?.name ?? x?.label ?? 'Credit card EMI').slice(0, 100),
      booked: rupees(row.amount),
      first: '1',
      months:
        index?.evidence.count || quote || loan
          ? String(index?.evidence.count ?? quote?.installments.length ?? loan?.months)
          : '',
      rate: terms || loan ? String((terms?.aprBps ?? loan?.rateBps ?? 0) / 100) : '',
      fee: terms || printed?.fee !== undefined ? rupees(printed?.fee ?? terms?.feeExGst ?? 0) : '',
      tax: String((terms?.gstBps ?? 1800) / 100),
    }
  }
  const [editedTerms, setTerms] = useStatementDraft<DraftTerms | undefined>(row.id, 'conversion:terms', undefined)
  const termsDraft = editedTerms ?? expectedDraft(buyer, selected)
  const terms = termsOf(termsDraft, selected?.evidence)
  const [time, setTime] = useStatementDraft(row.id, 'conversion:time', rowTime(view, row))
  const [filled, setFilled] = useStatementDraft(row.id, 'conversion:filled', !statementTime(row, view.source))
  function choosePurchase(entry: Entry | undefined) {
    setPurchase(entry?.id ?? '')
    setActualRow(undefined)
    setTerms(undefined)
    setChecked(false)
    setSplit(undefined)
  }
  useEffect(() => {
    if (
      !['hdfc', 'scapia', 'slice'].includes(view.source.data.issuer) ||
      !['refund', 'other-credit'].includes(row.kind)
    )
      return
    let live = true
    Promise.all([
      p.ledger.movements(view.source.card, addMonths(row.day, -3), row.day),
      p.ledger.related<StatementImport>('statement-import', 'card', view.source.card),
    ])
      .then(async ([entries, imports]) => {
        if (!live) return
        const active = imports.filter((x) => !x.discarded && x.id !== view.source.id)
        const found = await readConversionCandidates(p.ledger, view.source, row, entries, p.data.plans, active)
        if (!live) return
        setLater(active)
        setMatches(found)
      })
      .catch((err) => {
        if (live) setError(errorText(err))
      })
    return () => {
      live = false
    }
  }, [p.ledger, view.source, row, view.revision])
  const estimate = useMemo(() => {
    if (!terms || !selected) return
    if (expectedPlan) return expectedRow(expectedPlan.installments[0])
    try {
      return expectedRow(
        confirmedIssuerPlan(terms, view.source.card, selected.row.day, 'estimate-conversion-plan').installments[0],
      )
    } catch {
      return undefined
    }
  }, [termsDraft, selected?.row.id, expectedPlan?.id, view.source.card])
  const combined = selected?.evidence.part === 'combined',
    amount = selected ? amountFor(view.source, selected.refs) : undefined
  const values = split ?? textOf(estimate ?? emptyComponents()),
    actual = selected ? (combined ? partValue(values) : partsFor(view.source, selected.refs)) : undefined
  const printedMatches =
    !selected ||
    Boolean(actual && actual.principal > 0 && actual.principal <= row.amount && billTotal(actual) === amount)
  const isEnabled =
    !disabled && !busy && checked && terms && buyer && (!actualRow || selected) && validTime(time) && printedMatches
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!isEnabled || !terms) return
    const posting =
      selected && actual
        ? { rows: selected.refs, ...fieldTime(view, selected.row), ...(combined ? { components: actual } : {}) }
        : undefined
    setBusy(true)
    try {
      await act(
        {
          type: 'convert',
          row: row.id,
          purchase,
          terms,
          time,
          ...(filled ? { timeFilled: true as const } : {}),
          ...(posting ? { posting } : {}),
        },
        'Conversion verified. The original purchase remains in spending.',
      )
    } finally {
      setBusy(false)
    }
  }
  if (!matches?.length)
    return error ? (
      <p className="caption">The app could not check for an existing purchase behind this credit.</p>
    ) : null
  return (
    <section className="review-issuer-panel">
      <header>
        <ReceiptText size={18} />
        <div>
          <strong>Did this purchase become an EMI?</strong>
          <p className="caption">
            This {fmt(row.amount)} credit may be a conversion or a refund. No change is made until you confirm what the
            bank did.
          </p>
        </div>
      </header>
      {!open ? (
        <button type="button" className="button small secondary" disabled={disabled} onClick={() => setOpen(true)}>
          Review EMI conversion
        </button>
      ) : (
        <form autoComplete="off" className="review-issuer-form" onSubmit={submit}>
          <Field label="Original purchase">
            <select
              value={purchase}
              required
              disabled={disabled || busy}
              onChange={(e) => choosePurchase(matches.find((x) => x.id === e.target.value))}
            >
              <option value="">Choose the purchase</option>
              {matches.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label} · {date(x.day)} · {fmt(x.amount)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="First installment on this statement"
            hint="Only installments supported by the printed loan or purchase details are listed. If the first installment is on a later bill, verify it there."
          >
            <select
              value={actualRow}
              disabled={disabled || busy || !buyer}
              onChange={(e) => {
                setActualRow(e.target.value)
                setTerms(undefined)
                setChecked(false)
                setSplit(undefined)
              }}
            >
              <option value="">Do not post an installment from this statement</option>
              {possible.map((x) => (
                <option key={x.row.id} value={x.row.id}>
                  {x.row.description} · {date(x.row.day)} · {fmt(amountFor(view.source, x.refs))}
                </option>
              ))}
            </select>
          </Field>
          {buyer && !possible.length && (
            <p className="caption">
              There is no confirmed first installment on this statement. This records the conversion credit only.
            </p>
          )}
          <TermsFields
            draft={termsDraft}
            proof={selected?.evidence}
            conversion
            disabled={disabled || busy}
            update={(change) => {
              setTerms({ ...termsDraft, ...change })
              setChecked(false)
            }}
          />
          <DateTime
            row={row}
            view={view}
            time={time}
            filled={filled}
            change={(v) => {
              setTime(v)
              setFilled(false)
              setChecked(false)
            }}
            disabled={disabled || busy}
          />
          {selected && (
            <div className="review-issuer-split">
              <p className="caption">
                First installment printed {date(selected.row.day)}
                {fieldTime(view, selected.row).timeFilled
                  ? ' at ' + displayTime(rowTime(view, selected.row)) + ', filled in'
                  : ' at ' + rowTime(view, selected.row)}
                .
              </p>
              {combined ? (
                <SplitFields
                  estimate={estimate}
                  amount={amount!}
                  value={values}
                  edit={(k, v) => {
                    setSplit({ ...values, [k]: v })
                    setChecked(false)
                  }}
                  reset={() => {
                    setSplit(undefined)
                    setChecked(false)
                  }}
                  disabled={disabled || busy || !estimate}
                />
              ) : (
                actual && <Components parts={actual} />
              )}
            </div>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled || busy}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I verified this is an EMI conversion, not a refund, and checked the actual issuer amounts.
          </label>
          <div className="review-data-nav">
            <button
              type="button"
              className="button small secondary"
              disabled={busy}
              onClick={() => {
                setOpen(false)
                setChecked(false)
              }}
            >
              Decide later
            </button>
            <button className="button primary" disabled={!isEnabled}>
              <CircleCheck size={16} />
              {busy ? 'Saving…' : 'Confirm EMI conversion'}
            </button>
          </div>
          <p className="caption">
            If the bank issued a refund instead, use Record new → Purchase refund and link the original purchase.
          </p>
        </form>
      )}
    </section>
  )
}
