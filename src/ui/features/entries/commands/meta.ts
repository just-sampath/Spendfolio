import type { SubmittedForm } from '../../../shared/forms/form-data'
import { entryField } from '../field-contract'
import { value, tags } from './read'
import { must, validDay, validTime } from '../../../../domain/core/math'
import type { EntryMode } from '../../../shared/core/types'
/** What every form knows before it is filled in. The ids stay the same when a save is tried again. */
export interface FormBase {
  operation: string
  record: string
  day: string
  label: string
}
/** The details that a form can draw besides its own fields. */
export type MetaField = 'title' | 'time' | 'note' | 'merchant' | 'tags'
/** `draws` names the ones that this form has. The rest are never read. */
export function formMeta(f: SubmittedForm, base: FormBase, draws: readonly MetaField[], manual = false) {
  const text = (field: MetaField) => (draws.includes(field) ? value(f, entryField[field]) : '')
  return {
    id: base.operation,
    day: base.day,
    label: text('title') || base.label,
    time: text('time') || undefined,
    manual,
    note: text('note') || undefined,
    merchant: text('merchant') || undefined,
    tags: draws.includes('tags') ? tags(f) : [],
  }
}

/** Date-bearing forms must use the exact submitted evidence, never the
 * opening day as a fallback for an accidentally absent or empty control. */
export const submittedDate = (f: SubmittedForm) => validDay(value(f, entryField.day))
export function datedFormMeta(f: SubmittedForm, base: FormBase, draws: readonly MetaField[], manual = false) {
  const meta = formMeta(f, base, draws, manual)
  return {
    ...meta,
    day: submittedDate(f),
    time: manual ? validTime(value(f, entryField.time)) : meta.time,
  }
}

/** These dated postings expose a required ledger description. A lost title
 * must not silently become the generic form label. */
export function labeledDatedFormMeta(f: SubmittedForm, base: FormBase, draws: readonly MetaField[]) {
  const meta = datedFormMeta(f, base, draws, true)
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
export function entryMeta(form: SubmittedForm, base: FormBase, mode: EntryMode, automaticLabel: boolean) {
  const meta =
    mode === 'amend'
      ? formMeta(form, base, ['title', 'time', 'note', 'merchant', 'tags'])
      : datedFormMeta(form, base, mode === 'reversal' ? ['title'] : ['title', 'note', 'merchant', 'tags'], true)
  const title = value(form, entryField.title)
  must(form.data.has(entryField.title) && (automaticLabel || title), 'Complete the entry description.')
  if (mode !== 'reversal')
    must(form.data.has(entryField.note), 'The note field is missing. Review the entry before saving.')
  return automaticLabel && !title ? { ...meta, label: noteLabel(meta.note) || meta.merchant || base.label } : meta
}
