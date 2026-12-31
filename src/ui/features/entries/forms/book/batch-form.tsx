import { batchField } from '../../field-contract'
import { finance } from '../../fields/form-fields'
import { useRef, useState } from 'react'
import { holdingKinds, liquidKinds } from '../../../../../domain/core/model'
import { localTime } from '../../../../../domain/core/math'
import { ownAccounts } from '../../../../shared/core/arrange'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { batchCommand } from '../../commands/tools'
import { Button } from '../../../../shared/components/button'
import { DateInput, Select, TextInput, TimeInput } from '../../../../shared/components/inputs'

export function BatchForm({ form }: { form: FormProps<Extract<FormRequest, { kind: 'batch' }>>; label: string }) {
  const { p } = form
  const day = p.day
  const title = 'Batch manual entry'
  const base = { ...useFormBase(p, title), day }
  const next = useRef(2),
    [rows, setRows] = useState([0, 1])
  const categories = p.data.catalog.categories.filter((c) => !c.archived)
  const validAccounts = ownAccounts(p.data).filter(
    (a) => !a.archived && [...liquidKinds, 'card', 'loan', ...holdingKinds].includes(a.kind),
  )
  const accountOptions = validAccounts.map((a) => (
    <option value={a.id} key={a.id}>
      {a.name}
    </option>
  ))

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Save batch"
      saved="All batch entries saved together"
      command={(f) => batchCommand(f, base, rows)}
      footer="Only confirmed, on-device records"
    >
      {' '}
      <>
        <p className="notice wide">
          Record up to 25 actual expenses, income or account transfers at once. Every row is validated and saved
          together, or nothing changes. Add splits and receipt files separately.
        </p>
        {rows.map((id, i) => (
          <BatchRow
            key={id}
            id={id}
            number={i + 1}
            day={day}
            options={accountOptions}
            categories={categories}
            remove={() => setRows(rows.filter((x) => x !== id))}
            removable={rows.length > 1}
          />
        ))}
        {rows.length < 25 && (
          <Button className="wide" onClick={() => setRows([...rows, next.current++])}>
            Add another row
          </Button>
        )}
      </>
    </FormShell>
  )
}
function BatchRow({
  id,
  number,
  day,
  options,
  categories,
  remove,
  removable,
}: {
  id: number
  number: number
  day: string
  options: React.ReactNode
  categories: { id: string; name: string }[]
  remove: () => void
  removable: boolean
}) {
  const [kind, setKind] = useState('purchase')
  return (
    <fieldset className="wide batch-row">
      <legend>Posting {number}</legend>
      <Field label={'Type ' + number}>
        <Select name={batchField('kind', id)} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="purchase">Expense</option>
          <option value="income">Income</option>
          <option value="transfer">Transfer</option>
        </Select>
      </Field>
      <Field label={'Date ' + number}>
        <DateInput required name={batchField('day', id)} defaultValue={day} max={day} />
      </Field>
      <Field label={'Time ' + number}>
        <TimeInput name={batchField('time', id)} defaultValue={localTime()} required />
      </Field>
      <Field label={'Description ' + number} wide>
        <TextInput required name={batchField('label', id)} maxLength={100} />
      </Field>
      {finance('Amount ' + number + ' (₹)', batchField('amount', id))}
      <Field label={'Account ' + number}>
        <Select required name={batchField('account', id)}>
          <option value="">Choose…</option>
          {options}
        </Select>
      </Field>
      {kind === 'purchase' && (
        <Field label={'Category ' + number}>
          <Select required name={batchField('category', id)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {kind === 'transfer' && (
        <Field label={'To account ' + number}>
          <Select required name={batchField('to', id)}>
            <option value="">Choose…</option>
            {options}
          </Select>
        </Field>
      )}
      {removable && (
        <Button tone="text" onClick={remove}>
          Remove posting {number}
        </Button>
      )}
    </fieldset>
  )
}
