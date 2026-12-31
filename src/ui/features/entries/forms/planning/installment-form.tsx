import { useState } from 'react'
import { entryField } from '../../field-contract'
import { liquidKinds } from '../../../../../domain/core/model'
import { dateName, fmt, localTime, installmentDue } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { FundingRows } from '../../fields/form-fields'
import { NameField, BillField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { installmentCommand } from '../../commands/repayments'
import { DateInput, TimeInput } from '../../../../shared/components/inputs'

export function InstallmentForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'installment' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const plan = data.plans.find((x) => x.id === req.id),
    installment = plan?.installments.find((i) => i.id === req.schedule)
  const [day, setDay] = useState(base.day)
  const [bill, setBill] = useState('')

  return (
    <FormShell
      form={form}
      title="Record instalment payment"
      ready={true}
      action="Record payment"
      saved="Instalment payment recorded"
      command={(f) => installmentCommand(f, base, data.statements, plan, installment)}
    >
      {
        <>
          <p className="notice wide">
            <strong>{plan?.name}</strong>
            {installment
              ? ': ' + fmt(installmentDue(installment)) + ' outstanding, due ' + dateName(installment.due, true)
              : ''}
          </p>
          <NameField initial={plan?.name ? plan.name + ' installment' : undefined} caption={'Description'} />
          <Field label="Date">
            <DateInput name={entryField.day} value={day} onChange={(event) => setDay(event.target.value)} required />
          </Field>
          <Field label="Time">
            <TimeInput name={entryField.time} defaultValue={localTime()} required />
          </Field>
          <FundingRows
            data={p.data}
            mode="payment"
            permitted={[...liquidKinds, 'person']}
            firstAmount={installment ? installmentDue(installment) : undefined}
          />
          {plan && (
            <BillField statements={data.statements} card={plan.debt} day={day} selected={bill} onPick={setBill} />
          )}
          <p className="notice wide">
            Partial payments cover fees, then interest, then principal. Include only the part not already recorded as a
            separate card payment.
          </p>
        </>
      }
    </FormShell>
  )
}
