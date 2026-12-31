import { entryField, fundingFields, shareFields } from '../field-contract'
import type { EntryField } from '../field-contract'
import { isBalanceMode } from './entry/balance-account'
import type { RowDraft } from '../fields/form-fields'

/** Compare the live form to its initial values, including controlled fields and dynamic rows. */
export function formSnapshot(root: HTMLElement | null): string {
  if (!root) return ''
  return JSON.stringify(
    Array.from(
      root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>(
        'form input, form select, form textarea, form button[aria-pressed]',
      ),
    )
      .filter((el) => !el.closest('[data-draft-ui]'))
      .map((el) => {
        if (el instanceof HTMLInputElement) {
          if (el.type === 'file')
            return [el.name, Array.from(el.files ?? []).map((f) => [f.name, f.size, f.lastModified])]
          if (el.type === 'checkbox' || el.type === 'radio') return [el.name, el.value, el.checked]
        }
        if (el instanceof HTMLButtonElement) return [el.textContent, el.getAttribute('aria-pressed')]
        return [el.name, el.getAttribute('aria-label'), el.value]
      }),
  )
}
/** What was typed so far, by field name or checkable identity. Rows and live choices keep their own. */
export type Draft = Map<string, (string | boolean)[]>
const rows: ReadonlySet<string> = new Set([
  ...fundingFields,
  ...shareFields,
  entryField.fundCount,
  entryField.shareCount,
])
const draftFields = (form: HTMLFormElement) =>
  Array.from(form.elements).filter(
    (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) &&
      Boolean(el.name) &&
      el.type !== 'file' &&
      !('live' in el.dataset) &&
      !rows.has(el.name),
  )
const checkable = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
/** A signed change or a full valuation is never the amount of another entry. */
export const amountSlot = (mode: string) => (isBalanceMode(mode) ? 'amount of ' + mode : entryField.amount)
const accountSlot = (mode: string) => 'account of ' + mode
/** Required movement descriptions and optional custom labels have independent drafts. */
export const titleSlot = (mode: string, required: boolean) => 'title of ' + mode + (required ? ':required' : ':custom')
export function savedCustomTitle(draft: Draft, mode: string) {
  const title = draft.get(titleSlot(mode, false))?.[0]
  return typeof title === 'string' ? title : undefined
}
const slot = (name: string, mode: string) =>
  name === entryField.amount ? amountSlot(mode) : name === entryField.account ? accountSlot(mode) : name
// Checkable choices can be reordered or replaced by a different eligible
// issuer. A saved tick belongs to the same field and value, never its index.
const checkGroup = (el: HTMLInputElement, mode: string) => JSON.stringify([el.type, slot(el.name, mode)]) + ':'
const draftKey = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, mode: string) =>
  el.name === entryField.title
    ? titleSlot(mode, el.required)
    : checkable(el)
      ? checkGroup(el, mode) + el.value
      : slot(el.name, mode)

export function keepDraft(form: HTMLFormElement, draft: Draft, mode: string) {
  const found: Draft = new Map()
  const radioGroups = new Set<string>()
  for (const el of draftFields(form)) {
    const key = draftKey(el, mode)
    if (checkable(el) && el.type === 'radio') radioGroups.add(checkGroup(el, mode))
    found.set(key, [...(found.get(key) ?? []), checkable(el) ? el.checked : el.value])
  }
  // A radio group represents one current selection. Earlier choices no longer
  // visible in this snapshot cannot compete with the newly selected value.
  for (const group of radioGroups) {
    for (const key of draft.keys()) if (key.startsWith(group)) draft.delete(key)
  }
  for (const [key, values] of found) draft.set(key, values)
}
export function fillDraft(form: HTMLFormElement, draft: Draft, mode: string) {
  const seen = new Map<string, number>()
  for (const el of draftFields(form)) {
    const key = draftKey(el, mode),
      i = seen.get(key) ?? 0,
      value = draft.get(key)?.[i]
    seen.set(key, i + 1)
    if (checkable(el)) {
      if (typeof value === 'boolean') el.checked = value
    } else if (
      typeof value === 'string' &&
      el.value !== value &&
      (!(el instanceof HTMLSelectElement) || Array.from(el.options).some((o) => o.value === value))
    )
      el.value = value
  }
}
export const rowDraft = (form: HTMLFormElement, account: EntryField, amount: EntryField): RowDraft[] => {
  const f = new FormData(form),
    amounts = f.getAll(amount).map(String)
  return f.getAll(account).map((a, i) => ({ account: String(a), amount: amounts[i] ?? '' }))
}
