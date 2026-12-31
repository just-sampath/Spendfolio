import type { Dispatch, SetStateAction } from 'react'
import type { Account, Day, Paise } from '../../../../domain/core/model'
import { Button } from '../../../shared/components/button'
import { DecimalInput, Select } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import { ReadNotice } from '../../../shared/components/reading'
import type { ReadStatus } from '../../../shared/core/types'
import { statementFundingAccount, statementFundingAmount, statementFundingLimit } from '../field-contract'
import type { StatementDraftField } from '../field-contract'
import { day } from '../review/review-labels'

export function PaymentSources({
  options,
  paidSources,
  setPaidSources,
  paidFrom,
  setPaidFrom,
  suggestedFrom,
  addedLater,
  historyRead,
  laterAccountsRead,
  amount,
  field,
  setAccept,
  disabled,
}: {
  options: Account[]
  paidSources: number
  setPaidSources: Dispatch<SetStateAction<number>>
  paidFrom: string | undefined
  setPaidFrom: Dispatch<SetStateAction<string | undefined>>
  suggestedFrom: string
  addedLater: { name: string; day: Day }[]
  historyRead: ReadStatus
  laterAccountsRead: ReadStatus
  amount: Paise
  field: (name: StatementDraftField, fallback?: string) => string
  setAccept: (accept: boolean) => void
  disabled: boolean
}) {
  return (
    <div className="review-pay-sources">
      <p className="caption">
        Choose the actual sending accounts. A card payment is not another expense. This printed payment is inside this
        cycle, not a payment after its close.
      </p>
      <div role="group" aria-label="Previous payment source">
        <ReadNotice read={historyRead} loading="Checking the last payment source…" />
      </div>
      <div role="group" aria-label="Accounts opened after payment">
        <ReadNotice read={laterAccountsRead} loading="Checking account opening dates…" />
      </div>
      {Array.from({ length: paidSources }, (_, i) => (
        <div key={i} className="review-date-grid two">
          <Field
            label={'Paid from ' + (i + 1)}
            hint={
              i === 0 && suggestedFrom && (paidFrom ?? suggestedFrom) === suggestedFrom
                ? 'Used for the previous card payment. Check this payment’s actual source.'
                : undefined
            }
          >
            <Select
              name={statementFundingAccount(i)}
              required
              {...(i === 0
                ? {
                    value: paidFrom ?? suggestedFrom,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPaidFrom(e.target.value),
                  }
                : { 'data-statement-draft': '', defaultValue: field(statementFundingAccount(i)) })}
              disabled={disabled}
            >
              <option value="">Choose the source account</option>
              {options.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={'Source amount ' + (i + 1) + ' (₹)'}>
            <DecimalInput
              name={statementFundingAmount(i)}
              data-statement-draft=""
              defaultValue={field(statementFundingAmount(i), i === 0 ? (amount / 100).toFixed(2) : '')}
              required
              disabled={disabled}
            />
          </Field>
        </div>
      ))}
      {!!addedLater.length && (
        <p className="caption">
          Added after this payment: {addedLater.map((x) => x.name + ' (' + day(x.day) + ')').join(', ')}. The opening
          balance there may already include it. If so, reconcile that account after posting.
        </p>
      )}
      <div className="review-data-nav">
        {paidSources < Math.min(options.length, statementFundingLimit) && (
          <Button
            size="compact"
            disabled={disabled}
            onClick={() => {
              setPaidSources((n) => n + 1)
              setAccept(false)
            }}
          >
            Add another source
          </Button>
        )}
        {paidSources > 1 && (
          <Button
            size="compact"
            disabled={disabled}
            onClick={() => {
              setPaidSources((n) => n - 1)
              setAccept(false)
            }}
          >
            Remove last source
          </Button>
        )}
      </div>
    </div>
  )
}
