import { defaultCatalog } from '../../domain/core/model'
import type { Document, Id } from '../../domain/core/model'
import { checkBills, checkBillRecords, checkRoundingEntry } from './integrity-bills'
import { openBook } from './integrity-book'
import type { Book, RecordSource } from './integrity-book'
import { checkDebts } from './integrity-debts'
import { checkDocumentShapes, checkStatementCycles, readDocuments } from './integrity-documents'
import { checkHistoryRecord, checkJournal, checkMonths, checkReceipts, checkReconciliation } from './integrity-journal'
import {
  checkImportAudited,
  checkParents,
  checkPostingHistory,
  checkTimes,
  readOperations,
  restoredPurchases,
} from './integrity-operations'
import { checkPlans, checkReserveSource } from './integrity-plans'
import { checkCashbackLinks, checkRewardHistory, checkRewardRecord } from './integrity-rewards'
import { ReviewIntegrity, verifyStatementSessions } from './statement-review-integrity'

export type { RecordSource } from './integrity-book'
export { receiptRecord } from './integrity-journal'

/** Every document that points at the journal, against what the journal holds. */
async function checkRecords(book: Book) {
  for (const d of book.docs.values()) {
    checkReserveSource(book, d)
    checkHistoryRecord(book, d)
    await checkRoundingEntry(book, d)
    await checkReconciliation(book, d)
    checkBillRecords(book, d)
  }
}

/** Independent projection from authenticated source facts. Keeps only link metadata,
 * current reference records and monthly aggregates, not archive bodies/ciphertext.
 * It accepts a book exactly as it was saved, or refuses it. It never corrects one. */
export async function validateIntegrity(
  source: RecordSource,
  check: () => void = () => {},
): Promise<{ maxRevision: number }> {
  const book = openBook(source, check)
  const { docs, claims, docKeys, entryHashes, sourceMeta } = book
  await readDocuments(book)
  const reviewAudit = new ReviewIntegrity(docs, {
    document: async <T extends Document>(id: Id) => docs.get(id) as T | undefined,
    entry: (id) => source.entry(id),
  })
  const cat = book.catalog ?? defaultCatalog()
  const categoryKeys = new Set(cat.categories.map((c) => c.id))
  checkDocumentShapes(book, categoryKeys)
  const histories = checkStatementCycles(book)
  await checkJournal(book, categoryKeys, histories)
  checkDebts(book)
  checkPlans(book)
  await checkRecords(book)
  await checkMonths(book, cat)
  await checkReceipts(book)
  const trail = await readOperations(book, reviewAudit)
  checkBills(book)
  checkCashbackLinks(book)
  for (const d of docs.values()) {
    checkImportAudited(trail, d)
    checkRewardRecord(book, d)
  }
  checkRewardHistory(book, restoredPurchases(trail))
  checkTimes(book, trail)
  await checkPostingHistory(book, trail)
  checkParents(book, trail, reviewAudit)
  if (!trail.sessionArchive) await reviewAudit.validate((id) => sourceMeta.get(id)?.revision, check)
  // Totals that agree are not proof. Replay the saved commands, and compare the
  // whole book with what they give.
  await verifyStatementSessions(
    trail.replayOperations,
    {
      documentIds: docKeys.keys(),
      document: (id) => docs.get(id) ?? claims.get(id)?.q,
      entries: entryHashes.size,
      entry: (id) => source.entry(id),
    },
    check,
  )
  return { maxRevision: trail.maxRevision }
}
