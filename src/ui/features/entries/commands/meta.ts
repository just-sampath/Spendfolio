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
  day: value(f, 'day') || base.day,
  label: value(f, 'title') || base.label,
  time: optional(f, 'time'),
  manual,
  note: optional(f, 'note'),
  merchant: optional(f, 'merchant'),
  tags: tags(f),
})
