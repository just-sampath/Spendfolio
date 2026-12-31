import { entryField, projectKindNames, projectStatusNames } from '../../field-contract'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { TintPicker } from '../../fields/editor-controls'
import { Amount } from '../../fields/form-fields'
import { NameField, NoteField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { projectCommand } from '../../commands/records'
import { DateInput, Select, Tick } from '../../../../shared/components/inputs'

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
      title={req.id ? 'Edit trip or project' : 'New trip or project'}
      ready={true}
      action="Save trip or project"
      saved="Trip or project saved"
      command={(f) => projectCommand(f, base, people)}
    >
      {
        <>
          <NameField initial={proj?.name} />
          <Field label="Type">
            <Select name={entryField.projectKind} defaultValue={proj?.kind ?? 'trip'}>
              {Object.entries(projectKindNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select name={entryField.status} defaultValue={proj?.status ?? 'open'}>
              {Object.entries(projectStatusNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date">
            <DateInput name={entryField.start} defaultValue={proj?.start ?? formDate} required />
          </Field>
          <Field label="End date">
            <DateInput name={entryField.end} defaultValue={proj?.end} />
          </Field>
          <Amount label="Planned budget (₹)" name={entryField.goal} initial={proj?.goal} required={false} />
          <TintPicker label="Accent colour" name={entryField.color} initial={proj?.color ?? '#766589'} />
          <fieldset className="wide check-grid">
            <legend>People involved</legend>
            {people.length ? (
              people.map((a) => (
                <Tick key={a.id} name={entryField.people} value={a.id} defaultChecked={proj?.people.includes(a.id)}>
                  {a.name}
                </Tick>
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
