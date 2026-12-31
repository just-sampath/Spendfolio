import { entryField } from '../../field-contract'
import { useState } from 'react'
import { liquidKinds } from '../../../../../domain/core/model'
import { localTime } from '../../../../../domain/core/math'
import { LoanPaymentDates } from '../../fields/loan-fields'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Amount } from '../../fields/form-fields'
import { NameField, NoteField, MoneyAccountField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { loanPaymentCommand } from '../../commands/repayments'
import { TimeInput } from '../../../../shared/components/inputs'

export function LoanPaymentForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'loan-payment' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const plan = data.plans.find((x) => x.id === req.id)
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const [loanAmounts, setLoanAmounts] = useState({ principal: '', interest: '' })
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => loanPaymentCommand(f, base, plan)}
    >
      {
        <>
          <NameField initial={'Loan repayment'} caption={'Description'} />
          <MoneyAccountField liquid={liquid} />
          <Amount
            label="Principal actually paid (₹)"
            name={entryField.principal}
            initial={0}
            onValue={(principal) => setLoanAmounts((x) => ({ ...x, principal }))}
          />
          <Amount
            label="Interest actually paid (₹)"
            name={entryField.interest}
            initial={0}
            onValue={(interest) => setLoanAmounts((x) => ({ ...x, interest }))}
          />
          <Amount label="Fees actually paid (₹)" name={entryField.fee} initial={0} />
          <Amount label="Of principal, from earmarked contributions (₹)" name={entryField.reserve} initial={0} />
          {plan && (
            <LoanPaymentDates
              plan={plan}
              opened={formDate}
              instalment={req.schedule}
              amounts={loanAmounts}
              time={
                <Field label="Time">
                  <TimeInput name={entryField.time} defaultValue={localTime()} required />
                </Field>
              }
            />
          )}
          <NoteField />
          <p className="notice wide">
            Enter the lender's confirmed principal, interest and fees. Only principal reduces debt. The remaining
            forecast is recalculated.
          </p>
        </>
      }
    </FormShell>
  )
}
