import { entryField } from '../../field-contract'
import { liquidKinds } from '../../../../../domain/core/model'
import { localTime } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Amount } from '../../fields/form-fields'
import { NameField, NoteField, MoneyAccountField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { loanContributionCommand } from '../../commands/repayments'
import { DateInput, TimeInput } from '../../../../shared/components/inputs'

export function LoanContributionForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'loan-contribution' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const plan = data.plans.find((x) => x.id === req.id)
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => loanContributionCommand(f, base, plan)}
    >
      {
        <>
          <NameField initial={'Family loan contribution'} caption={'Contributor / description'} />
          <MoneyAccountField liquid={liquid} />
          <Amount label="Contribution received (₹)" name={entryField.amount} />
          <Field label="Date">
            <DateInput name={entryField.day} defaultValue={formDate} required />
          </Field>
          <Field label="Time">
            <TimeInput name={entryField.time} defaultValue={localTime()} required />
          </Field>
          <NoteField />
          <p className="notice wide">
            Money actually received is reserved for this loan; it is not personal income and cannot be counted as a
            repayment until paid to the lender.
          </p>
        </>
      }
    </FormShell>
  )
}
