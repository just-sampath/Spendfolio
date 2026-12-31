import { entryField, subscriptionCadenceNames, subscriptionStatusNames } from '../../field-contract'
import { liquidKinds } from '../../../../../domain/core/model'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { Picker, accOpts, Amount } from '../../fields/form-fields'
import { NameField, CategoryField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { subscriptionCommand } from '../../commands/records'
import { DateInput, Select, Tick } from '../../../../shared/components/inputs'

export function SubscriptionForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'subscription' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const sub = data.subscriptions.find((x) => x.id === req.id)
  const categories = data.catalog.categories
    .filter((c) => !c.archived)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const cards = data.accounts.filter((a) => a.kind === 'card')
  const formDate = base.day

  return (
    <FormShell
      form={form}
      title={req.id ? 'Edit subscription' : 'New subscription'}
      ready={true}
      action="Save subscription"
      saved="Subscription saved"
      command={(f) => subscriptionCommand(f, base)}
    >
      {
        <>
          <NameField initial={sub?.name} />
          <Amount label="Renewal amount (₹)" name={entryField.amount} initial={sub?.amount} />
          <CategoryField categories={categories} initial={sub?.category ?? 'tools'} />
          <Field label="Payment account">
            <Picker name={entryField.account} initial={sub?.account} items={accOpts([...liquid, ...cards])} />
          </Field>
          <Field label="Next renewal">
            <DateInput name={entryField.next} required defaultValue={sub?.next ?? formDate} />
          </Field>
          <Field label="Cycle">
            <Select name={entryField.cadence} defaultValue={sub?.cadence ?? 'monthly'}>
              {Object.entries(subscriptionCadenceNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select name={entryField.status} defaultValue={sub?.status ?? 'active'}>
              {Object.entries(subscriptionStatusNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Tick wide name={entryField.reminder} defaultChecked={sub?.reminder}>
            Opt into reminders for this subscription while the app is open
          </Tick>
        </>
      }
    </FormShell>
  )
}
