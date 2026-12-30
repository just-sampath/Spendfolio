import { entryField } from '../field-contract'
import { value, optional, tags } from './read'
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

/** Everyday entries need only a note. The short journal label remains searchable,
 * and a separately supplied title (for a template, linked action or custom
 * description) always wins. Preserve the complete note independently. */
export function entryMeta(data: FormData, base: FormBase, mode: EntryMode) {
  const meta = formMeta(data, base, mode !== 'amend')
  if (['purchase', 'income', 'transfer'].includes(mode) && !value(data, entryField.title)) {
    const firstLine = meta.note
      ?.split(/\r?\n|\r/)
      .find((line) => line.trim())
      ?.trim()
    // The domain label limit is 100 UTF-16 units. Never cut a surrogate pair.
    const shortNote = firstLine
      ?.slice(0, 100)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
    return { ...meta, label: shortNote || meta.merchant || base.label }
  }
  return meta
}
