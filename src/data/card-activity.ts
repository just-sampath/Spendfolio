import type { Account, Day, Entry, Id, Statement } from '../domain/model'
import { addMonths, monthEnd, validMonth } from '../domain/math'
import { isPayment, live } from '../domain/statements'
import { explicitChargeId, inferredAfterClose, placementFor } from '../domain/statement-attribution'
import type { PlacementIndex } from '../domain/statement-attribution'
import type { Filters } from './queries'

/** A recorded cycle preserves explicit after-close issuer allocations, even when
 * the transaction and the closing date coincide, and charges that the user
 * confirmed on the following bill. Calendar views use dates alone. */
export type CycleBill = Pick<Statement, 'id' | 'start' | 'close' | 'closingDayNextBill'>
export type MovementCycle = {
  card: Id
  start?: Day
  carriedFrom?: Day
  after?: CycleBill
  closing?: CycleBill
  recorded?: Id[]
}
export function afterClose(e: Entry, s: CycleBill | undefined) {
  return Boolean(
    s &&
    e.day === s.close &&
    (e.statementCredit?.id === s.id ||
      e.statementAllocations?.some((a) => a.id === s.id) ||
      (!e.statementAllocations && ['card-payment', 'emi-payment'].includes(e.kind) && e.statement === s.id)),
  )
}
/** Whether a later closing date takes this payment or credit off the bill. It is
 * then dated before the close, so the issuer's total already includes it. */
export const offBill = (e: Entry, s: CycleBill, closing: Day) =>
  e.kind !== 'reversal' &&
  e.day < closing &&
  (e.statementCredit?.id === s.id ||
    (isPayment(e) &&
      (e.day > s.close || (e.day === s.close && Boolean(e.statementAllocations?.some((a) => a.id === s.id))))))
export const onNextBill = (e: Entry, card: Id) => Boolean(e.nextCycle?.includes(card))
export function inMovementCycle(e: Entry, cycle: MovementCycle | undefined, placements?: PlacementIndex) {
  if (!cycle) return true
  const slot = placements && placementFor(e, placements)
  if (slot)
    return cycle.closing
      ? slot.close === cycle.closing.close && slot.start === cycle.closing.start
      : !cycle.after || slot.close > cycle.after.close
  // A confirmed charge belongs to its recorded issuer bill, even when its
  // date predates that bill by several missing cycles. Do not infer this from
  // the next-cycle flag alone, or show the same charge in the unbilled view.
  const explicit = explicitChargeId(e)
  if (
    explicit &&
    (cycle.recorded?.includes(explicit) || explicit === cycle.closing?.id || explicit === cycle.after?.id)
  )
    return explicit === cycle.closing?.id && e.day <= cycle.closing.close
  const earlier = Boolean(cycle.start && e.day < cycle.start)
  // The charge keeps its own date, and belongs to the cycle after that date's.
  if (onNextBill(e, cycle.card))
    return earlier ? Boolean(cycle.carriedFrom && e.day >= cycle.carriedFrom) : !cycle.closing
  if (
    afterClose(e, cycle.closing) ||
    (cycle.closing?.closingDayNextBill && e.day === cycle.closing.close && inferredAfterClose(e))
  )
    return false
  return earlier
    ? afterClose(e, cycle.after) ||
        Boolean(cycle.after?.closingDayNextBill && e.day === cycle.after.close && inferredAfterClose(e))
    : true
}
const nextDay = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
const bounds = (s: Statement | undefined): CycleBill | undefined =>
  s && { id: s.id, start: s.start, close: s.close, closingDayNextBill: s.closingDayNextBill }
export function cardMovementSelection(
  card: string,
  bills: readonly Statement[],
  choice: string,
  calendar: string,
  today: string,
): { filters: Filters; movementCycle?: MovementCycle } {
  const newest = bills.filter((s) => s.card === card && live(s)).toSorted((a, b) => b.close.localeCompare(a.close)),
    latest = newest[0],
    recorded = newest.map((s) => s.id)
  if (choice === 'calendar') {
    validMonth(calendar)
    return { filters: { account: card, from: calendar + '-01', through: monthEnd(calendar) } }
  }
  const select = (cycle: MovementCycle, through: string) => ({
    filters: { account: card, from: cycle.carriedFrom, through, cycle },
    movementCycle: cycle,
  })
  const statement = newest.find((s) => s.id === choice)
  if (statement) {
    // Only an adjacent immediately preceding cycle can contribute closing-day
    // after-close movements. Do not invent dates for a missing statement period.
    const before = newest.find((s) => s.close < statement.start),
      previous = before && nextDay(before.close) === statement.start ? before : undefined
    return select(
      {
        card,
        start: statement.start,
        carriedFrom: previous?.start ?? statement.start,
        after: bounds(previous),
        closing: bounds(statement),
        recorded,
      },
      statement.close,
    )
  }
  if (choice === 'unbilled' && latest)
    return select(
      { card, start: nextDay(latest.close), carriedFrom: latest.start, after: bounds(latest), recorded },
      today,
    )
  return { filters: { account: card } }
}
/** Banks often post a charge from a cycle's last days on the following bill.
 * True while the date is that close to a recorded or typical closing day. */
export function nearClose(
  card: Pick<Account, 'id' | 'cycleDay'>,
  bills: readonly Pick<Statement, 'card' | 'start' | 'close'>[],
  day: Day,
) {
  const left = (close: Day) => (Date.parse(close) - Date.parse(day)) / 86_400_000
  if (bills.some((s) => s.card === card.id && s.start <= day && day <= s.close && left(s.close) <= 3)) return true
  if (!card.cycleDay) return false
  const end = monthEnd(day.slice(0, 7)),
    close = day.slice(0, 8) + String(Math.min(card.cycleDay, Number(end.slice(8)))).padStart(2, '0')
  const next = close >= day ? close : addMonths(close, 1, card.cycleDay)
  return left(next) <= 3
}
