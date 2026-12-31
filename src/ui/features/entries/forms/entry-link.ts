import type { Entry } from '../../../../domain/model'
import type { SubmittedForm } from '../../../shared/form-data'
import { must } from '../../../../domain/math'
import { readLinkedCredit, readLinkedPurchase } from '../commands/read'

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

export function requirePurchaseSelection(form: SubmittedForm, link: EntryLink, fixed?: string, offered?: boolean) {
  must(
    readLinkedPurchase(form, fixed, offered) === entryLinkId(link, fixed),
    'Review the selected original purchase before saving.',
  )
}

export function requireCashbackSelection(form: SubmittedForm, link: EntryLink) {
  must(readLinkedCredit(form) === entryLinkId(link), 'Review the selected cashback credit before saving.')
}
