import { entryField } from '../field-contract'
import type { ReactNode } from 'react'
import { ChevronDown, Link2 } from 'lucide-react'
import type { Account, Entry, Statement } from '../../../../domain/model'
import { dateName, fmt } from '../../../../domain/math'
import { voidedAs } from '../../../shared/labels'
import { Field } from '../../../shared/components/panels'
import type { ScreenProps } from '../../../shared/types'
import { Picker, accOpts } from '../form-fields'
import { inPrintedBill } from '../commands/entry'
import type { EntryLink } from './entry-link'
import { recentEntryLink, referencedEntryLink } from './entry-link'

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
      <input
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
  voided,
}: {
  mandatory?: boolean
  purchase?: string
  selection: EntryLink
  selectPurchase: (selection: EntryLink) => void
  recent: Entry[]
  voided: ScreenProps['data']['voided']
}) {
  const linkedPurchase = selection.kind === 'recent' ? selection.entry : undefined
  const linkedReference = selection.kind === 'reference' ? selection.text : ''
  const recentPurchases = recent.filter((e) => e.kind === 'purchase')
  const linkable = (
    linkedPurchase && !recentPurchases.some((e) => e.id === linkedPurchase.id)
      ? [linkedPurchase, ...recentPurchases]
      : recentPurchases
  ).filter((e) => !voidedAs(e, voided))
  const refOptions = linkable.map((e) => (
    <option value={e.id} key={e.id}>
      {dateName(e.day)} · {e.label} · {fmt(e.amount)}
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
              <input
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
      <textarea
        name={entryField.note}
        rows={2}
        placeholder="What was this for?…"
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
export function BillField({ initial, card, statements }: { initial?: string; card: string; statements: Statement[] }) {
  return (
    <Field
      label="Link statement (optional)"
      hint="On the day a bill closes, choose that bill if you paid after it closed."
      wide
    >
      <Picker
        key={card}
        name={entryField.statement}
        initial={initial}
        items={
          <>
            {statements
              .filter((s) => s.card === card)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {dateName(s.close)}
                </option>
              ))}
            {statements.some((s) => s.card === card) && (
              <option value={inPrintedBill}>Already in the bill that closed that day</option>
            )}
          </>
        }
        required={false}
      />
    </Field>
  )
}
