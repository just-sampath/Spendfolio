import {
  reactivateStatementImport,
  sameImportPeriod,
  validateStatementImportCommand,
  validateStatementImportDiscardCommand,
} from '../statements/statement-import'
import type { StatementImport } from '../statements/statement-import'
import {
  activeStatementReviews,
  canDiscardStatementReview,
  reviewCreatedBill,
  reviewId,
} from '../statements/statement-reconciliation'
import type { StatementReconciliation } from '../statements/statement-reconciliation'
import type { Statement } from '../core/model'
import { must } from '../core/math'
import type { CommandOf, Write, Planned } from './write'
import { clone } from './write'

export async function planStatementImport(
  write: Write,
  command: CommandOf<'statement-import' | 'statement-import-reactivate'>,
): Planned {
  let previous: StatementImport | undefined, d: StatementImport
  if (command.type === 'statement-import') {
    validateStatementImportCommand(command)
    d = clone(command.staged)
  } else {
    previous = await write.requireDoc<StatementImport>(command.previous, 'statement-import')
    must(
      previous.discarded && !previous.discarded.reusedBy,
      'Only the latest discarded placement can be reactivated. Reopen the exact PDF to check its current placement.',
    )
    d = reactivateStatementImport(previous, command)
  }
  await write.account(d.card, ['card'])
  must(!(await write.reading(d.id)), 'This PDF has already been saved for review. Open the existing import.')
  const period = d.data.period
  if (period.close) {
    const staged = (await write.related<StatementImport>('statement-import', 'card', d.card)).filter(
      (i) => !i.discarded,
    )
    must(
      !staged.some((i) => i.data.period.close === period.close),
      'An import for this card and closing date already exists. Review it or discard it if unposted.',
    )
    must(
      !staged.some((i) => sameImportPeriod(i.data.period, period)),
      'An overlapping PDF is already saved for this card. Review it or discard it if unposted.',
    )
    const reviewed = activeStatementReviews(
      await write.related<StatementReconciliation>('statement-reconciliation', 'card', d.card),
      staged,
    )
    must(
      !reviewed.some((r) => sameImportPeriod(period, r.cycle)),
      'A reviewed source already covers this card cycle. Open it instead of staging a duplicate.',
    )
  }
  if (previous) write.put({ ...previous, discarded: { ...previous.discarded!, reusedBy: d.id } })
  write.put(d)
}

export async function planStatementImportDiscard(
  write: Write,
  command: CommandOf<'statement-import-discard'>,
): Planned {
  validateStatementImportDiscardCommand(command)
  const d = await write.requireDoc<StatementImport>(command.importId, 'statement-import')
  must(!d.discarded && d.stagedOn <= command.day, 'Choose a currently staged import.')
  const review = await write.reading<StatementReconciliation>(reviewId(d.id))
  if (review) {
    const last = await write.reader.recorded?.(review.operation)
    // Clearing a recorded manual link preserves its exact provenance.
    // Retain the more specific explanation for a detached source-created bill.
    const detachedProof = Boolean(review.provenLinks?.length && !review.bill && !review.decisions.length)
    const recordedProvenance =
      detachedProof &&
      (await reviewCreatedBill(write.reader, d.id, await write.related<Statement>('statement', 'card', d.card)))
    must(
      command.day >= review.updatedOn && canDiscardStatementReview(review, last),
      recordedProvenance
        ? 'A confirmed review that recorded a bill cannot be discarded.'
        : 'A confirmed review with row decisions, postings or a bill link cannot be discarded.',
    )
    // A source-created bill can still exist after detaching it and
    // re-confirming dates. Don't retire that source, even if the bill was
    // later withdrawn. Read only this card's recorded bill identities.
    must(
      !(await reviewCreatedBill(write.reader, d.id, await write.related<Statement>('statement', 'card', d.card))),
      'A confirmed review that recorded a bill cannot be discarded.',
    )
  }
  write.put({ ...d, discarded: { day: command.day, operation: command.id } })
}
