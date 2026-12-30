import { entryField } from '../field-contract'
import { liquidKinds } from '../../../../domain/model'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import { Picker, accOpts, Amount } from '../form-fields'
import { NameField, CategoryField } from './fields'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { subscriptionCommand } from '../commands/records'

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
      title={req.id ? 'Edit ' + label.toLowerCase() : label}
      ready={true}
      action="Save"
      saved="Saved to your money book"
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
            <input type="date" name={entryField.next} required defaultValue={sub?.next ?? formDate} />
          </Field>
          <Field label="Cycle">
            <select name={entryField.cadence} defaultValue={sub?.cadence ?? 'monthly'}>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </select>
          </Field>
          <Field label="Status">
            <select name={entryField.status} defaultValue={sub?.status ?? 'active'}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </Field>
          <label className="check wide">
            <input type="checkbox" name={entryField.reminder} defaultChecked={sub?.reminder} /> Opt into reminders for
            this subscription while the app is open
          </label>
        </>
      }
    </FormShell>
  )
}
