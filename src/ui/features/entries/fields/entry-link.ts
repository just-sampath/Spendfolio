import type { Entry } from '../../../../domain/core/model'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import { must } from '../../../../domain/core/math'
import { useRead } from '../../../shared/components/reading'
import { readLinkedCredit, readLinkedPurchase } from '../commands/read'
import type { FormProps } from '../forms/form-shell'

/** A recent selection and an older reference are two ways to choose one journal entry. */
export type EntryLink = { kind: 'none' } | { kind: 'recent'; entry: Entry } | { kind: 'reference'; text: string }

export const recentEntryLink = (entry?: Entry): EntryLink => (entry ? { kind: 'recent', entry } : { kind: 'none' })
export const referencedEntryLink = (text: string): EntryLink => ({ kind: 'reference', text })

export function entryLinkId(link: EntryLink, fixed?: string) {
  return (
    fixed?.trim() ||
    (link.kind === 'recent' ? link.entry.id : link.kind === 'reference' ? link.text.trim() || undefined : undefined)
  )
}

/** The picked entry as the ledger has it now, since it can be deleted while the form is open.
 * A failed read is safe to ignore: the entry stays as picked, and the ledger checks it again on save. */
export function useCurrentLink(link: EntryLink, p: Pick<FormProps['p'], 'ledger' | 'rev'>) {
  const id = link.kind === 'recent' ? link.entry.id : undefined
  const { value: entry } = useRead(id, p.rev, () => p.ledger.entry(id!))
  return id && entry ? recentEntryLink(entry) : link
}

export function requirePurchaseSelection(form: SubmittedForm, link: EntryLink, fixed?: string, offered?: boolean) {
  must(
    readLinkedPurchase(form, fixed, offered) === entryLinkId(link, fixed),
    'Review the selected original purchase before saving.',
  )
}

export function requireCashbackSelection(form: SubmittedForm, link: EntryLink) {
  must(readLinkedCredit(form) === entryLinkId(link), 'Review the selected cashback credit before saving.')
}
