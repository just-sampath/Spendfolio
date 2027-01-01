import { entryField } from '../field-contract'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Plan } from '../../../../domain/core/model'
import { dateName, dayInRange, FIRST_DAY, fmt, installmentDue, LAST_DAY } from '../../../../domain/core/math'
import { loanPaymentGuess, nextLoanDue } from '../../../../domain/planning/loans'
import { Field } from '../../../shared/components/panels'
import { typedMoney } from './entry-amount'
import { DateInput, RadioInput } from '../../../shared/components/inputs'

type Amounts = Record<'principal' | 'interest', string>
/** The dates of a loan payment. One made before the next instalment is due either
 * pays that instalment early or comes on top of it, and the forecast goes on from
 * a different date in each case. */
export function LoanPaymentDates({
  plan,
  opened,
  instalment,
  amounts,
  time,
}: {
  plan: Plan
  opened: string
  instalment?: string
  amounts: Amounts
  time: ReactNode
}) {
  const [day, setDay] = useState(opened),
    [picked, setPicked] = useState<'instalment' | 'extra'>(),
    [typed, setTyped] = useState<string>()
  const upcoming = dayInRange(day) ? nextLoanDue(plan, day) : '',
    row = plan.installments.find((installment) => installment.due === upcoming && installmentDue(installment) > 0)
  const early = Boolean(row) && !plan.installments.some((i) => i.due <= day && installmentDue(i) > 0)
  const covers =
    picked ??
    (row && row.id === instalment
      ? 'instalment'
      : row && loanPaymentGuess(row, typedMoney(amounts.principal) ?? 0, typedMoney(amounts.interest) ?? 0))
  const suggested =
    !early || covers === 'extra'
      ? upcoming
      : covers === 'instalment' && dayInRange(upcoming)
        ? nextLoanDue(plan, upcoming)
        : ''
  const next = typed ?? (dayInRange(suggested) ? suggested : '')
  const pick = (value: 'instalment' | 'extra') => {
    setPicked(value)
    setTyped(undefined)
  }
  return (
    <>
      <Field label="Actual date">
        <DateInput
          name={entryField.day}
          min={FIRST_DAY}
          max={LAST_DAY}
          defaultValue={opened}
          required
          onChange={(e) => {
            setDay(e.target.value)
            setTyped(undefined)
          }}
        />
      </Field>
      {time}
      {early && (
        <fieldset className="wide check-grid">
          <legend>What does this payment cover?</legend>
          <label className="check">
            <RadioInput
              name={entryField.covers}
              required={typed === undefined}
              checked={covers === 'instalment'}
              onChange={() => pick('instalment')}
            />{' '}
            <span>
              The instalment of {fmt(installmentDue(row!))} due {dateName(upcoming, true)}, paid early
            </span>
          </label>
          <label className="check">
            <RadioInput name={entryField.covers} checked={covers === 'extra'} onChange={() => pick('extra')} />{' '}
            <span>An extra payment. The {dateName(upcoming)} instalment is still to come</span>
          </label>
        </fieldset>
      )}
      <Field
        label="Next forecast due date"
        hint="From the loan’s schedule. Change it if your lender gave another date."
      >
        <DateInput
          name={entryField.first}
          min={FIRST_DAY}
          max={LAST_DAY}
          value={next}
          onChange={(e) => setTyped(e.target.value)}
          required
        />
      </Field>
    </>
  )
}
