import { dayInRange } from '../../../domain/core/math'

export function errorText(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'This browser is out of storage. Nothing was saved. Make room and retry the same entry.'
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was saved.'
}
/** What is wrong with the two ends of a date range. Either end may be blank. */
export function rangeProblem({ from, through }: { from: string; through: string }) {
  if ([from, through].some((date) => date && !dayInRange(date))) return 'Choose a valid date.'
  if (from && through && from > through) return 'Through must be on or after From.'
  return undefined
}
