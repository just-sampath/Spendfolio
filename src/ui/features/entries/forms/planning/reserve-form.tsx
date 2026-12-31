import { entryField } from '../../field-contract'
import { liquidKinds } from '../../../../../domain/core/model'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts, Amount } from '../../fields/form-fields'
import { NameField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { reserveCommand } from '../../commands/records'

export function ReserveForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'reserve' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const reserve = data.reserves.find((x) => x.id === req.id)
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => reserveCommand(f, base)}
    >
      {
        <>
          <NameField initial={reserve?.name} />
          <Field label="Bank, wallet or cash account">
            <Picker name={entryField.account} initial={reserve?.account} items={accOpts(liquid)} />
          </Field>
          <Amount label="Amount to set aside (₹)" name={entryField.amount} initial={reserve?.amount} />
          <Amount label="Optional target (₹)" name={entryField.goal} initial={reserve?.goal} required={false} />
        </>
      }
    </FormShell>
  )
}
