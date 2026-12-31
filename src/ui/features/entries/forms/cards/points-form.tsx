import { entryField } from '../../field-contract'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts } from '../../fields/form-fields'
import { NameField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { pointsCommand } from '../../commands/records'
import { DateInput, NumberInput, Select } from '../../../../shared/components/inputs'

export function PointsForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'rewards' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label)
  const cards = data.accounts.filter((a) => a.kind === 'card')
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title="Record reward points"
      ready={true}
      action="Save points"
      saved="Reward points recorded"
      command={(f) => pointsCommand(f, base)}
    >
      {
        <>
          <NameField initial={'Points earned'} caption={'Description'} />
          <Field label="Card">
            <Picker name={entryField.card} initial={req.account} items={accOpts(cards)} />
          </Field>
          <Field label="Reward event">
            <Select name={entryField.rewardKind}>
              <option value="earn">Earned</option>
              <option value="adjust">Manual adjustment</option>
              <option value="expire">Expired</option>
            </Select>
          </Field>
          <Field label="Points change" hint="Earned/expired: positive quantity. Adjustment: signed change.">
            <NumberInput name={entryField.points} step={1} required />
          </Field>
          <Field label="Date">
            <DateInput name={entryField.day} defaultValue={formDate} required />
          </Field>
        </>
      }
    </FormShell>
  )
}
