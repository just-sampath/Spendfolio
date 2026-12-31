import { addDays, isTime, canonical, key, label, must, sum, today, validDay } from '../../domain/core/math'
import { everyKind } from '../../domain/core/model'
import {
  reactivateStatementImport,
  validateStatementImportCommand,
  validateStatementImportDiscardCommand,
} from '../../domain/statements/statement-import'
import { statementEmiUndoKinds } from '../../domain/ledger/kinds'
import { canPostNextCycle } from '../../domain/statements/statements'
import { billTotal } from '../../domain/cards/card-emi'
import { shareId } from '../../domain/ledger/obligations'
import { correctionReason, restorableUntil } from '../../domain/ledger/journal-operations'
import { checkReceiptDetails, digest } from '../core/repository'
import { ReviewIntegrity } from './statement-review-integrity'
import { need, fail, eq, eventKinds } from './integrity-book'
import { normalizedCredit, noteStatementRecording, noteRoundingRevision, noteBillCommand } from './integrity-bills'
import { checkLoanCommand } from './integrity-plans'
import { noteRewardCommand } from './integrity-rewards'
import type { Document, Entry, EventKind, Id, Command } from '../../domain/core/model'
import type { Operation } from '../core/repository'
import type { Book, SourceMeta } from './integrity-book'

const hashLike = (x: unknown) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const encoding = new TextEncoder()
/** Commands that record something other than one posting of their own kind. */
const metaKinds = everyKind<Exclude<Command['type'], EventKind>>({
  account: true,
  save: true,
  catalog: true,
  statement: true,
  'statement-import': true,
  'statement-import-discard': true,
  'statement-import-reactivate': true,
  'statement-review': true,
  'statement-session': true,
  'statement-preferences': true,
  'card-closing-preference': true,
  'statement-payment-allocation': true,
  reward: true,
  plan: true,
  requote: true,
  amend: true,
  'receipt-add': true,
  'receipt-remove': true,
  correct: true,
  batch: true,
  reconcile: true,
  'reward-program': true,
  'cashback-expectation': true,
  'link-cashback': true,
  'loan-revise': true,
  'statement-withdraw': true,
  'bill-link': true,
  'plan-cancel': true,
  'remove-budget': true,
  delete: true,
  restore: true,
})

/** What the pass over the saved commands leaves for the checks of the commands themselves. */
function openTrail() {
  return {
    operations: new Set<string>(),
    replayOperations: [] as Operation[],
    sessionArchive: false,
    maxRevision: 0,
    auditedImports: new Set<Id>(),
    timeHistory: new Map<Id, { revision: number; time?: string; previous?: string }[]>(),
    originalTimes: new Map<Id, string | undefined>(),
    commandHistory: new Set<Id>(),
    commandTypes: new Map<Id, Command['type']>(),
    parentCommands: new Map<
      Id,
      Extract<Command, { type: 'batch' | 'correct' | 'delete' | 'restore' | 'statement-review' }>
    >(),
    commandParents: [] as { child: Id; parent: Id; command: Command; revision: number }[],
  }
}
export type Trail = ReturnType<typeof openTrail>
type Owns = (now: Id, then: Id) => boolean
type SameCredit = (id: Id, first: Entry['statementCredit'], now: Entry['statementCredit']) => void

function restoredOwnership(book: Book): Owns {
  const { deletions } = book
  // Receipts and confirmed credits follow an entry that was deleted and then restored.
  const owns = (now: Id, then: Id) => {
    for (let id: Id | undefined = then, i = 0; id && i <= deletions.size; id = deletions.get(id)?.restored, i++)
      if (id === now) return true
    return false
  }
  return owns
}

function creditMemberships(book: Book, owns: Owns): SameCredit {
  const { billEdits, linkedLater, laterChecks } = book
  // A credit keeps the bill it was recorded with, unless it was linked again later
  // or that bill was corrected. The bill's right date also brings the credit back to
  // an entry restored in between, which was confirmed under its earlier identity.
  const recordedCredits = new Map<Id, Entry['statementCredit']>()
  const sameCredit = (id: Id, first: Entry['statementCredit'], now: Entry['statementCredit']) => {
    recordedCredits.set(id, first)
    const edited = (credit: Entry['statementCredit']) => (billEdits.get(credit?.id ?? '') ?? 0) > 1
    const confirmedBefore = () =>
      [...recordedCredits].some(
        ([then, credit]) =>
          then !== id &&
          owns(id, then) &&
          (linkedLater.has(then) || eq(normalizedCredit(credit), normalizedCredit(now))),
      )
    if (!eq(normalizedCredit(first), normalizedCredit(now)))
      laterChecks.push(() =>
        need(
          linkedLater.has(id) || (first && !now && edited(first)) || (now && edited(now) && confirmedBefore()),
          'An issuer credit counts towards a bill without a confirmation.',
        ),
      )
  }
  return sameCredit
}

export async function readOperations(book: Book, reviewAudit: ReviewIntegrity): Promise<Trail> {
  const { source, check, sourceMeta } = book
  const trail = openTrail()
  const { operations, replayOperations } = trail
  const owns = restoredOwnership(book)
  const sameCredit = creditMemberships(book, owns)
  const fingerprintChecks: Promise<boolean>[] = []
  const flushFingerprints = async () => {
    need(
      (await Promise.all(fingerprintChecks.splice(0))).every(Boolean),
      'Operation fingerprint differs from the canonical command.',
    )
  }
  for await (const { hash, value: op } of source.scan<Operation>('operations')) {
    check()
    need(hashLike(op.fingerprint) && !operations.has(hash), 'Invalid retry history.')
    operations.add(hash)
    if (op.command) {
      const c: Command = op.command
      checkIdentity(c, op)
      trail.maxRevision = Math.max(trail.maxRevision, op.revision!)
      noteStatementRecording(book, c, op.revision!)
      replayOperations.push(op)
      if (
        c.type === 'statement-session' ||
        c.type === 'statement-payment-allocation' ||
        c.type === 'emi-adopt' ||
        c.type === 'emi-tax' ||
        c.type === 'statement-preferences' ||
        c.type === 'card-closing-preference'
      )
        trail.sessionArchive = true
      fingerprintChecks.push(
        digest(encoding.encode(canonical({ cmd: c, attachment: op.attachmentHash, details: op.attachment }))).then(
          (h) => h === op.fingerprint,
        ),
      )
      if (fingerprintChecks.length >= 256) await flushFingerprints()
      const actual = sourceMeta.get(c.id)
      if (c.type === 'reversal' && actual?.kind === 'reversal') {
        const original = sourceMeta.get(c.entry)
        if (original && statementEmiUndoKinds.includes(original.kind))
          need(op.parent && c.statementUndo, 'A dependent issuer reversal has no owning statement confirmation.')
      }
      if (
        actual &&
        (reviewAudit.hasReviews ||
          actual.kind === 'card-payment' ||
          actual.kind === 'emi-payment' ||
          canPostNextCycle(actual.kind))
      )
        actual.revision = op.revision
      if (actual?.kind === 'statement-rounding') noteRoundingRevision(book, c, op.revision)
      reviewAudit.see(c, op.revision!, op.parent, op.attachmentHash)
      checkImportCommand(book, trail, op, c, actual)
      checkCommandTime(book, trail, op, c, actual)
      await checkLoanCommand(book, c, actual)
      noteRewardCommand(book, c, op.revision!)
      checkPostingKind(c, actual)
      if (actual) {
        checkCreditCommand(book, c, actual, op.revision!, sameCredit)
        checkRepaymentCommand(book, op, c, actual)
      }
      checkReceiptCommand(book, c, owns)
      trail.commandTypes.set(c.id, c.type)
      noteBillCommand(book, c, op, actual)
      noteParents(book, trail, op, c)
    } else need(false, 'A current operation is missing its canonical command.')
  }
  await flushFingerprints()
  return trail
}

function checkIdentity(c: Command, op: Operation) {
  key(c.id)
  validDay(c.day)
  label(c.label)
  need(
    op.id === c.id &&
      typeof op.revision === 'number' &&
      Number.isSafeInteger(op.revision) &&
      op.revision > 0 &&
      c.day <= today() &&
      [...eventKinds, ...metaKinds].includes(c.type as EventKind),
    'Invalid operation identity or kind.',
  )
  need(Boolean(op.attachment) === Boolean(op.attachmentHash), 'An attachment has no details in the history.')
  if (op.attachment) checkReceiptDetails(op.attachment)
}

function checkImportCommand(book: Book, trail: Trail, op: Operation, c: Command, actual: SourceMeta | undefined) {
  const { docs } = book
  const { auditedImports } = trail
  if (c.type === 'statement-import') {
    validateStatementImportCommand(c)
    const d = docs.get(c.staged.id)
    need(
      !actual &&
        !op.parent &&
        !c.receipt &&
        !op.attachmentHash &&
        c.day === c.staged.stagedOn &&
        !auditedImports.has(c.staged.id) &&
        d?.type === 'statement-import' &&
        eq({ ...d, discarded: undefined }, c.staged),
      'Statement evidence differs from its review operation.',
    )
    auditedImports.add(c.staged.id)
  }
  if (c.type === 'statement-import-reactivate') {
    const old = docs.get(c.previous)
    must(old?.type === 'statement-import', fail('A reactivated statement has no prior placement.'))
    const expected = reactivateStatementImport(old, c),
      d = docs.get(expected.id)
    need(
      !actual &&
        !op.parent &&
        !op.attachmentHash &&
        old.discarded?.reusedBy === expected.id &&
        !auditedImports.has(expected.id) &&
        d?.type === 'statement-import' &&
        eq({ ...d, discarded: undefined }, expected),
      'Reactivated statement evidence differs from the discarded placement or its audit operation.',
    )
    auditedImports.add(expected.id)
  }
  if (c.type === 'statement-import-discard') {
    validateStatementImportDiscardCommand(c)
    need(!actual && !op.parent && !op.attachmentHash, 'A discard operation cannot contain a posting or attachment.')
  }
}

function checkCommandTime(book: Book, trail: Trail, op: Operation, c: Command, actual: SourceMeta | undefined) {
  const { docs, rewardRows } = book
  const { timeHistory, originalTimes } = trail
  need(c.time === undefined || isTime(c.time), 'Invalid command local time.')
  need(c.timeFilled === undefined || (c.timeFilled === true && isTime(c.time)), 'Invalid filled command time.')
  if (c.manual && actual) need(isTime(c.time), 'Manual actual posting has no valid local time.')
  if (actual) {
    originalTimes.set(c.id, c.time)
    if (actual.rewardUse)
      need(
        rewardRows.get('reward:' + c.id)?.note === c.label.trim(),
        'Reward posting label differs from its original command.',
      )
  }
  if (c.type === 'amend') {
    const audit = docs.get(c.id)
    must(
      audit?.type === 'amendment' && audit.entry === c.entry && audit.day === c.day,
      fail('Time amendment does not match its audit record.'),
    )
    need(
      audit.previous.time === undefined || isTime(audit.previous.time),
      'Invalid prior local time in amendment audit.',
    )
    const history = timeHistory.get(c.entry) ?? []
    history.push({ revision: op.revision!, time: c.time, previous: audit.previous.time })
    timeHistory.set(c.entry, history)
  }
}

function checkPostingKind(c: Command, actual: SourceMeta | undefined) {
  if (
    [
      'purchase',
      'income',
      'transfer',
      'refund',
      'cashback',
      'lend',
      'borrow',
      'settle-in',
      'settle-out',
      'card-payment',
      'loan-draw',
      'loan-contribution',
      'emi-payment',
      'emi-convert',
      'emi-bill',
      'emi-offset',
      'emi-close',
      'emi-adopt',
      'emi-tax',
      'reversal',
      'reward-credit',
    ].includes(c.type)
  )
    need(actual, 'An actual posting command has no source journal entry.')
  if (c.type === 'account' && c.opening !== 0) need(actual, 'An opening balance command has no source journal entry.')
  const expectedKind =
    c.type === 'account'
      ? 'opening'
      : c.type === 'reconcile'
        ? 'adjustment'
        : c.type === 'statement' || c.type === 'statement-withdraw'
          ? 'statement-rounding'
          : c.type
  if (actual) {
    need(
      actual.kind === expectedKind &&
        (c.type === 'statement' ||
          c.type === 'statement-withdraw' ||
          actual.day === c.day ||
          (c.type === 'emi-bill' &&
            !c.issuerImport &&
            actual.issuerDay === c.day &&
            actual.day === addDays(c.day, -1))),
      'Operation kind or effective date differs from the journal.',
    )
  }
}

function checkCreditCommand(book: Book, c: Command, actual: SourceMeta, revision: number, sameCredit: SameCredit) {
  const { linkAudits, redemptionHistory } = book
  if (c.type === 'purchase') {
    need(
      actual.amount === sum(c.funding.map((f) => f.amount)) && actual.category === c.category,
      'Purchase operation differs from the journal.',
    )
    const u = actual.rewardUse
    need(
      c.redemption
        ? u &&
            u.card === c.redemption.card &&
            u.points === c.redemption.points &&
            c.checkout === actual.amount + u.value &&
            u.minimumPoints === undefined
        : !u,
      'Purchase points redemption differs from the operation.',
    )
    if (u) redemptionHistory.push({ id: c.id, revision, use: u, kind: 'checkout' })
  }
  if (c.type === 'reward-credit') {
    need(
      actual.creditAccount === c.card &&
        actual.amount === c.amount &&
        actual.rewardUse?.card === c.card &&
        actual.rewardUse?.points === c.points,
      'Issuer points credit differs from the command.',
    )
    sameCredit(c.id, c.statementCredit, actual.statementCredit)
    redemptionHistory.push({ id: c.id, revision, use: actual.rewardUse!, kind: 'statement-credit' })
  }
  if (c.type === 'cashback') {
    need(actual.creditAccount === c.account, 'Issuer cashback differs from its confirmed credit.')
    sameCredit(c.id, c.statementCredit, actual.statementCredit)
    if (c.purchase)
      need(
        c.purchase === actual.linked && !linkAudits.has(c.id),
        'Original cashback association differs from the command.',
      )
    else if (actual.linked)
      need(linkAudits.get(c.id)?.purchase === actual.linked, 'Later cashback association has no audit command.')
  }
  if (
    c.type === 'income' ||
    c.type === 'transfer' ||
    c.type === 'refund' ||
    c.type === 'cashback' ||
    c.type === 'lend' ||
    c.type === 'borrow' ||
    c.type === 'settle-in' ||
    c.type === 'settle-out'
  )
    need(c.amount === actual.amount, 'Operation amount differs from the journal.')
  if (c.type === 'refund') sameCredit(c.id, c.statementCredit, actual.statementCredit)
}

function checkRepaymentCommand(book: Book, op: Operation, c: Command, actual: SourceMeta) {
  const { billEdits, linkedLater, laterChecks } = book
  if (c.type === 'settle-in' || c.type === 'settle-out') {
    const ref = c.purchase ? shareId(c.purchase, c.person) : c.obligation
    need(
      c.person === actual.person &&
        (!ref || (actual.allocations?.length === 1 && actual.allocations[0] === ref)) &&
        (!c.purchase || !c.obligation || c.obligation === ref),
      'Settlement command differs from the actual claim allocation.',
    )
  }
  if (c.type === 'card-payment')
    need(
      c.card === actual.card && sum(c.funding.map((f) => f.amount)) === actual.amount,
      'Card payment command differs from its posting.',
    )
  if (c.type === 'card-payment' && c.statement && actual.statement !== c.statement)
    laterChecks.push(() =>
      need(
        linkedLater.has(c.id) || (billEdits.get(c.statement!) ?? 0) > 1,
        'Card payment command differs from its posting.',
      ),
    )
  if (c.type === 'emi-payment')
    need(
      c.plan === actual.linked &&
        c.installment === actual.installment &&
        sum(c.funding.map((f) => f.amount)) === actual.amount,
      'Repayment command differs from its actual schedule row.',
    )
  if (c.type === 'emi-bill')
    need(
      c.plan === actual.linked && c.installment === actual.installment && billTotal(c.actual) === actual.amount,
      'Issuer billing command differs from its actual plan row.',
    )
  if (c.type === 'emi-adopt')
    need(
      op.parent && actual.linked === c.plan.id && actual.amount === c.plan.cardTerms?.booked,
      'Opening EMI command differs from its audited liability.',
    )
  if (c.type === 'emi-tax')
    need(
      op.parent &&
        c.issuerImport &&
        c.plan === actual.linked &&
        c.installment === actual.installment &&
        c.amount === actual.amount,
      'Issuer interest tax differs from its audited debit.',
    )
}

function checkReceiptCommand(book: Book, c: Command, owns: Owns) {
  const { docs } = book
  if (c.type === 'receipt-remove') {
    const d = docs.get('receipt-link:' + c.attachment)
    need(
      d?.type === 'receipt-link' && owns(d.entry, c.entry) && d.removed === c.day,
      'Receipt removal audit differs from operation history.',
    )
  }
  if (c.type === 'receipt-add') {
    const d = docs.get('receipt-link:' + c.attachment)
    need(
      d?.type === 'receipt-link' && owns(d.entry, c.entry) && d.added === c.day,
      'Receipt attachment audit differs from operation history.',
    )
  }
}

function noteParents(book: Book, trail: Trail, op: Operation, c: Command) {
  const { receiptHashes } = book
  const { commandHistory, parentCommands, commandParents } = trail
  commandHistory.add(c.id)
  if (
    c.type === 'batch' ||
    c.type === 'correct' ||
    c.type === 'delete' ||
    c.type === 'restore' ||
    c.type === 'statement-review'
  )
    parentCommands.set(c.id, c)
  if (op.parent) commandParents.push({ child: c.id, parent: op.parent, command: c, revision: op.revision! })
  if (c.receipt && receiptHashes.has(c.receipt))
    need(receiptHashes.get(c.receipt) === op.attachmentHash, 'Attached bytes differ from operation history.')
}

export function checkImportAudited(trail: Trail, d: Document) {
  const { auditedImports } = trail
  if (d.type === 'statement-import')
    need(auditedImports.has(d.id), 'Statement evidence is missing its review operation.')
}

/** The entry each restored purchase took the place of. */
export function restoredPurchases({ commandParents, parentCommands }: Trail) {
  const cameBack = new Map(
    commandParents.flatMap((x) => {
      const p = parentCommands.get(x.parent)
      return p?.type === 'restore' && x.child === p.id + ':restored' ? [[x.child, p.entry] as [Id, Id]] : []
    }),
  )
  return cameBack
}

export function checkTimes(book: Book, { originalTimes, timeHistory }: Trail) {
  const { sourceMeta } = book
  for (const [id, e] of sourceMeta) {
    let time = originalTimes.get(id)
    const history = timeHistory.get(id) ?? []
    for (const amendment of history.sort((a, b) => a.revision - b.revision)) {
      need(amendment.previous === time, 'Prior transaction time differs from its amendment history.')
      if (amendment.time !== undefined) time = amendment.time
    }
    need(e.time === time, 'Transaction time differs from the command and amendment history.')
  }
}

export async function checkPostingHistory(book: Book, { operations }: Trail) {
  const { source, check, entryHashes } = book
  const ids = [...entryHashes.keys()]
  for (let i = 0; i < ids.length; i += 512) {
    check()
    const hashes = await Promise.all(ids.slice(i, i + 512).map((id) => source.operationHash(id)))
    for (const h of hashes) need(operations.has(h), 'A journal posting is missing its operation history.')
  }
}

export function checkParents(book: Book, trail: Trail, reviewAudit: ReviewIntegrity) {
  const childrenByParent = checkChildren(book, trail, reviewAudit)
  checkParentsComplete(book, trail, childrenByParent)
}

function checkChildren(book: Book, trail: Trail, reviewAudit: ReviewIntegrity) {
  const { sourceMeta } = book
  const { sessionArchive, commandHistory, parentCommands, commandParents } = trail
  const childrenByParent = new Map<Id, Set<Id>>()
  for (const p of commandParents) {
    if (sessionArchive) continue // exact ancestry is checked by the production planner in the replay
    const parent = parentCommands.get(p.parent)
    must(parent && commandHistory.has(p.parent), fail('A batch or correction child is missing its parent operation.'))
    if (parent.type === 'statement-review') {
      reviewAudit.addChild(p.parent, p.command, p.revision)
      continue
    }
    const children = childrenByParent.get(p.parent) ?? new Set<Id>()
    need(!children.has(p.child), 'Duplicated child operation.')
    children.add(p.child)
    childrenByParent.set(p.parent, children)
    if (parent.type === 'batch')
      need(
        (parent.expectedRevision === undefined || parent.expectedRevision + 1 === p.revision) &&
          parent.postings.some((c) => c.id === p.child && eq(c, p.command)),
        'Batch child differs from its canonical parent.',
      )
    else if (p.child === parent.id + ':reversal') {
      const c = p.command,
        original = sourceMeta.get(parent.entry)
      need(
        parent.type !== 'restore' &&
          c.type === 'reversal' &&
          c.entry === parent.entry &&
          c.day === original?.day &&
          (parent.type === 'correct'
            ? c.note === correctionReason(parent) && c.how !== 'deleted'
            : c.how === 'deleted'),
        'Compensating child differs from the correction command.',
      )
    } else if (parent.type === 'restore') {
      const before = sourceMeta.get(parent.entry),
        after = sourceMeta.get(p.child)
      need(
        p.child === parent.id + ':restored' &&
          before &&
          after &&
          before.kind === after.kind &&
          before.day === after.day &&
          before.amount === after.amount,
        'A restored entry differs from the one that was deleted.',
      )
    } else
      need(
        parent.type === 'correct' &&
          p.child === parent.id + ':corrected' &&
          parent.replacement &&
          eq(parent.replacement, p.command),
        'Corrected child differs from its parent command.',
      )
  }
  return childrenByParent
}

function checkParentsComplete(book: Book, trail: Trail, childrenByParent: Map<Id, Set<Id>>) {
  const { docs, deletions } = book
  const { sessionArchive, parentCommands } = trail
  for (const p of parentCommands.values()) {
    if (p.type === 'statement-review' || sessionArchive) continue
    const expected =
      p.type === 'batch'
        ? p.postings.map((c) => c.id)
        : p.type === 'delete'
          ? [p.id + ':reversal']
          : p.type === 'restore'
            ? [p.id + ':restored']
            : [p.id + ':reversal', ...(p.type === 'correct' && p.replacement ? [p.id + ':corrected'] : [])]
    const actual = childrenByParent.get(p.id)
    need(
      actual?.size === expected.length && expected.every((id) => actual.has(id)),
      'A batch or correction is missing one or more atomic children.',
    )
    if (p.type === 'delete') {
      const d = deletions.get(p.entry)
      need(d && d.reversal === expected[0] && d.day === p.day, 'Deletion record differs from its command.')
    }
    if (p.type === 'restore') {
      const d = deletions.get(p.entry)
      need(
        d && d.restored === expected[0] && p.day <= restorableUntil(d.day),
        'Restored entry differs from its command.',
      )
    }
    if (p.type === 'correct') {
      const d = docs.get(p.id)
      need(
        d?.type === 'correction' &&
          d.original === p.entry &&
          d.reason === correctionReason(p) &&
          d.reversal === expected[0] &&
          d.replacement === expected[1],
        'Correction audit record differs from its parent command.',
      )
    }
  }
}
