import { workerJob, type Job } from '../core/worker-job'
import type { Ledger } from '../core/repository'
import type { Filters, QueryCursor, QueryResult } from '../core/queries'
import { monthReports, queryEvents } from '../core/queries'
import type { ReportRollup } from './report-scope'
import { VaultAdapter } from '../core/vault'

export function work(
  book: Ledger,
  kind: 'events',
  filters: Filters,
  cursor?: QueryCursor,
  limit?: number,
): Job<QueryResult>
export function work(book: Ledger, kind: 'rollups', filters: Filters): Job<ReportRollup[]>
export function work(
  book: Ledger,
  kind: 'events' | 'rollups',
  filters: Filters,
  cursor?: QueryCursor,
  limit?: number,
): Job<QueryResult | ReportRollup[]> {
  if (!(book.adapter instanceof VaultAdapter))
    return {
      promise: kind === 'events' ? queryEvents(book, filters, cursor, limit) : monthReports(book, filters),
      cancel: () => {},
    }
  const adapter = book.adapter
  const worker = new Worker(new URL('./reports.worker.ts', import.meta.url), { type: 'module' })
  return workerJob(
    adapter,
    worker,
    (access) => ({ access, kind, filters, cursor, limit }),
    (data) => ({ result: data.value as QueryResult | ReportRollup[], revision: data.revision as number }),
    {
      cancelled: 'Report cancelled.',
      failed: 'The report worker could not start.',
      changed: 'Your ledger changed. Run the report again.',
    },
  )
}
