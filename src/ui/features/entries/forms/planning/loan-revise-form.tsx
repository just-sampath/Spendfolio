import { entryField, loanModeNames } from '../../field-contract'
import { installmentDue } from '../../../../../domain/core/math'
import { nextLoanDue } from '../../../../../domain/planning/loans'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Amount } from '../../fields/form-fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { loanReviseCommand } from '../../commands/repayments'
import { DateInput, NumberInput, Select } from '../../../../shared/components/inputs'

export function LoanReviseForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'loan-revise' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const plan = data.plans.find((x) => x.id === req.id)
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => loanReviseCommand(f, base, plan)}
    >
      {
        <>
          <p className="notice wide">
            Monthly reducing-balance estimate only; previously recorded lender payments stay unchanged.
          </p>
          <Field label="Effective date">
            <DateInput name={entryField.day} defaultValue={formDate} required />
          </Field>
          <Field label="Annual interest rate (%)">
            <NumberInput
              name={entryField.apr}
              min={0}
              max={100}
              step="0.01"
              defaultValue={plan?.loanTerms ? plan.loanTerms.aprBps / 100 : undefined}
              required
            />
          </Field>
          <Amount
            label="Current EMI (₹)"
            name={entryField.emi}
            initial={
              plan?.loanTerms?.emi ??
              (plan?.installments.find((i) => installmentDue(i))
                ? installmentDue(plan.installments.find((i) => installmentDue(i))!)
                : 0)
            }
          />
          <Field label="Remaining months">
            <NumberInput
              name={entryField.months}
              min={1}
              max={360}
              defaultValue={
                plan?.loanTerms?.months ?? Math.max(1, plan?.installments.filter((i) => installmentDue(i)).length ?? 1)
              }
              required
            />
          </Field>
          <Field label="Next forecast due date">
            <DateInput name={entryField.first} defaultValue={plan && nextLoanDue(plan, formDate)} required />
          </Field>
          <Field label="Recalculate">
            <Select name={entryField.loanMode} defaultValue={plan?.loanTerms?.mode ?? 'tenure'}>
              {Object.entries(loanModeNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        </>
      }
    </FormShell>
  )
}
