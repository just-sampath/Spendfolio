import { entryField, holdingCadenceNames } from '../../field-contract'
import { holdingKinds } from '../../../../../domain/core/model'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts, Amount } from '../../fields/form-fields'
import { NameField, NoteField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { holdingCommand } from '../../commands/records'
import { DateInput, Select, TextInput } from '../../../../shared/components/inputs'

export function HoldingForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'holding' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const hold = data.holdings.find((x) => x.id === req.id)
  const holders = data.accounts.filter((a) => holdingKinds.includes(a.kind))

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit holding schedule' : 'New holding schedule'}
      ready={true}
      action="Save schedule"
      saved="Holding schedule saved"
      command={(f) => holdingCommand(f, base)}
    >
      {
        <>
          <NameField initial={hold?.name} />
          <Field label="Holding account">
            <Picker name={entryField.account} initial={hold?.account} items={accOpts(holders)} />
          </Field>
          <Amount label="Contributed or insured value (₹)" name={entryField.invested} initial={hold?.invested ?? 0} />
          <Field label="Next schedule date">
            <DateInput name={entryField.next} defaultValue={hold?.next} />
          </Field>
          <Amount
            label="Maturity or premium amount (₹)"
            name={entryField.expected}
            initial={hold?.expected}
            required={false}
          />
          <Field label="Schedule">
            <Select name={entryField.cadence} defaultValue={hold?.cadence ?? 'once'}>
              {Object.entries(holdingCadenceNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Linked entry reference (optional)">
            <TextInput name={entryField.purchaseId} defaultValue={hold?.entry} />
          </Field>
          <NoteField initial={hold?.note} />
        </>
      }
    </FormShell>
  )
}
