import type { Account, Entry, Id, Statement } from '../core/model'
import { remainingBill } from '../core/math'
import { canCreditBill, canPostNextCycle, cardDelta, isPayment, paidCard } from './statements'
export const onNextBill = (e: Entry, card: Id) => Boolean(e.nextCycle?.includes(card))

export function billPosition(entry: Entry, accounts: Account[], statements: Statement[]) {
  const account = (id: string) => accounts.find((a) => a.id === id),
    bills = (card: string) => statements.filter((s) => s.card === card)
  if (isPayment(entry)) {
    const card = paidCard(entry),
      closing = card && account(card)?.kind === 'card' ? bills(card).find((s) => s.close === entry.day) : undefined
    if (closing) {
      const counted = entry.statementAllocations?.some((a) => a.id === closing.id)
      return { kind: 'payment' as const, closing, counted }
    }
  } else if (canCreditBill(entry.kind)) {
    const card = entry.legs.find((l) => l.delta > 0 && account(l.account)?.kind === 'card')?.account
    if (card) {
      const current = statements.find((s) => s.id === entry.statementCredit?.id),
        open = bills(card).filter((s) => s.close <= entry.day && remainingBill(s) > 0)
      return { kind: 'credit' as const, current, open }
    }
  } else if (canPostNextCycle(entry.kind)) {
    const cards = entry.legs
      .filter((l) => account(l.account)?.kind === 'card' && cardDelta(entry, l.account) < 0)
      .map((l) => l.account)

    return {
      kind: 'charge' as const,
      charges: cards.map((card) => {
        const moved = onNextBill(entry, card),
          name = account(card)!.name

        const nextCycle = moved ? entry.nextCycle!.filter((x) => x !== card) : [...(entry.nextCycle ?? []), card]
        if (entry.kind === 'purchase') return { card, name, moved, nextCycle }
        const current = statements.find((s) => s.id === entry.statement)
        const covering = moved
          ? bills(card)
              .filter((s) => s.start > entry.day)
              .at(-1)
          : bills(card).find((s) => s.start <= entry.day && entry.day <= s.close)
        return { card, name, moved, nextCycle, link: { current, covering } }
      }),
    }
  }
}
