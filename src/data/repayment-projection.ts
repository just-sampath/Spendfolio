import type { Day, Entry, Id, Paise, Rollup, Statement } from '../domain/model'
import { canonical, must, sum } from '../domain/math'
import { cardDelta, isPayment, live, paidCard, statementPaid } from '../domain/statements'
import {
  movedIssuerCharges,
  placedClosingLedger,
  placedMovements,
  sourcePlacements,
} from '../domain/statement-attribution'
import type { Ledger, Write } from './repository'
import { term } from './references'

type Payments = NonNullable<Rollup['cardPayments']>
const paymentKinds = ['card-payment', 'emi-payment', 'reversal'] as const

async function* entriesOf(book: Ledger, month: string, kind: Entry['kind'], check: () => void) {
  let cursor: string | undefined
  do {
    check()
    const page = await book.page(month, 128, cursor, term('kind', kind))
    yield* page.items
    cursor = page.next
  } while (cursor)
}

/** Upgrade the installed book, not its source journal. Older direct EMIs booked
 * the correct signed account legs but used the gross funding for bill payments
 * and their monthly index. Rebuild that index from the card leg and recalculate
 * affected live bills, leaving all journal rows and commands exactly as saved. */
export async function rebuildRepaymentProjections(book: Ledger, legacy: boolean, check: () => void): Promise<Write[]> {
  const { months } = await book.book(),
    debts = new Set<Id>()
  // Ordinary books don't need a second journal pass or new encrypted rows.
  for (const month of months)
    for await (const e of entriesOf(book, month, 'emi-payment', check)) {
      const debt = paidCard(e)
      if (debt && e.amount !== cardDelta(e, debt)) debts.add(debt)
    }
  if (!debts.size) return []

  const bills = new Map((await book.list<Statement>('statement')).map((s) => [s.id, s]))
  const active = [...bills.values()].filter((s) => live(s) && debts.has(s.card))
  const afterByDebt = new Map<Id, Map<Day, Paise>>(),
    sameDay = new Map<Id, Paise>()
  const summaries: Rollup[] = [],
    writes: Write[] = []
  for (const month of months) {
    check()
    const old = await book.month(month)
    must(old, 'A repayment month is missing its local summary. Nothing was changed.')
    summaries.push(old)
    // A stored payment to any affected debt is enough to scan this month. The
    // old and new writers both make an index row even for fee-only repayments.
    if (!Object.keys(old.cardPayments ?? {}).some((debt) => debts.has(debt))) continue
    const payments: Payments = Object.fromEntries(
      Object.entries(old.cardPayments ?? {}).filter(([debt]) => !debts.has(debt)),
    )
    for (const kind of paymentKinds)
      for await (const e of entriesOf(book, month, kind, check)) {
        if (!isPayment(e)) continue
        const debt = paidCard(e)
        if (!debt || !debts.has(debt)) continue
        const amount = cardDelta(e, debt),
          days = (payments[debt] ??= {})
        days[e.day] = sum([days[e.day] ?? 0, amount])
        const ids =
          e.statementAllocations?.map((x) => x.id) ??
          (legacy && e.kind !== 'reversal' && e.statement ? [e.statement] : [])
        for (const id of ids) {
          const s = bills.get(id)
          if (s && s.card === debt && s.close === e.day && live(s)) sameDay.set(id, sum([sameDay.get(id) ?? 0, amount]))
        }
      }
    for (const [debt, days] of Object.entries(payments))
      if (debts.has(debt)) {
        const byDay = afterByDebt.get(debt) ?? new Map<Day, Paise>()
        for (const [day, amount] of Object.entries(days)) byDay.set(day, amount)
        afterByDebt.set(debt, byDay)
      }
    if (canonical(payments) !== canonical(old.cardPayments))
      writes.push({ store: 'months', id: month, value: { ...old, cardPayments: payments } })
  }
  const placementsByCard = new Map<Id, Awaited<ReturnType<typeof sourcePlacements>>>()
  for (const s of active) {
    check()
    const onClose = sameDay.get(s.id) ?? 0,
      after = sum([...(afterByDebt.get(s.card) ?? [])].filter(([day]) => day > s.close).map(([, value]) => value))
    const paid = statementPaid(s.total, s.creditApplied ?? 0, after, onClose),
      sameDayChanged = onClose !== (s.sameDayPayment ?? 0)
    if (paid === s.paid && !sameDayChanged) continue
    const next: Statement = { ...s, paid, sameDayPayment: onClose || undefined }
    if (sameDayChanged) {
      const raw = sum(
        summaries.flatMap((r) =>
          Object.entries(r.accounts[s.card] ?? {})
            .filter(([day]) => day <= s.close)
            .map(([, amount]) => amount),
        ),
      )
      const index = placementsByCard.get(s.card) ?? (await sourcePlacements(book, s.card))
      placementsByCard.set(s.card, index)
      const near = await placedMovements(book, s.card, index.placement, s.start, s.close)
      const earlier = await movedIssuerCharges(book, s.card, bills, s.close, s.close)
      next.ledger = placedClosingLedger(
        raw,
        { ...next, sameDayPayment: onClose },
        s,
        new Map([...near, ...earlier].map((e) => [e.id, e])).values(),
        bills,
        index.placement,
      )
    }
    writes.push({ store: 'documents', id: s.id, bucket: s.type, value: next })
  }
  return writes
}
