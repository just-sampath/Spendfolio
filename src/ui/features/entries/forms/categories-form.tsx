import { entryField } from '../field-contract'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import { Categories } from '../form-fields'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { categoriesCommand } from '../commands/records'

export function CategoriesForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'catalog' }>>
  label: string
}) {
  const { p } = form
  const base = useFormBase(p, label)

  return (
    <FormShell
      form={form}
      title={label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => categoriesCommand(f, base)}
    >
      {
        <>
          <Categories catalog={p.data.catalog} />
          <Field label="Add merchant suggestion">
            <input name={entryField.merchant} maxLength={100} />
          </Field>
          <Field label="Add tag suggestion">
            <input name={entryField.tag} maxLength={60} />
          </Field>
        </>
      }
    </FormShell>
  )
}
