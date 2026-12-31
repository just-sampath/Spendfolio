import { readCardAnalytics } from './card-analytics'
import type { CardAnalyticsRequest } from '../../domain/cards/card-analytics'
import { Ledger } from '../core/repository'
import { database, VaultAdapter } from '../core/vault'
import type { WorkerAccess } from '../core/vault'

self.onmessage = async ({ data }: { data: { request: CardAnalyticsRequest; access: WorkerAccess } }) => {
  let adapter: VaultAdapter | undefined
  try {
    adapter = new VaultAdapter(await database(), data.access.generation, data.access.keys, false)
    const result = await readCardAnalytics(new Ledger(adapter), data.request)
    if (result.revision !== (await adapter.revision()))
      throw new Error('Your ledger changed. Run card analytics again.')
    self.postMessage({ result })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Card analytics could not read this vault.' })
  } finally {
    adapter?.lock(false)
  }
}
