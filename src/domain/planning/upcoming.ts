import { installmentDue, remainingBill } from '../core/math'
import { billTotal, expectedRow } from '../cards/card-emi'
import type { Account, Subscription, Plan, Statement, Holding } from '../core/model'

export function upcoming(
  {
    accounts,
    statements,
    subscriptions,
    plans,
    holdings,
  }: {
    accounts: Account[]
    statements: Statement[]
    subscriptions: Subscription[]
    plans: Plan[]
    holdings: Holding[]
  },
  day: string,
) {
  const latest = new Map<string, Statement>()
  for (const s of statements.filter((x) => x.close <= day)) {
    const old = latest.get(s.card)
    if (!old || old.close < s.close) latest.set(s.card, s)
  }
  return [
    ...[...latest.values()]
      .filter((s) => remainingBill(s) > 0)
      .map((s) => ({
        id: s.id,
        label: accounts.find((a) => a.id === s.card)?.name ?? 'Card statement',
        type: 'Card balance due',
        day: s.due,
        amount: remainingBill(s),
        route: 'cards' as const,
      })),
    ...subscriptions
      .filter((s) => s.status === 'active')
      .map((s) => ({
        id: s.id,
        label: s.name,
        type: 'Subscription renewal',
        day: s.next,
        amount: s.amount,
        route: 'subscriptions' as const,
      })),
    ...plans.flatMap((p) => {
      const row = p.closed ? undefined : p.installments.find((i) => (p.cardTerms ? !i.actual : installmentDue(i) > 0))
      return row
        ? [
            {
              id: p.id,
              label: p.name,
              type: p.cardTerms ? 'Upcoming card EMI' : 'Installment due',
              day: row.due,
              amount: p.cardTerms ? billTotal(expectedRow(row)) : installmentDue(row),
              route: 'plans' as const,
            },
          ]
        : []
    }),
    ...holdings.flatMap((h) =>
      h.next
        ? [
            {
              id: h.id,
              label: h.name,
              type: 'Holding schedule',
              day: h.next,
              amount: h.expected,
              route: 'holdings' as const,
            },
          ]
        : [],
    ),
  ].sort((a, b) => a.day.localeCompare(b.day) || a.label.localeCompare(b.label))
}

export const changeInPercent = (now: number | undefined, before: number | undefined) =>
  now !== undefined && before !== undefined && before > 0 ? Math.round(((now - before) / before) * 100) : null
