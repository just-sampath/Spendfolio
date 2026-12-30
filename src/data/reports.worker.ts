import { Ledger } from './repository'
import { database, VaultAdapter } from './vault'
import type { WorkerAccess } from './vault'
import { monthReports, queryEvents } from './queries'
import type { Filters, QueryCursor } from './queries'

self.onmessage = async ({
  data,
}: {
  data: { access: WorkerAccess; kind: 'events' | 'rollups'; filters: Filters; cursor?: QueryCursor; limit?: number }
}) => {
  let adapter: VaultAdapter | undefined
  try {
    const db = await database()
    adapter = new VaultAdapter(db, data.access.generation, data.access.keys, false)
    const book = new Ledger(adapter)
    const revision = await adapter.revision()
    const value =
      data.kind === 'events'
        ? await queryEvents(book, data.filters, data.cursor, data.limit)
        : await monthReports(book, data.filters)
    if ((await adapter.revision()) !== revision)
      self.postMessage({ error: 'Your ledger changed. Run the report again.' })
    else self.postMessage({ value, revision })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The report could not be read.' })
  } finally {
    adapter?.lock(false)
  }
}
