import type { Account, Entry, Obligation, Rollup } from '../../domain/core/model'
import { baseKind, direction } from '../../domain/statements/statements'
import { liquidKinds } from '../../domain/core/model'
import { allocate, sum } from '../../domain/core/math'
import type { Ledger } from '../core/repository'
import type { Filters } from '../core/queries'

/** What a report can leave out. Cash flow and loan contributions are never narrowed by it. */
export type ReportMeasure = 'income' | 'spend' | 'reimbursements'
export interface ReportRollup extends Rollup {
  reimbursements?: number
  loanContributions?: number
  /** Income minus personal spending. Reimbursements are not a second discount. */
  net?: number
}
export const allMeasures: ReportMeasure[] = ['income', 'spend', 'reimbursements']

export function selectedAccounts(f: Filters): string[] {
  return f.accounts?.length ? [...new Set(f.accounts)] : f.account ? [f.account] : []
}
export function matchesAccounts(e: Entry, f: Filters): boolean {
  const ids = selectedAccounts(f)
  return !ids.length || e.legs.some((l) => ids.includes(l.account))
}

/** Allocate the exact whole transaction measure once across actual funding/receiving
 * sources. Summing all disjoint account reports reproduces the total, including
 * rounding remainders; selecting several accounts never repeats the entry. */
export function attributable(
  value: number,
  e: Entry,
  ids: Set<string>,
  direction: 'in' | 'out',
  accounts: Map<string, Account>,
): number {
  if (!ids.size || !value) return value
  const eligible = e.legs.filter((l) => accounts.has(l.account) && (direction === 'in' ? l.delta > 0 : l.delta < 0))
  if (!eligible.length) return 0
  const parts = allocate(
    Math.abs(value),
    eligible.map((l) => ({ id: l.account, weight: Math.abs(l.delta) })),
  )
  return Math.sign(value) * sum([...parts].filter(([id]) => ids.has(id)).map(([, n]) => n))
}

/** Adds one posting that counts to a report. Entries taken back on their own date
 * never reach it, so a reversal here is money that moved back on a later day. */
export async function makeReportProjection(book: Ledger, f: Filters) {
  const accounts = new Map((await book.list<Account>('account')).map((x) => [x.id, x]))
  const ids = new Set(selectedAccounts(f))
  const measures = new Set(f.measures ?? allMeasures)
  const obligationCache = new Map<string, Obligation | undefined>()
  const reimbursement = async (e: Entry) => {
    const kind = baseKind(e)
    if (!['settle-in', 'card-payment', 'emi-payment'].includes(kind)) return 0
    if (!e.allocations?.length)
      return e.kind === 'settle-in' && e.linked && (await book.entry(e.linked))?.kind === 'purchase' ? e.amount : 0
    let received = 0
    for (const row of e.allocations) {
      if (row.amount * direction(e) <= 0) continue
      if (!obligationCache.has(row.obligation)) {
        if (obligationCache.size >= 1024) obligationCache.clear()
        obligationCache.set(row.obligation, await book.document<Obligation>(row.obligation))
      }
      if (obligationCache.get(row.obligation)?.kind === 'share') received = sum([received, row.amount])
    }
    return received
  }
  return async (roll: ReportRollup, e: Entry) => {
    const kind = e.kind === 'reversal' ? e.reversalKind : e.kind
    const reversed = e.kind === 'reversal'
    // No measure stands for these, so they count every entry whatever is chosen.
    const cash = ids.size
      ? e.cashIn || e.cashOut || kind === 'transfer'
        ? sum(
            e.legs
              .filter((l) => ids.has(l.account) && liquidKinds.includes(accounts.get(l.account)?.kind ?? 'person'))
              .map((l) => l.delta),
          )
        : 0
      : e.cashIn - e.cashOut
    roll.cashIn = sum([roll.cashIn, Math.max(0, cash)])
    roll.cashOut = sum([roll.cashOut, Math.max(0, -cash)])
    if (e.kind === 'loan-contribution')
      roll.loanContributions = sum([roll.loanContributions ?? 0, attributable(e.amount, e, ids, 'in', accounts)])
    const spend = e.spend ? attributable(e.spend, e, ids, (kind === 'refund') !== reversed ? 'in' : 'out', accounts) : 0
    const refund = attributable(e.refund, e, ids, reversed ? 'out' : 'in', accounts)
    const cashback = attributable(e.cashback, e, ids, e.cashback < 0 ? 'out' : 'in', accounts)
    const savings =
      e.rewardUse && kind === 'purchase'
        ? attributable((reversed ? -1 : 1) * e.rewardUse.value, e, ids, reversed ? 'in' : 'out', accounts)
        : 0
    const credit = e.kind === 'reward-credit' ? attributable(e.amount, e, ids, 'in', accounts) : 0
    const incoming = attributable(e.income, e, ids, reversed ? 'out' : 'in', accounts)
    const recovered = attributable(await reimbursement(e), e, ids, reversed ? 'out' : 'in', accounts)
    const matches =
      measures.size === allMeasures.length ||
      (measures.has('income') && incoming !== 0) ||
      (measures.has('spend') && [spend, refund, cashback, savings, credit].some((amount) => amount !== 0)) ||
      (measures.has('reimbursements') && recovered !== 0)
    if (matches) roll.entries++
    if (measures.has('income')) roll.income = sum([roll.income, incoming])
    if (measures.has('spend')) {
      roll.spend = sum([roll.spend, spend])
      if (e.category && spend) roll.categories[e.category] = sum([roll.categories[e.category] ?? 0, spend])
      if (spend) roll.days[e.day] = sum([roll.days[e.day] ?? 0, spend])
      roll.refund = sum([roll.refund, refund])
      roll.cashback = sum([roll.cashback, cashback])
      roll.rewardSavings = sum([roll.rewardSavings ?? 0, savings])
      roll.rewardCredits = sum([roll.rewardCredits ?? 0, credit])
    }
    if (measures.has('reimbursements')) roll.reimbursements = sum([roll.reimbursements ?? 0, recovered])
    roll.net = sum([roll.income, -roll.spend])
  }
}

/** A month whose figures were not narrowed is stored without a net. */
const monthNet = (roll: ReportRollup) => roll.net ?? sum([roll.income, -roll.spend])
/** The figures for a whole period, each added across its months. */
export function reportTotals(rolls: ReportRollup[]) {
  return {
    income: sum(rolls.map((r) => r.income)),
    spend: sum(rolls.map((r) => r.spend)),
    cashback: sum(rolls.map((r) => r.cashback)),
    refund: sum(rolls.map((r) => r.refund)),
    reimbursements: sum(rolls.map((r) => r.reimbursements ?? 0)),
    net: sum(rolls.map(monthNet)),
    loanContributions: sum(rolls.map((r) => r.loanContributions ?? 0)),
    cashIn: sum(rolls.map((r) => r.cashIn)),
    cashOut: sum(rolls.map((r) => r.cashOut)),
    cashFlow: sum(rolls.map((r) => r.cashIn - r.cashOut)),
    rewardSavings: sum(rolls.map((r) => r.rewardSavings ?? 0)),
    rewardCredits: sum(rolls.map((r) => r.rewardCredits ?? 0)),
  }
}

export type ReportTotals = ReturnType<typeof reportTotals>
const counts: Record<keyof ReportTotals, readonly ReportMeasure[]> = {
  income: ['income'],
  spend: ['spend'],
  cashback: ['spend'],
  refund: ['spend'],
  rewardSavings: ['spend'],
  rewardCredits: ['spend'],
  reimbursements: ['reimbursements'],
  net: ['income', 'spend'],
  loanContributions: [],
  cashIn: [],
  cashOut: [],
  cashFlow: [],
}
/** Whether a report has a figure. One that was left out is not zero, so it is not shown or exported. */
export const reportHas = (figure: keyof ReportTotals, measures: readonly ReportMeasure[]) =>
  counts[figure].every((measure) => measures.includes(measure))

const columns: [title: string, figure: keyof ReportTotals, value: (roll: ReportRollup) => number][] = [
  ['Income', 'income', (r) => r.income],
  ['Personal spending', 'spend', (r) => r.spend],
  ['Reimbursements', 'reimbursements', (r) => r.reimbursements ?? 0],
  ['Earmarked loan contributions (not income)', 'loanContributions', (r) => r.loanContributions ?? 0],
  ['Net income less personal spending', 'net', monthNet],
  ['Cashback', 'cashback', (r) => r.cashback],
  ['Refunds', 'refund', (r) => r.refund],
  ['Cash in', 'cashIn', (r) => r.cashIn],
  ['Cash out', 'cashOut', (r) => r.cashOut],
  ['Net liquid cash flow', 'cashFlow', (r) => r.cashIn - r.cashOut],
  ['Checkout reward savings', 'rewardSavings', (r) => r.rewardSavings ?? 0],
  ['Issuer reward credit', 'rewardCredits', (r) => r.rewardCredits ?? 0],
]
/** The exported file: one row for each month, in rupees. */
export function reportCsv(rolls: ReportRollup[], measures: readonly ReportMeasure[]) {
  const kept = columns.filter(([, figure]) => reportHas(figure, measures))
  return [
    ['Month', ...kept.map(([title]) => title + ' INR')].join(','),
    ...rolls.map((r) => [r.month, ...kept.map(([, , value]) => (value(r) / 100).toFixed(2))].join(',')),
  ].join('\n')
}
