import type {
  Budget,
  Deletion,
  Holding,
  Plan,
  Project,
  Reserve,
  Reversed,
  Rewards,
  RewardProgram,
  Statement,
  Subscription,
  Template,
} from '../../domain/model'
import { monthEnd, trailingSixMonths } from '../../domain/math'
import { monthRolls, queryEvents } from '../../data/queries'
import { Ledger } from '../../data/repository'
import { arrange } from '../shared/arrange'
import type { Workspace } from '../shared/types'

export async function loadWorkspace(ledger: Ledger, month: string): Promise<Workspace> {
  return ledger.snapshot('workspace:' + month, async () => {
    const [
      accounts,
      catalog,
      recent,
      statements,
      rewards,
      rewardPrograms,
      plans,
      projects,
      holdings,
      subscriptions,
      reserves,
      budgets,
      templates,
      reversed,
      deletions,
    ] = await Promise.all([
      ledger.accounts(),
      ledger.book(),
      queryEvents(ledger, { from: month + '-01', through: monthEnd(month) }),
      ledger.list<Statement>('statement'),
      ledger.list<Rewards>('reward'),
      ledger.list<RewardProgram>('reward-program'),
      ledger.list<Plan>('plan'),
      ledger.list<Project>('project'),
      ledger.list<Holding>('holding'),
      ledger.list<Subscription>('subscription'),
      ledger.list<Reserve>('reserve'),
      ledger.list<Budget>('budget'),
      ledger.list<Template>('template'),
      ledger.list<Reversed>('reversed'),
      ledger.list<Deletion>('deletion'),
    ])
    const months = await monthRolls(ledger, trailingSixMonths(month))
    return arrange({
      accounts,
      catalog,
      recent: recent.items.slice(0, 10),
      statements,
      rewards,
      rewardPrograms,
      plans,
      projects,
      holdings,
      subscriptions,
      reserves,
      budgets,
      templates,
      months,
      voided: new Map(
        reversed.map((r) => [r.id.slice('reversed:'.length), r.by.endsWith(':reversal') ? 'corrected' : 'reversed']),
      ),
      deletions: deletions
        .filter((d) => !d.restored)
        .sort((a, b) => b.day.localeCompare(a.day) || a.entry.localeCompare(b.entry)),
    })
  })
}
