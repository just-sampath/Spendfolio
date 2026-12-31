import { entryField } from '../../field-contract'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, Amount } from '../../fields/form-fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { RemoveBudget } from './remove-budget'
import { budgetCommand } from '../../commands/records'
import { DateInput } from '../../../../shared/components/inputs'

export function BudgetForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'budget' }>>
  label: string
}) {
  const { p, req, after, beginSave } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const budget = data.budgets.find((x) => x.id === req.id)
  const categories = data.catalog.categories
    .filter((c) => !c.archived)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit monthly budget' : 'New monthly budget'}
      ready={true}
      action="Save budget"
      saved="Budget saved"
      command={(f) => budgetCommand(f, base, budget)}
    >
      {
        <>
          <Field label="Budget scope">
            <Picker
              name={entryField.category}
              initial={budget?.category}
              items={
                <>
                  <option value="all">Overall spending</option>
                  {categories}
                </>
              }
            />
          </Field>
          <Field label="Month">
            <DateInput name={entryField.month} type="month" required defaultValue={budget?.month ?? p.month} />
          </Field>
          <Amount label="Spending target (₹)" name={entryField.amount} initial={budget?.amount} />
          {budget && <RemoveBudget ledger={p.ledger} day={p.day} budget={budget} after={after} beginSave={beginSave} />}
        </>
      }
    </FormShell>
  )
}
