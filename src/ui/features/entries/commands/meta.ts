import { entryField } from '../field-contract'
import { value, optional, tags } from './read'
import { must, validDay, validTime } from '../../../../domain/math'
import type { EntryMode } from '../../../shared/types'
/** What every form knows before it is filled in. The ids stay the same when a save is tried again. */
export interface FormBase {
  operation: string
  record: string
  day: string
  label: string
}
export const formMeta = (f: FormData, base: FormBase, manual = false) => ({
  id: base.operation,
  day: value(f, entryField.day) || base.day,
  label: value(f, entryField.title) || base.label,
  time: optional(f, entryField.time),
  manual,
  note: optional(f, entryField.note),
  merchant: optional(f, entryField.merchant),
  tags: tags(f),
})

/** Date-bearing forms must use the exact submitted evidence, never the
 * opening day as a fallback for an accidentally absent or empty control. */
export const submittedDate = (f: FormData) => validDay(value(f, entryField.day))
export function datedFormMeta(f: FormData, base: FormBase, manual = false) {
  return {
    ...formMeta(f, base, manual),
    day: submittedDate(f),
    time: manual ? validTime(value(f, entryField.time)) : optional(f, entryField.time),
  }
}

/** These dated postings expose a required ledger description. A lost title
 * must not silently become the generic form label. */
export function labeledDatedFormMeta(f: FormData, base: FormBase) {
  const meta = datedFormMeta(f, base, true)
  const label = value(f, entryField.title)
  must(label, 'Complete the ledger description.')
  return { ...meta, label }
}

/** The name that a note gives its entry: the first line with text, cut to the journal's limit. */
export function noteLabel(note?: string) {
  const firstLine = note
    ?.split(/\r?\n|\r/)
    .find((line) => line.trim())
    ?.trim()
  // The domain label limit is 100 UTF-16 units. Never cut a surrogate pair.
  return firstLine
    ?.slice(0, 100)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()
}

/** Everyday entries need only a note. The short journal label remains searchable,
 * and a separately supplied title (for a template, linked action or custom
 * description) always wins. Preserve the complete note independently. */
export function entryMeta(data: FormData, base: FormBase, mode: EntryMode, automaticLabel: boolean) {
  const meta = mode === 'amend' ? formMeta(data, base) : datedFormMeta(data, base, true)
  const title = value(data, entryField.title)
  must(data.has(entryField.title) && (automaticLabel || title), 'Complete the entry description.')
  if (mode !== 'reversal') must(data.has(entryField.note), 'The note field is missing. Review the entry before saving.')
  return automaticLabel && !title ? { ...meta, label: noteLabel(meta.note) || meta.merchant || base.label } : meta
}
