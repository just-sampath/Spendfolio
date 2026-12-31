import { useState } from 'react'
import type { Entry, CashbackExpectation, ReceiptLink, Correction, Amendment } from '../../../../domain/core/model'
import { must } from '../../../../domain/core/math'
import { queryEvents } from '../../../../data/core/queries'
import { entryReceipts } from '../../../../domain/ledger/journal-operations'
import { useRead } from '../../../shared/components/reading'
import type { ScreenProps } from '../../../shared/core/types'

export type EntryRecord = ReturnType<typeof useEntryRecord>

/** What the ledger holds about the open entry, less the receipts this dialog has removed. */
export function useEntryRecord(ledger: ScreenProps['ledger'], rev: ScreenProps['rev'], entry: Entry) {
  const [removedReceipts, setRemovedReceipts] = useState<string[]>([])
  const cashbackRead = useRead(entry.kind === 'purchase' ? entry.id : undefined, rev, async () => {
    const [expectation, credits] = await Promise.all([
      ledger.document<CashbackExpectation>('cashback-expectation:' + entry.id),
      queryEvents(ledger, { kind: 'cashback', linked: entry.id }),
    ])
    return { expectation, actualCredits: credits.items }
  })
  const detailRead = useRead(entry.id, rev, async () => {
    const [current, links, amendments, originals, replacements, reversals] = await Promise.all([
      ledger.entry(entry.id),
      ledger.related<ReceiptLink>('receipt-link', 'entry', entry.id),
      ledger.related<Amendment>('amendment', 'entry', entry.id),
      ledger.related<Correction>('correction', 'original', entry.id),
      ledger.related<Correction>('correction', 'replacement', entry.id),
      ledger.related<Correction>('correction', 'reversal', entry.id),
    ])
    must(current, 'The entry could not be found.')
    return { current, links, amendments, corrections: [...originals, ...replacements, ...reversals] }
  })
  // Keep the already open entry on a failed refresh, but never show a receipt
  // whose removal this dialog knows committed.
  const detail = detailRead.value ?? detailRead.lastValue
  const loadedEntry = detail?.current ?? entry
  const activeReceipts = entryReceipts(loadedEntry).filter((id) => !removedReceipts.includes(id))
  const current = { ...loadedEntry, receipt: activeReceipts[0], receipts: activeReceipts }
  const { links = [], amendments = [], corrections = [] } = detail ?? {}
  const unrefreshedRemoval = removedReceipts.some((id) => !links.some((link) => link.receipt === id && link.removed))
  const receiptRemoved = (attachment: string) => {
    setRemovedReceipts((ids) => [...ids, attachment])
    // A local read failure cannot undo the successful removal or reuse its id.
    detailRead.again()
  }
  return {
    cashbackRead,
    detailRead,
    current,
    activeReceipts,
    links,
    amendments,
    corrections,
    unrefreshedRemoval,
    receiptRemoved,
  }
}
