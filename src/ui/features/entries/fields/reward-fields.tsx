import type { EntryField } from '../field-contract'
import { entryField, rewardRateFields } from '../field-contract'
import { openBills } from '../commands/read'
import { Fragment, useState } from 'react'
import type { RewardRate } from '../../../../domain/core/model'
import { fmt, rupees, dateName, remainingBill } from '../../../../domain/core/math'
import { Field } from '../../../shared/components/panels'
import type { ScreenProps } from '../../../shared/core/types'
import { DecimalInput, NumberInput, Select } from '../../../shared/components/inputs'

export const moneyInput = (label: string, name: EntryField, initial?: number, required = false) => (
  <Field label={label}>
    <DecimalInput name={name} required={required} defaultValue={initial === undefined ? '' : rupees(initial)} />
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
  const bills = openBills(statements, card)
  if (!bills.length && !id)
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
        <Select name={entryField.creditStatement} data-live="" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Do not assume application</option>
          {id && !bills.some((b) => b.id === id) && (
            <option value={id} disabled>
              The bill you chose is no longer open
            </option>
          )}
          {bills.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} (closed {dateName(b.close, true)}, {fmt(remainingBill(b))} left)
            </option>
          ))}
        </Select>
      </Field>
      {id && (
        <Fragment key={id}>
          <div className="form-grid">
            {moneyInput('Amount issuer applied (₹)', entryField.creditApplied, undefined, true)}
            {moneyInput('Of that, confirmed minimum-due reduction (₹)', entryField.creditMinimum)}
          </div>
          <p className="caption">Leave minimum-due reduction blank unless the issuer separately confirms it.</p>
        </Fragment>
      )}
    </fieldset>
  )
}
export function RateInputs({ prefix, rate }: { prefix: keyof typeof rewardRateFields; rate?: RewardRate }) {
  return (
    <div className="form-grid">
      <Field label="Number of points">
        <NumberInput
          min="1"
          step="1"
          name={rewardRateFields[prefix].points}
          defaultValue={rate?.points ?? 1}
          required
        />
      </Field>
      {moneyInput('Equal to value (₹)', rewardRateFields[prefix].value, rate?.value, true)}
    </div>
  )
}
