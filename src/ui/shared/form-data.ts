import { must } from '../../domain/math'

/** What a form sent, and how many controls it drew under each name. FormData leaves out an unticked box, so there a lost control looks like an empty one. */
export interface SubmittedForm {
  data: FormData
  drawn: ReadonlyMap<string, number>
}
export function submittedForm(form: HTMLFormElement): SubmittedForm {
  const drawn = new Map<string, number>()
  // A switched off control sends nothing, so it counts as lost and never as blank or unticked.
  for (const control of Array.from(form.elements) as HTMLInputElement[])
    if (control.name && !control.matches(':disabled')) drawn.set(control.name, (drawn.get(control.name) ?? 0) + 1)
  return { data: new FormData(form), drawn }
}

const lost = 'A field is missing from this form. Nothing was saved; close the form and open it again.'
const mismatch = 'Some form fields do not match this action. Nothing was saved; review the form and try again.'

/** Whether this form asks for `field`, and with how many boxes if they share the name. It stops when
 * the form drew another number, so no box is lost and no answer on the screen is left out. */
export function asks(form: SubmittedForm, field: string, expected: boolean | number) {
  const drawn = form.drawn.get(field) ?? 0
  must(drawn >= Number(expected), lost)
  must(drawn <= Number(expected), mismatch)
  return Boolean(expected)
}

/** Everything one control sent. Stops when the form did not draw it. */
export function sentValues(form: SubmittedForm, field: string) {
  must(form.drawn.has(field), lost)
  return form.data.getAll(field)
}

/** One native field's value, not the first of multiple accidentally colliding controls. */
export function fieldText(form: SubmittedForm, field: string) {
  const values = sentValues(form, field)
  const value = values[0]
  must(
    values.length < 2 && (value === undefined || typeof value === 'string'),
    'A form field is invalid. Review it before saving.',
  )
  return value ?? ''
}

export function ticked(form: SubmittedForm, field: string) {
  const values = sentValues(form, field)
  must(values.length < 2, 'A form field is invalid. Review it before saving.')
  return values.length === 1
}

export function choice<T extends string>(form: SubmittedForm, field: string, allowed: readonly T[]): T {
  const text = fieldText(form, field)
  const found = allowed.find((option) => option === text)
  must(found !== undefined, 'Choose one of the listed options before saving.')
  return found
}

/** One value for each row. A form with no rows draws no such control, so check the row count too. */
export function textColumn(form: SubmittedForm, field: string) {
  return form.data.getAll(field).map((value) => {
    must(typeof value === 'string', 'A form row is invalid. Review it before saving.')
    return value
  })
}

/** A rendered row count distinguishes no rows from lost controls. */
export function hasFormRowCount(form: SubmittedForm, field: string, rows: number) {
  const count = fieldText(form, field).trim()
  return /^\d+$/.test(count) && Number(count) === rows
}

/** Reject unmapped data rather than passing a partial instruction to the journal.
 * Allowed columns/checkbox groups can have multiple values; other keys cannot. */
export function checkFormFields(
  form: SubmittedForm,
  allowed: readonly string[],
  repeated: readonly string[] = [],
  acceptsDynamic?: (field: string) => boolean,
) {
  const accepts = (field: string) => allowed.includes(field) || Boolean(acceptsDynamic?.(field))
  const seen = new Set<string>()
  for (const field of form.data.keys()) {
    must(accepts(field) && (!seen.has(field) || repeated.includes(field)), mismatch)
    seen.add(field)
  }
  for (const field of form.drawn.keys()) must(accepts(field), mismatch)
}
