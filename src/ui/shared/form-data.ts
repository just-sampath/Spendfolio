import { must } from '../../domain/math'

/** One native field's value, not the first of multiple accidentally colliding controls. */
export function fieldText(data: FormData, field: string) {
  const values = data.getAll(field)
  const value = values[0]
  must(
    values.length < 2 && (value === undefined || typeof value === 'string'),
    'A form field is invalid. Review it before saving.',
  )
  return value ?? ''
}

export function textColumn(data: FormData, field: string) {
  return data.getAll(field).map((value) => {
    must(typeof value === 'string', 'A form row is invalid. Review it before saving.')
    return value
  })
}

/** A rendered row count distinguishes no rows from lost controls. */
export function hasFormRowCount(data: FormData, field: string, rows: number) {
  const count = fieldText(data, field).trim()
  return /^\d+$/.test(count) && Number(count) === rows
}

/** Reject unmapped data rather than passing a partial instruction to the journal.
 * Allowed columns/checkbox groups can have multiple values; other keys cannot. */
export function checkFormFields(
  data: FormData,
  allowed: readonly string[],
  repeated: readonly string[] = [],
  acceptsDynamic?: (field: string) => boolean,
) {
  const seen = new Set<string>()
  for (const field of data.keys()) {
    must(
      (allowed.includes(field) || acceptsDynamic?.(field)) && (!seen.has(field) || repeated.includes(field)),
      'Some form fields do not match this action. Nothing was saved; review the form and try again.',
    )
    seen.add(field)
  }
}
