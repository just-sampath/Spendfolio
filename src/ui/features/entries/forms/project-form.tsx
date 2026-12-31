import { entryField, projectKindNames, projectStatusNames } from '../field-contract'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import { TintPicker } from '../editor-controls'
import { Amount } from '../form-fields'
import { NameField, NoteField } from './fields'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { projectCommand } from '../commands/records'

export function ProjectForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'project' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const proj = data.projects.find((a) => a.id === req.id)
  const formDate = base.day
  const people = data.accounts.filter((a) => a.kind === 'person')

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => projectCommand(f, base, people)}
    >
      {
        <>
          <NameField initial={proj?.name} />
          <Field label="Type">
            <select name={entryField.projectKind} defaultValue={proj?.kind ?? 'trip'}>
              {Object.entries(projectKindNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select name={entryField.status} defaultValue={proj?.status ?? 'open'}>
              {Object.entries(projectStatusNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Start date">
            <input type="date" name={entryField.start} defaultValue={proj?.start ?? formDate} required />
          </Field>
          <Field label="End date">
            <input type="date" name={entryField.end} defaultValue={proj?.end} />
          </Field>
          <Amount label="Planned budget (₹)" name={entryField.goal} initial={proj?.goal} required={false} />
          <TintPicker label="Accent color" name={entryField.color} initial={proj?.color ?? '#766589'} />
          <fieldset className="wide check-grid">
            <legend>People involved</legend>
            {people.length ? (
              people.map((a) => (
                <label className="check" key={a.id}>
                  <input
                    type="checkbox"
                    name={entryField.people}
                    value={a.id}
                    defaultChecked={proj?.people.includes(a.id)}
                  />
                  {a.name}
                </label>
              ))
            ) : (
              <small>Add people on the Shared money page.</small>
            )}
          </fieldset>
          <NoteField initial={proj?.notes} />
        </>
      }
    </FormShell>
  )
}
