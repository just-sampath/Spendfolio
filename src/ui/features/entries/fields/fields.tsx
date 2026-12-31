import { entryField } from '../field-contract'
import type { ReactNode } from 'react'
import { ChevronDown, Link2 } from 'lucide-react'
import type { Account, Entry, Statement } from '../../../../domain/core/model'
import { dateName, fmt } from '../../../../domain/core/math'
import { Field } from '../../../shared/components/panels'
import type { ScreenProps } from '../../../shared/core/types'
import { Picker, accOpts } from './form-fields'
import { paymentBillOptions, printedBillOption } from '../commands/entry'
import type { EntryLink } from './entry-link'
import { recentEntryLink, referencedEntryLink } from './entry-link'
import { TextArea, TextInput } from '../../../shared/components/inputs'

export function NameField({
  initial,
  caption = 'Name',
  mode,
  required = true,
}: {
  initial?: string
  caption?: string
  mode?: string
  required?: boolean
}) {
  return (
    <Field label={caption} wide>
      <TextInput
        name={entryField.title}
        autoComplete="off"
        list={mode !== undefined && mode === 'purchase' ? 'entry-description-suggestions' : undefined}
        placeholder={mode !== undefined ? 'Merchant or description' : 'Give it a name'}
        maxLength={100}
        defaultValue={initial}
        required={required}
      />
    </Field>
  )
}
// Recent entries follow the header's month, which can turn while the form is open. The purchase already chosen stays.
export function LinkedPurchase({
  mandatory = false,
  purchase,
  selection,
  selectPurchase,
  recent,
}: {
  mandatory?: boolean
  purchase?: string
  selection: EntryLink
  selectPurchase: (selection: EntryLink) => void
  recent: Entry[]
}) {
  const linkedPurchase = selection.kind === 'recent' ? selection.entry : undefined
  const linkedReference = selection.kind === 'reference' ? selection.text : ''
  const recentPurchases = recent.filter((e) => e.kind === 'purchase')
  const linkable = (
    linkedPurchase && !recentPurchases.some((e) => e.id === linkedPurchase.id)
      ? [linkedPurchase, ...recentPurchases]
      : recentPurchases
  ).filter((e) => !e.voided)
  const refOptions = linkable.map((e) => (
    <option value={e.id} key={e.id}>
      {e.label} ({fmt(e.amount)} on {dateName(e.day)})
    </option>
  ))
  return (
    <>
      {!purchase ? (
        <>
          <Field label={mandatory ? 'Original purchase' : 'Linked purchase (optional)'} wide>
            <Picker
              name={entryField.purchase}
              items={
                <>
                  {linkedPurchase && !linkable.some((entry) => entry.id === linkedPurchase.id) && (
                    <option value={linkedPurchase.id} disabled>
                      Selected purchase is no longer available
                    </option>
                  )}
                  {refOptions}
                </>
              }
              required={false}
              selected={linkedPurchase?.id ?? ''}
              onPick={(id) => selectPurchase(recentEntryLink(linkable.find((e) => e.id === id)))}
            />
          </Field>
          <details className="wide form-details" open={selection.kind === 'reference' || undefined}>
            <summary>
              Use an older entry’s reference <ChevronDown size={15} />
            </summary>
            <Field label="Entry reference" hint="Copy it from the original entry’s detail view.">
              <TextInput
                name={entryField.purchaseId}
                data-live=""
                placeholder="Paste entry reference"
                value={linkedReference}
                onChange={(event) => selectPurchase(referencedEntryLink(event.target.value))}
              />
            </Field>
          </details>
        </>
      ) : (
        <p className="notice wide">
          <Link2 size={16} /> Linked to the selected purchase.
        </p>
      )}
    </>
  )
}
export function NoteField({ initial }: { initial?: string }) {
  return (
    <Field label="Note (optional)" wide>
      <TextArea
        name={entryField.note}
        rows={2}
        placeholder="What was this for?"
        maxLength={2000}
        defaultValue={initial}
      />
    </Field>
  )
}
export function categoryOptions(categories: ScreenProps['data']['catalog']['categories']) {
  return categories
    .filter((category) => !category.archived)
    .map((category) => (
      <option key={category.id} value={category.id}>
        {category.name}
      </option>
    ))
}
export function CategoryField({ initial, categories }: { initial?: string; categories: ReactNode }) {
  return (
    <Field label="Category">
      <Picker name={entryField.category} initial={initial} items={categories} />
    </Field>
  )
}
export function MoneyAccountField({ initial, liquid }: { initial?: string; liquid: Account[] }) {
  return (
    <Field label="Money account">
      <Picker name={entryField.account} initial={initial} items={accOpts(liquid)} />
    </Field>
  )
}
export function ProjectField({ initial, projectOpts }: { initial?: string; projectOpts: ReactNode }) {
  return (
    <Field label="Trip or project">
      <Picker name={entryField.project} initial={initial} items={projectOpts} required={false} />
    </Field>
  )
}
export function BillField({
  card,
  day,
  statements,
  selected,
  onPick,
}: {
  card: string
  day: string
  statements: Statement[]
  selected: string
  onPick: (id: string) => void
}) {
  const { options, closed } = paymentBillOptions(statements, card, day)
  const printedOption = closed && printedBillOption(closed)
  const unavailable = Boolean(
    selected && selected !== printedOption && !options.some((option) => option.value === selected),
  )
  return (
    <Field
      label={closed ? 'Link statement' : 'Link statement (optional)'}
      hint={
        closed
          ? 'This sets how the payment counts towards the amount due, not which PDF printed it.'
          : 'Only bills closed by the payment date are listed.'
      }
      wide
    >
      <Picker
        name={entryField.statement}
        selected={selected}
        onPick={onPick}
        items={
          <>
            {unavailable && (
              <option value={selected}>
                {closed && options.some(({ bill }) => bill.id === selected)
                  ? 'Confirm when the payment happened.'
                  : 'Previous choice no longer applies. Choose again.'}
              </option>
            )}
            {options.map(({ bill, value }) => (
              <option key={bill.id} value={value}>
                {bill.name} ({bill === closed ? 'Paid after close' : 'closed ' + dateName(bill.close)})
              </option>
            ))}
            {printedOption && <option value={printedOption}>Already in the bill that closed that day</option>}
          </>
        }
        required={Boolean(closed)}
      />
    </Field>
  )
}
