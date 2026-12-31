import { holdsUnbilled } from '../../../domain/cards/card-emi'
import { live } from '../../../domain/statements/statements'
import type { Account } from '../../../domain/core/model'
import type { Workspace } from './types'

interface Named {
  id: string
  name: string
}
/** Alphabetical, ignoring case, with "Card 2" before "Card 10". */
export const byName = (a: Named, b: Named) =>
  a.name.localeCompare(b.name, 'en-IN', { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id)
/** Records are stored in no useful order. Every list and picker reads them from
 * here, so an item keeps its place after an edit. Withdrawn bills and cancelled
 * quotes stay in the book for its history and are left out of the screens. */
export function arrange(w: Workspace): Workspace {
  const category = new Map(w.catalog.categories.map((c, i) => [c.id, i]))
  const rank = (id: string) => (id === 'all' ? -1 : (category.get(id) ?? category.size))
  return {
    ...w,
    accounts: w.accounts.toSorted(byName),
    statements: w.statements.filter(live).sort((a, b) => b.close.localeCompare(a.close) || byName(a, b)),
    rewards: w.rewards.toSorted((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    rewardPrograms: w.rewardPrograms.toSorted(byName),
    plans: w.plans
      .filter((p) => !p.cancelled)
      .sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)) || byName(a, b)),
    projects: w.projects.toSorted(
      (a, b) =>
        Number(a.status === 'complete') - Number(b.status === 'complete') ||
        b.start.localeCompare(a.start) ||
        byName(a, b),
    ),
    holdings: w.holdings.toSorted((a, b) => (a.next ?? '9').localeCompare(b.next ?? '9') || byName(a, b)),
    subscriptions: w.subscriptions.toSorted((a, b) => a.next.localeCompare(b.next) || byName(a, b)),
    reserves: w.reserves.toSorted(byName),
    budgets: w.budgets.toSorted(
      (a, b) => b.month.localeCompare(a.month) || rank(a.category) - rank(b.category) || a.id.localeCompare(b.id),
    ),
    templates: w.templates.toSorted(byName),
  }
}
/** Accounts a person can pay from or adjust. An unbilled EMI balance belongs to
 * the bank: only its own conversion, instalment and closure postings move it. */
export const ownAccounts = (data: Pick<Workspace, 'accounts'>): Account[] =>
  data.accounts.filter((account) => !holdsUnbilled(account.id))
