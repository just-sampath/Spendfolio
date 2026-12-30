import type { Entry } from '../../../../domain/model'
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

export function requirePurchaseSelection(data: FormData, link: EntryLink, fixed?: string) {
  must(
    readLinkedPurchase(data, fixed) === entryLinkId(link, fixed),
    'Review the selected original purchase before saving.',
  )
}

export function requireCashbackSelection(data: FormData, link: EntryLink) {
  must(readLinkedCredit(data) === entryLinkId(link), 'Review the selected cashback credit before saving.')
}
