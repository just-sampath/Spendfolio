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

// Accounts and document buckets do not change when the selected month does.
function workspaceRecords(ledger: Ledger) {
  return ledger.snapshot('workspace-records', async () => {
    const [
      accounts,
      catalog,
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
    return {
      accounts,
      catalog,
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
      deletions: deletions
        .filter((d) => !d.restored)
        .sort((a, b) => b.day.localeCompare(a.day) || a.entry.localeCompare(b.entry)),
    }
  })
}

export async function loadWorkspace(ledger: Ledger, month: string): Promise<Workspace> {
  // The outer revision check still pins records, rows and rollups to one snapshot.
  return ledger.snapshot('workspace:' + month, async () => {
    const [records, recent, months] = await Promise.all([
      workspaceRecords(ledger),
      queryEvents(ledger, { from: month + '-01', through: monthEnd(month) }, undefined, 10),
      monthRolls(ledger, trailingSixMonths(month)),
    ])
    return arrange({ ...records, recent: recent.items, months })
  })
}
