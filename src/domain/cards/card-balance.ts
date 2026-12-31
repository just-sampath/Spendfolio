import { principalLeft, remainingBill, sum } from '../core/math'
import { balanceAt } from '../ledger/rollup'
import { billTotals } from '../statements/statements'
import {
  movedIssuerCharges,
  placedClosingLedger,
  placedMovements,
  sourcePlacements,
} from '../statements/statement-attribution'
import type { Reader, Plan, Account, Statement } from '../core/model'

/** Only recent recorded statements get live closing recalculation. Older
 * statements retain their separately recorded historical evidence. */
export const liveStatementBills = (bills: readonly Statement[]) => bills.slice(0, 8)

/** The displayed settlement includes both paid cash and applied issuer credit. */
export function settlementPercent(bill: Pick<Statement, 'total' | 'paid' | 'creditApplied'>) {
  return bill.total ? Math.min(100, (sum([bill.paid, bill.creditApplied ?? 0]) / bill.total) * 100) : 100
}

export async function closingBalances(
  reader: Reader,
  months: string[],
  card: Account | undefined,
  bills: Statement[],
): Promise<Record<string, number>> {
  const liveBills = liveStatementBills(bills)
  if (!card || !liveBills.length) return {}
  const known = new Map(bills.map((statement) => [statement.id, statement]))
  const [{ placement }, oldMoved] = await Promise.all([
    sourcePlacements(reader, card.id),
    movedIssuerCharges(reader, card.id, known, liveBills[0].close, liveBills.at(-1)!.close),
  ])
  const closingRows = await Promise.all(
    liveBills.map(async (statement) => {
      const [raw, moves] = await Promise.all([
        balanceAt(reader, months, card.id, statement.close),
        placedMovements(reader, card.id, placement, statement.start, statement.close),
      ])
      const scoped = [...new Map([...oldMoved, ...moves].map((entry) => [entry.id, entry])).values()]
      return [
        statement.id,
        placedClosingLedger(raw, billTotals(statement, scoped), statement, scoped, known, placement),
      ] as const
    }),
  )
  return Object.fromEntries(closingRows)
}
export function cardUse(card: Account | undefined, plans: Plan[]) {
  const now = Math.max(0, -(card?.balance ?? 0)),
    limit = card?.limit ?? 0
  const unbilled = sum(plans.filter((x) => x.debt === card?.id && x.cardTerms && x.emiAccount).map(principalLeft))
  const use = limit ? Math.round(((now + unbilled) / limit) * 100) : 0
  return { owed: now, unbilled, limit, available: Math.max(0, limit - now - unbilled), percent: use }
}
export const latestBillLeft = (bills: Statement[], card: string) =>
  remainingBill(
    bills.filter((b) => b.card === card).toSorted((a, b) => b.close.localeCompare(a.close))[0] ??
      ({ total: 0, paid: 0 } as (typeof bills)[number]),
  )
