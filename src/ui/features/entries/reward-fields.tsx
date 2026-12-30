import { useState } from 'react'
import type { RewardRate } from '../../../domain/model'
import { fmt, rupees, dateName, remainingBill } from '../../../domain/math'
import { Field } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/types'

export const moneyInput = (label: string, name: string, initial?: number, required = false) => (
  <Field label={label}>
    <input
      type="text"
      inputMode="decimal"
      name={name}
      required={required}
      defaultValue={initial === undefined ? '' : rupees(initial)}
    />
  </Field>
)
export function CreditApplication({
  statements,
  card,
}: {
  statements: ScreenProps['data']['statements']
  card: string
}) {
  const [id, setId] = useState('')
  const bills = statements.filter((s) => s.card === card && remainingBill(s) > 0)
  if (!bills.length)
    return (
      <p className="caption wide">
        No outstanding statement selected. The actual issuer credit updates the posted card balance only.
      </p>
    )
  return (
    <fieldset className="wide reward-fieldset">
      <legend>Issuer-confirmed statement application</legend>
      <p className="caption">
        Only select a statement if the issuer confirms this credit reduces its outstanding bill. This is not a
        bank-to-card repayment; the printed statement remains unchanged.
      </p>
      <Field label="Apply to statement (optional)" wide>
        <select name="credit-statement" data-live="" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Do not assume application</option>
          {bills.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} · {dateName(b.close, true)} · {fmt(remainingBill(b))} left
            </option>
          ))}
        </select>
      </Field>
      {id && (
        <>
          <div className="form-grid">
            {moneyInput('Amount issuer applied (₹)', 'credit-applied', undefined, true)}
            {moneyInput('Of that, confirmed minimum-due reduction (₹)', 'credit-minimum')}
          </div>
          <p className="caption">Leave minimum-due reduction blank unless the issuer separately confirms it.</p>
        </>
      )}
    </fieldset>
  )
}
export function RateInputs({ prefix, rate }: { prefix: string; rate?: RewardRate }) {
  return (
    <div className="form-grid">
      <Field label="Number of points">
        <input type="number" min="1" step="1" name={prefix + '-points'} defaultValue={rate?.points ?? 1} required />
      </Field>
      {moneyInput('Equal to value (₹)', prefix + '-value', rate?.value, true)}
    </div>
  )
}
