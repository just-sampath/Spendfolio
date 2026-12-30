import type { Ledger } from './repository'
import type { Filters, QueryCursor, QueryResult } from './queries'
import { monthReports, queryEvents } from './queries'
import type { ReportRollup } from './report-scope'
import { VaultAdapter } from './vault'

interface Job<T> {
  promise: Promise<T>
  cancel: () => void
}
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
  let cancel: () => void = () => {},
    unsubscribe: () => void = () => {},
    settled = false
  const cleanup = () => {
    worker.terminate()
    unsubscribe()
    settled = true
  }
  const promise = new Promise<QueryResult | ReportRollup[]>((resolve, reject) => {
    function fail(error: unknown) {
      if (!settled) {
        cleanup()
        reject(error)
      }
    }
    cancel = () => fail(new DOMException('Report cancelled.', 'AbortError'))
    unsubscribe = adapter.subscribe((locked) => {
      if (locked) cancel()
    })
    worker.onerror = worker.onmessageerror = () => fail(new Error('The report worker could not start.'))
    worker.onmessage = ({ data }) => {
      if (data.error) {
        fail(new Error(data.error))
        return
      }
      void adapter
        .revision()
        .then((revision) => {
          if (settled) return
          if (revision !== data.revision) {
            fail(new Error('Your ledger changed. Run the report again.'))
            return
          }
          cleanup()
          resolve(data.value)
        })
        .catch(fail)
    }
    try {
      worker.postMessage({ access: adapter.access(), kind, filters, cursor, limit })
    } catch (error) {
      fail(error)
    }
  })
  return { promise, cancel }
}
