import type { StatementImport } from '../../domain/statements/statement-import'
import type { Statement } from '../../domain/core/model'
import {
  canDiscardStatementReview,
  reviewCreatedBill,
  reviewId,
} from '../../domain/statements/statement-reconciliation'
import type { StatementReconciliation } from '../../domain/statements/statement-reconciliation'
import type { Ledger } from '../core/repository'

export type ImportBadge = {
  label: string
  tone: 'soft' | 'amber' | 'green'
  canDiscard: boolean
  phase?: string
  problem?: string
}

export async function importStatus(
  ledger: Ledger,
  item: StatementImport,
  bills: () => Promise<Statement[]>,
): Promise<ImportBadge> {
  if (item.discarded) return { label: 'Discarded', tone: 'soft', canDiscard: false }
  const status: ImportBadge = { label: 'Saved for validation', tone: 'soft', canDiscard: false }
  const review = await ledger.document<StatementReconciliation>(reviewId(item.id))
  const last =
    review && !review.decisions.length && (review.undone || !review.origins.length) && !review.bill
      ? await ledger.recorded(review.operation)
      : undefined
  status.canDiscard =
    !review || (canDiscardStatementReview(review, last) && !(await reviewCreatedBill(ledger, item.id, await bills())))
  if (review?.undone) return { ...status, label: 'Undone' }
  if (review) status.phase = status.canDiscard ? 'Dates confirmed' : 'Review started'
  try {
    const { report, validation } = await ledger.statementReview(item.id)
    const count = validation?.counts
    if (report.status === 'reconciled') {
      status.label = 'Reconciled'
      status.tone = 'green'
    } else if (count?.missing) {
      status.label = count.missing + ' missing'
      status.tone = 'amber'
    } else if (count && count['needs-you'] + count.possible) {
      status.label = count['needs-you'] + count.possible + ' need you'
      status.tone = 'amber'
    } else if (count?.['book-only']) {
      status.label = count['book-only'] + ' only in your book'
      status.tone = 'amber'
    } else if (count?.matched) {
      status.label = 'Matches ready'
      status.tone = 'green'
    } else if (review) status.label = 'Review started'
  } catch (error) {
    // The import can still be discarded when its review cannot be read.
    status.problem = error instanceof Error && error.message ? error.message : 'Could not read this review.'
  }
  return status
}
