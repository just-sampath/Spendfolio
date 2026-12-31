import type { Entry, EventKind, Id, Paise, Statement } from '../core/model'
import { roundingAccepted, statementDifference, sum } from '../core/math'

/** What a bill has received, worked out from the journal alone. Saving, editing
 * and restoring a statement all use this one calculation, so they cannot differ.
 * `after` is every payment dated after the close, `sameDay` every closing-day
 * payment confirmed as made once the bill had closed. */
export const statementPaid = (total: Paise, credit: Paise, after: Paise, sameDay: Paise): Paise =>
  Math.max(0, Math.min(total - credit, sum([after, sameDay])))

/** A cancelling posting takes back exactly what its original added. */
export const baseKind = (e: Entry): EventKind => (e.kind === 'reversal' ? (e.reversalKind ?? 'reversal') : e.kind)
export const direction = (e: Entry): 1 | -1 => (e.kind === 'reversal' ? -1 : 1)
export const paymentKinds: readonly EventKind[] = ['card-payment', 'emi-payment']
export const isPayment = (e: Entry) => paymentKinds.includes(baseKind(e))
export const paidCard = (e: Entry): Id | undefined =>
  e.cardPaymentTo ?? e.legs.find((l) => !l.account.startsWith('@') && l.delta * direction(e) > 0)?.account
export const cardDelta = (e: Entry, card: Id): Paise =>
  sum(e.legs.filter((l) => l.account === card).map((l) => l.delta))

const charges: EventKind[] = ['purchase', 'emi-bill', 'emi-close']
const credits: EventKind[] = ['refund', 'cashback', 'reward-credit', 'emi-convert']
export const isCharge = (e: Entry) => charges.includes(baseKind(e))
export const canPostNextCycle = (kind: EventKind) => charges.includes(kind)
export const canCreditBill = (kind: EventKind) => credits.includes(kind)

export interface BillTotals {
  sameDayPayment: Paise
  sameDayCredit: Paise
  deferred: Paise
}
/** The parts of a bill that a date alone cannot decide. */
export function billTotals(
  s: Pick<Statement, 'id' | 'card' | 'start' | 'close'>,
  entries: readonly Entry[],
): BillTotals {
  let sameDayPayment = 0,
    sameDayCredit = 0,
    deferred = 0
  for (const e of entries) {
    if (e.day === s.close && isPayment(e) && e.statementAllocations?.some((a) => a.id === s.id))
      sameDayPayment = sum([sameDayPayment, cardDelta(e, s.card)])
    if (e.day === s.close && e.statementCredit?.id === s.id)
      sameDayCredit = sum([sameDayCredit, direction(e) * e.amount])
    if (e.day >= s.start && e.day <= s.close && e.nextCycle?.includes(s.card))
      deferred = sum([deferred, cardDelta(e, s.card)])
  }
  return { sameDayPayment, sameDayCredit, deferred }
}
/** The card balance the issuer saw at the close, given the balance by date. */
export const closingLedger = (balance: Paise, t: Partial<BillTotals>): Paise =>
  sum([balance, -(t.sameDayPayment ?? 0), -(t.sameDayCredit ?? 0), -(t.deferred ?? 0)])
export const live = (s: Statement) => !s.withdrawn

/** How a bill's total stands against the ledger balance it carries. */
export function closingCheck(s: Statement) {
  const difference = statementDifference(s)
  const status = roundingAccepted(s)
    ? ('rounded' as const)
    : difference === 0
      ? ('matches' as const)
      : s.rounding && Math.abs(difference) <= 100
        ? ('rounding-unposted' as const)
        : ('differs' as const)
  return { status, difference }
}
