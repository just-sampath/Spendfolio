import { entryField } from '../../field-contract'
import { liquidKinds } from '../../../../../domain/core/model'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts, Amount } from '../../fields/form-fields'
import { NameField, NoteField, CategoryField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { templateCommand } from '../../commands/records'
import { TextInput } from '../../../../shared/components/inputs'

export function TemplateForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'template' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const template = data.templates.find((x) => x.id === req.id)
  const categories = data.catalog.categories
    .filter((c) => !c.archived)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const cards = data.accounts.filter((a) => a.kind === 'card')

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => templateCommand(f, base)}
    >
      {
        <>
          <NameField initial={template?.name} />
          <CategoryField categories={categories} initial={template?.category} />
          <Field label="Payment account">
            <Picker name={entryField.account} initial={template?.account} items={accOpts([...liquid, ...cards])} />
          </Field>
          <Amount label="Typical amount (₹)" name={entryField.amount} initial={template?.amount} />
          <Field label="Merchant">
            <TextInput name={entryField.merchant} defaultValue={template?.merchant} />
          </Field>
          <Field label="Tags">
            <TextInput name={entryField.tags} defaultValue={template?.tags?.join(', ')} />
          </Field>
          <NoteField initial={template?.note} />
        </>
      }
    </FormShell>
  )
}
