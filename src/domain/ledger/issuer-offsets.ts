import type { Entry, Day } from '../core/model'
import { sum } from '../core/math'

export type DatedIssuerCashback = Pick<Entry, 'day' | 'cashback'>

/** With issuer dates but no reliable time ordering, each day is tested as a
 * whole. Inserting an older debit must not leave a later day unfunded. */
export function issuerCashbackThroughDates(purchaseDay: Day, movements: readonly DatedIssuerCashback[]) {
  const dailyOffsets = new Map<Day, number>()
  for (const { day, cashback } of movements) {
    if (day < purchaseDay) return undefined
    dailyOffsets.set(day, sum([dailyOffsets.get(day) ?? 0, cashback]))
  }
  let received = 0
  for (const [, delta] of [...dailyOffsets].sort(([leftDay], [rightDay]) => leftDay.localeCompare(rightDay))) {
    received = sum([received, delta])
    if (received < 0) return undefined
  }
  return received
}
