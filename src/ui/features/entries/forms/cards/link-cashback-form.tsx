import { entryField } from '../../field-contract'
import { useState } from 'react'
import type { Entry } from '../../../../../domain/core/model'
import type { EntryLink } from '../../fields/entry-link'
import { recentEntryLink, referencedEntryLink, requireCashbackSelection } from '../../fields/entry-link'
import { dateName, fmt } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { linkCashbackCommand } from '../../commands/rewards'
import { Select, TextInput } from '../../../../shared/components/inputs'

export function LinkCashbackForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'link-cashback' }>>
  label: string
}) {
  const { p, req } = form
  const title = 'Link existing cashback'
  const base = { ...useFormBase(p, title), day: p.day }
  const [selection, setSelection] = useState<EntryLink>({ kind: 'none' })

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Link credit"
      saved="Saved to your money book"
      command={(f) => {
        requireCashbackSelection(f, selection)
        return linkCashbackCommand(f, base, req.purchase)
      }}
      footer="On-device records only"
    >
      {' '}
      <>
        <p className="notice wide">
          Link a cashback credit already recorded in Activity. No new money movement will be made.
        </p>
        <CashbackCreditFields recent={p.data.recent} selection={selection} selectCredit={setSelection} />
      </>
    </FormShell>
  )
}

export function CashbackCreditFields({
  recent,
  selection,
  selectCredit,
}: {
  recent: Entry[]
  selection: EntryLink
  selectCredit: (selection: EntryLink) => void
}) {
  const available = recent.filter((e) => e.kind === 'cashback' && !e.linked)
  const selected = selection.kind === 'recent' ? selection.entry.id : ''
  const reference = selection.kind === 'reference' ? selection.text : ''
  return (
    <>
      <Field label="Recent unlinked cashback" wide>
        <Select
          name={entryField.credit}
          value={selected}
          data-live=""
          onChange={(event) => selectCredit(recentEntryLink(available.find((e) => e.id === event.target.value)))}
        >
          <option value="">Choose or paste a reference…</option>
          {selected && !available.some((entry) => entry.id === selected) && (
            <option value={selected} disabled>
              Selected cashback is no longer available
            </option>
          )}
          {available.map((e) => (
            <option key={e.id} value={e.id}>
              {dateName(e.day, true)} · {e.label} · {fmt(e.amount)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Existing cashback reference" hint="Open the older credit in Activity and copy its reference." wide>
        <TextInput
          name={entryField.creditReference}
          data-live=""
          placeholder="Paste reference"
          value={reference}
          onChange={(event) => selectCredit(referencedEntryLink(event.target.value))}
        />
      </Field>
    </>
  )
}
