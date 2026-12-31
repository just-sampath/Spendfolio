import type { Entry, Id, Reader, Rollup } from '../core/model'
import { addDays, LAST_DAY, sum } from '../core/math'
import { baseKind, cardDelta, direction, isPayment, paidCard } from '../statements/statements'
import { statementEmiUndoKinds } from './kinds'

const deltaAt = (map: Record<Id, number>, id: Id, delta: number) => {
  map[id] = sum([map[id] ?? 0, delta])
}

export function applyRollup(roll: Rollup, e: Entry): void {
  // A deleted entry and its cancelling posting are not counted at all.
  roll.entries += e.kind === 'reversal' && e.hidden ? -1 : 1
  for (const key of ['income', 'spend', 'cashback', 'refund', 'cashIn', 'cashOut'] as const)
    roll[key] = sum([roll[key], e[key]])
  if (baseKind(e) === 'reward-credit') roll.rewardCredits = sum([roll.rewardCredits ?? 0, direction(e) * e.amount])
  if (e.rewardUse && (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase')))
    roll.rewardSavings = sum([roll.rewardSavings ?? 0, e.kind === 'reversal' ? -e.rewardUse.value : e.rewardUse.value])
  if (e.category && e.spend) deltaAt(roll.categories, e.category, e.spend)
  if (e.spend) deltaAt(roll.days, e.day, e.spend)
  for (const l of e.legs) if (!l.account.startsWith('@')) deltaAt((roll.accounts[l.account] ??= {}), e.day, l.delta)
  if (isPayment(e)) {
    const debt = paidCard(e)
    if (debt) deltaAt(((roll.cardPayments ??= {})[debt] ??= {}), e.day, cardDelta(e, debt))
  }
  if (e.project) {
    const p = (roll.projects[e.project] ??= { gross: 0, own: 0, recovered: 0, refunded: 0, expected: 0 })
    if (e.kind === 'reversal' && e.reversalKind === 'purchase') {
      p.gross = sum([p.gross, -e.amount])
      p.expected = sum([p.expected, -(e.amount - e.own)])
    }
    if (e.kind === 'reversal' && e.reversalKind === 'refund') {
      p.refunded = sum([p.refunded, -e.amount])
      p.expected = sum([p.expected, e.amount - e.own])
    }
    if (e.kind === 'purchase') {
      p.gross = sum([p.gross, e.amount])
      p.expected = sum([p.expected, e.amount - e.own])
    }
    if (
      e.kind === 'emi-payment' ||
      e.kind === 'emi-bill' ||
      e.kind === 'emi-close' ||
      e.kind === 'emi-tax' ||
      e.kind === 'card-payment' ||
      (e.kind === 'reversal' && statementEmiUndoKinds.includes(baseKind(e)))
    ) {
      const friends = sum((e.shares ?? []).map((x) => x.amount))
      p.gross = sum([p.gross, e.spend])
      if (!e.projectSettlements?.length) p.recovered = sum([p.recovered, friends])
    }
    if (e.kind === 'refund') {
      p.refunded = sum([p.refunded, e.amount])
      p.expected = sum([p.expected, -(e.amount - e.own)])
    }
    if (!e.projectSettlements?.length && (e.kind === 'settle-in' || e.kind === 'settle-out'))
      p.recovered = sum([p.recovered, e.kind === 'settle-in' ? e.amount : -e.amount])
    p.own = sum([p.own, e.spend])
  }
  for (const allocation of e.projectSettlements ?? []) {
    const p = (roll.projects[allocation.project] ??= { gross: 0, own: 0, recovered: 0, refunded: 0, expected: 0 })
    p.recovered = sum([p.recovered, allocation.amount])
  }
}

async function accountDays(reader: Reader, months: string[], account: Id) {
  const rolls = await Promise.all(months.map((month) => reader.month(month)))
  return rolls.flatMap((roll) => Object.entries(roll?.accounts[account] ?? {}))
}

export async function balanceAt(reader: Reader, months: string[], account: Id, close: string) {
  const days = await accountDays(
    reader,
    months.filter((month) => month <= close.slice(0, 7)),
    account,
  )
  return sum(days.filter(([day]) => day <= close).map(([, delta]) => delta))
}

/** Leaves out an entry that was taken back on its own date, with the posting that
 * cancels it: neither moved the balance. Money that came back on another day did. */
function realMovements(entries: readonly Entry[]) {
  const days = new Map(entries.map((e) => [e.id, e.day]))
  return entries.filter((e) => days.get((e.kind === 'reversal' ? e.linked : e.voided?.by) ?? '') !== e.day)
}
export async function balanceAtOrAfterLastMovement(reader: Reader, months: string[], account: Id, date: string) {
  const days = await accountDays(reader, months, account)
  // The rollup keeps a date key even when several movements on that day net to zero.
  if (
    days.some(([day]) => day > date) &&
    realMovements(await reader.movements(account, addDays(date), LAST_DAY)).length
  )
    return undefined
  return sum(days.map(([, delta]) => delta))
}
