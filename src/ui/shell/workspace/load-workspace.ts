import type {
  Budget,
  Deletion,
  Holding,
  Plan,
  Project,
  Reserve,
  Rewards,
  RewardProgram,
  Statement,
  Subscription,
  Template,
} from '../../../domain/core/model'
import { monthEnd, trailingSixMonths } from '../../../domain/core/math'
import { monthRolls, queryEvents } from '../../../data/core/queries'
import { Ledger } from '../../../data/core/repository'
import { arrange } from '../../shared/core/arrange'
import type { Workspace } from '../../shared/core/types'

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
      deletions: deletions
        .filter((d) => !d.restored)
        .sort((a, b) => b.day.localeCompare(a.day) || a.entry.localeCompare(b.entry)),
    })
  })
}
