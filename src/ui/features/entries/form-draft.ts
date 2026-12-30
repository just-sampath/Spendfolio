import { entryField, fundingFields, shareFields } from './field-contract'
import type { EntryField } from './field-contract'
import type { RowDraft } from './form-fields'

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
/** What was typed so far, by field name. Rows and live choices keep their own. */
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
export const amountSlot = (mode: string) =>
  ['valuation', 'adjustment'].includes(mode) ? 'amount of ' + mode : entryField.amount
const slot = (name: string, mode: string) => (name === entryField.amount ? amountSlot(mode) : name)
export function keepDraft(form: HTMLFormElement, draft: Draft, mode: string) {
  const found: Draft = new Map()
  for (const el of draftFields(form)) {
    const name = slot(el.name, mode)
    found.set(name, [...(found.get(name) ?? []), checkable(el) ? el.checked : el.value])
  }
  for (const [name, values] of found) draft.set(name, values)
}
export function fillDraft(form: HTMLFormElement, draft: Draft, mode: string) {
  const seen = new Map<string, number>()
  for (const el of draftFields(form)) {
    const i = seen.get(el.name) ?? 0,
      value = draft.get(slot(el.name, mode))?.[i]
    seen.set(el.name, i + 1)
    if (value === undefined) continue
    if (checkable(el)) el.checked = Boolean(value)
    else if (
      el.value !== value &&
      (!(el instanceof HTMLSelectElement) || Array.from(el.options).some((o) => o.value === value))
    )
      el.value = String(value)
  }
}
export const rowDraft = (form: HTMLFormElement, account: EntryField, amount: EntryField): RowDraft[] => {
  const f = new FormData(form),
    amounts = f.getAll(amount).map(String)
  return f.getAll(account).map((a, i) => ({ account: String(a), amount: amounts[i] ?? '' }))
}
