import { principalLeft, remainingBill, sum } from './math'
import { balanceAt } from './ledger/rollup'
import { billTotals } from './statements'
import { movedIssuerCharges, placedClosingLedger, placedMovements, sourcePlacements } from './statement-attribution'
import type { Reader, Plan, Account, Statement } from './model'

export async function closingBalances(
  reader: Reader,
  months: string[],
  card: Account | undefined,
  bills: Statement[],
): Promise<Record<string, number>> {
  const liveBills = bills.slice(0, 8) // bounded live recalculation; historical snapshots remain preserved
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
  return { owed: now, unbilled, percent: use }
}
export const latestBillLeft = (bills: Statement[], card: string) =>
  remainingBill(
    bills.filter((b) => b.card === card).toSorted((a, b) => b.close.localeCompare(a.close))[0] ??
      ({ total: 0, paid: 0 } as (typeof bills)[number]),
  )
