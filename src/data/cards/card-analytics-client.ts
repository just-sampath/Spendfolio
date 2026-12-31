import { workerJob } from '../core/worker-job'
import type { CardAnalyticsData } from './card-analytics'
import type { CardAnalyticsRequest } from '../../domain/cards/card-analytics'
import type { Ledger } from '../core/repository'
import { VaultAdapter } from '../core/vault'

export function cardAnalyticsJob(book: Ledger, request: CardAnalyticsRequest) {
  const adapter = book.adapter
  if (!(adapter instanceof VaultAdapter)) {
    return { promise: import('./card-analytics').then((m) => m.readCardAnalytics(book, request)), cancel: () => {} }
  }
  const worker = new Worker(new URL('./card-analytics.worker.ts', import.meta.url), { type: 'module' })
  return workerJob(
    adapter,
    worker,
    (access) => ({ access, request }),
    (data) => {
      if (!data.result) throw new Error(data.error ?? 'Card analytics did not return a result.')
      const result = data.result as CardAnalyticsData
      return { result, revision: result.revision }
    },
    {
      cancelled: 'Card analytics cancelled.',
      failed: 'The local card analytics worker could not start.',
      changed: 'Your ledger changed. Run card analytics again.',
    },
  )
}
