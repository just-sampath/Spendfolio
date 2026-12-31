import type { Filters } from '../../data/core/queries'
import type { Ledger } from '../../data/core/repository'
import { work } from '../../data/reports/work'
import { useRead } from './components/reading'

/** A rollup result belongs to one scope and ledger revision, just like other reads. */
export function useRollupRead(ledger: Ledger, scope: string | undefined, revision: number, filters: Filters) {
  return useRead(scope, revision, (signal) => {
    const report = work(ledger, 'rollups', filters)
    signal.addEventListener('abort', report.cancel, { once: true })
    return report.promise.finally(() => signal.removeEventListener('abort', report.cancel))
  })
}
