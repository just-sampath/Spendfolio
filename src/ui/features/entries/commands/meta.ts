import { entryField } from '../field-contract'
import { value, optional, tags } from './read'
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
