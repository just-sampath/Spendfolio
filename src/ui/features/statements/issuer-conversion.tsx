import type { ScreenProps } from '../../shared/types'
import { isTime, addMonths, fmt, rupees } from '../../../domain/math'
import { useEffect, useMemo, useState } from 'react'
import { CircleCheck, ReceiptText } from 'lucide-react'
import { billTotal, expectedRow } from '../../../domain/card-emi'
import type { Entry } from '../../../domain/model'
import {
  confirmedIssuerPlan,
  readConversionCandidates,
  conversionFirstOptions,
  emptyComponents,
} from '../../../domain/statement-emi'
import type { StatementImport } from '../../../domain/statement-import'
import { statementTime } from '../../../domain/statement-validation'
import { errorText } from '../../shared/errors'
import { Field } from '../../shared/components/panels'
import { displayTime } from './statement-validate'
import { useStatementDraft } from './statement-drafts'
import type { CashText, DraftTerms } from './commands/issuer-terms'
import { textOf, partValue, termsOf } from './commands/issuer-terms'
import {
  date,
  rowTime,
  fieldTime,
  amountFor,
  partsFor,
  used,
  TermsFields,
  SplitFields,
  Components,
  DateTime,
} from './statement-issuer'
import type { Props } from './statement-issuer'

export function IssuerConversion({
  plans,
  ledger,
  view,
  row,
  disabled,
  act,
}: Props & { plans: ScreenProps['data']['plans']; ledger: ScreenProps['ledger'] }) {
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
  const expectedPlan = plans.find(
    (x) => x.purchase === purchase && !x.converted && !x.cancelled && !x.closed && x.cardTerms,
  )
  const expectedDraft = (x?: Entry, index?: typeof selected): DraftTerms => {
    const quote = x
      ? plans.find((q) => q.purchase === x.id && !q.converted && !q.cancelled && !q.closed && q.cardTerms)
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
      ledger.movements(view.source.card, addMonths(row.day, -3), row.day),
      ledger.related<StatementImport>('statement-import', 'card', view.source.card),
    ])
      .then(async ([entries, imports]) => {
        if (!live) return
        const active = imports.filter((x) => !x.discarded && x.id !== view.source.id)
        const found = await readConversionCandidates(ledger, view.source, row, entries, plans, active)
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
  }, [ledger, view.source, row, view.revision])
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
    !disabled && !busy && checked && terms && buyer && (!actualRow || selected) && isTime(time) && printedMatches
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
