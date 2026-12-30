import type { CardAnalyticsData } from './card-analytics'
import type { CardAnalyticsRequest } from '../domain/card-analytics'
import type { Ledger } from './repository'
import { VaultAdapter } from './vault'

export function cardAnalyticsJob(book: Ledger, request: CardAnalyticsRequest) {
  const adapter = book.adapter
  if (!(adapter instanceof VaultAdapter)) {
    return { promise: import('./card-analytics').then((m) => m.readCardAnalytics(book, request)), cancel: () => {} }
  }
  const worker = new Worker(new URL('./card-analytics.worker.ts', import.meta.url), { type: 'module' })
  let cancel = () => {},
    unsubscribe = () => {},
    settled = false
  const cleanup = () => {
    worker.terminate()
    unsubscribe()
    settled = true
  }
  const promise = new Promise<CardAnalyticsData>((resolve, reject) => {
    function fail(error: unknown) {
      if (!settled) {
        cleanup()
        reject(error)
      }
    }
    cancel = () => fail(new DOMException('Card analytics cancelled.', 'AbortError'))
    unsubscribe = adapter.subscribe((locked) => {
      if (locked) cancel()
    })
    worker.onerror = worker.onmessageerror = () => fail(new Error('The local card analytics worker could not start.'))
    worker.onmessage = ({ data }: { data: { result?: CardAnalyticsData; error?: string } }) => {
      if (data.error || !data.result) {
        fail(new Error(data.error ?? 'Card analytics did not return a result.'))
        return
      }
      const result = data.result
      void adapter
        .revision()
        .then((rev) => {
          if (settled) return
          if (rev !== result.revision) {
            fail(new Error('Your ledger changed. Run card analytics again.'))
            return
          }
          cleanup()
          resolve(result)
        })
        .catch(fail)
    }
    try {
      worker.postMessage({ access: adapter.access(), request })
    } catch (error) {
      fail(error)
    }
  })
  return { promise, cancel }
}
