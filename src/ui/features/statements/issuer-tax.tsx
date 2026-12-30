import type { ScreenProps } from '../../shared/types'
import { isTime, fmt } from '../../../domain/math'
import { useEffect, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import type { TaxChoice } from '../../../domain/statement-emi'
import { readStatementTaxChoices } from '../../../domain/statement-reconciliation-work'
import { statementTime } from '../../../domain/statement-validation'
import { errorText } from '../../shared/errors'
import { Field } from '../../shared/components/panels'
import { useStatementDraft } from './statement-drafts'
import { date, rowTime, choiceId, DateTime } from './statement-issuer'
import type { Props } from './statement-issuer'

export function IssuerTax({ ledger, view, row, disabled, act }: Props & { ledger: ScreenProps['ledger'] }) {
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
    readStatementTaxChoices(ledger, view.source, row)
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
  }, [ledger, view.source, row, view.revision])
  const choice = result?.choices.find((x) => choiceId(x.plan, x.installment.id) === pick)
  const enabled =
    result &&
    !result.duplicate &&
    !disabled &&
    !busy &&
    checked &&
    isTime(time) &&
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
