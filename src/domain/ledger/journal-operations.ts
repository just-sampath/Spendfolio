import { addDays } from '../core/math'
import type {
  Command,
  Correction,
  Deletion,
  Document,
  Entry,
  Patch,
  ReceiptLink,
  Reader,
  Rollup,
  Id,
  SimpleCommand,
  Statement,
  Obligation,
} from '../core/model'
import { must, validDay, label, key, today } from '../core/math'
import { assertStatementCheckpoints } from './checkpoints'
import { planWrite } from './ledger'
import { isStandalone, undoable } from './kinds'
import { live, paidCard } from '../statements/statements'
import { defaultStatementPreferences, validateStatementPreferences } from '../statements/statement-validation'
import type { StatementPreferences } from '../statements/statement-validation'
import { shareId } from './obligations'
import { reduceReview, reviewChild } from '../statements/statement-reconciliation'
import {
  reviewInputs,
  verifyReviewBefore,
  verifyReviewResult,
  verifyReviewedPostingRestore,
  protectRecordedBillProof,
  recordedBillProofs,
  statementProofReturns,
  statementPaymentTarget,
  reviewLinkTolerance,
} from '../statements/statement-reconciliation-work'

export const entryReceipts = (entry: Entry) => [...new Set(entry.receipts ?? (entry.receipt ? [entry.receipt] : []))]
/** Overlay enables pure planning of several sequential actions followed by one CAS. */
export class Overlay implements Reader {
  readonly docs = new Map<Id, Document>()
  readonly entries = new Map<Id, Entry>()
  readonly rollups = new Map<string, Rollup>()
  readonly operations = new Map<Id, Command>()
  constructor(
    readonly base: Reader,
    readonly revision?: number,
  ) {}
  async document<T extends Document>(id: Id) {
    return structuredClone((this.docs.get(id) as T | undefined) ?? (await this.base.document<T>(id)))
  }
  async entry(id: Id) {
    return structuredClone(this.entries.get(id) ?? (await this.base.entry(id)))
  }
  async month(month: string) {
    return structuredClone(this.rollups.get(month) ?? (await this.base.month(month)))
  }
  async list<T extends Document>(kind: T['type']) {
    const original = await this.base.list<T>(kind)
    return structuredClone([
      ...new Map(
        [...original, ...([...this.docs.values()].filter((d) => d.type === kind) as T[])].map((d) => [d.id, d]),
      ).values(),
    ])
  }
  async related<T extends Document>(kind: T['type'], field: string, value: Id) {
    const match = (d: Document) => d.type === kind && (d as unknown as Record<string, unknown>)[field] === value
    const original = this.base.related
      ? await this.base.related<T>(kind, field, value)
      : (await this.base.list<T>(kind)).filter(match)
    return structuredClone([
      ...new Map(
        [...original.filter((d) => !this.docs.has(d.id)), ...([...this.docs.values()].filter(match) as T[])].map(
          (d) => [d.id, d],
        ),
      ).values(),
    ])
  }
  async movements(account: Id, from: string, through: string) {
    const moved = (e: Entry) => e.day >= from && e.day <= through && e.legs.some((l) => l.account === account)
    const rows = new Map((await this.base.movements(account, from, through)).map((e) => [e.id, e]))
    for (const e of this.entries.values()) if (moved(e)) rows.set(e.id, e)
    return structuredClone([...rows.values()])
  }
  async linkedEntries(linked: Id, from: string, through: string) {
    const rows = (await this.base.linkedEntries(linked, from, through)).filter((entry) => !this.entries.has(entry.id))
    for (const entry of this.entries.values())
      if (entry.linked === linked && entry.day >= from && entry.day <= through) rows.push(entry)
    return structuredClone(rows)
  }
  recorded(id: Id) {
    return this.operations.has(id)
      ? Promise.resolve(this.operations.get(id))
      : (this.base.recorded?.(id) ?? Promise.resolve(undefined))
  }
  operationRevision(id: Id) {
    return this.operations.has(id) && this.revision !== undefined
      ? Promise.resolve(this.revision + 1)
      : (this.base.operationRevision?.(id) ?? Promise.resolve(undefined))
  }
  apply(p: Patch) {
    for (const d of p.docs) this.docs.set(d.id, d)
    for (const e of p.entries ?? (p.entry ? [p.entry] : [])) this.entries.set(e.id, e)
    for (const r of p.rollups ?? (p.rollup ? [p.rollup] : [])) this.rollups.set(r.month, r)
  }
  result(): Patch {
    return { docs: [...this.docs.values()], entries: [...this.entries.values()], rollups: [...this.rollups.values()] }
  }
}
export const RESTORE_DAYS = 30
/** The last day on which a deleted entry can be brought back. */
export const restorableUntil = (day: string) => addDays(day, RESTORE_DAYS)
const simple = (c: SimpleCommand, renewal = false) =>
  isStandalone(c.type) && !c.receipt && !(c.type === 'purchase' && !renewal && (c.subscription || c.holding))
/** Why an entry was corrected, as the journal keeps it. */
export const correctionReason = (cmd: { reason?: string }) => cmd.reason?.trim() || 'User corrected posting'
/** The entry that stands for this one now, after it was restored or corrected. One
 * that is still deleted has to come back before anything that depends on it. */
async function successor(r: Reader, id: Id): Promise<Id> {
  for (let now = id; ;) {
    const deletion = await r.document<Deletion>('deletion:' + now),
      restored = deletion?.restored
    must(
      !deletion || restored,
      'This entry belongs to “' + (await r.entry(now))?.label + '”, which is deleted too. Restore that one first.',
    )
    const voided = restored ? undefined : (await r.entry(now))?.voided
    const next =
      restored ??
      (voided?.how === 'corrected'
        ? (await r.document<Correction>(voided.by.replace(/:reversal$/, '')))?.replacement
        : undefined)
    if (!next) return now
    now = next
  }
}
/** A deleted entry as it has to come back: what it was linked to when it was
 * deleted, less any bill withdrawn since, with purchases and debts that were
 * themselves restored or corrected under their present names. */
async function comeback(r: Reader, entry: Entry): Promise<Entry> {
  const was = structuredClone(entry)
  if (was.kind === 'purchase') return was
  const debt = async (id: Id) => {
    const o = await r.document<Obligation>(id)
    if (!o) return id
    if (o.purchase) return shareId(await successor(r, o.purchase), o.person)
    const source = await successor(r, o.source)
    return source === o.source ? id : id.replace(o.source, source)
  }
  if (was.linked) was.linked = await successor(r, was.linked)
  if (was.allocations)
    was.allocations = await Promise.all(
      was.allocations.map(async (a) => ({ ...a, obligation: await debt(a.obligation) })),
    )
  const usable = async (id: Id | undefined) => {
    const s = id ? await r.document<Statement>(id) : undefined
    return s && live(s) && s.close <= was.day ? s : undefined
  }
  if (!(await usable(was.statement))) delete was.statement
  if (was.statementAllocations) {
    const kept = (
      await Promise.all(
        was.statementAllocations.map(async (a) => ((await usable(a.id))?.card === paidCard(was) ? [a] : [])),
      )
    ).flat()
    if (kept.length) was.statementAllocations = kept
    else delete was.statementAllocations
  }
  if (was.statementCredit) {
    // Another credit or a lower total may have taken its place on the bill.
    const { amount, minimum = 0 } = was.statementCredit,
      s = await usable(was.statementCredit.id)
    if (!s || amount > s.total - (s.creditApplied ?? 0) || minimum > s.minimum - (s.minimumCreditApplied ?? 0))
      delete was.statementCredit
  }
  return was
}
/** Bring a deleted entry back by recording its original command again, with the
 * wording and the links it had when it was deleted. */
async function replay(r: Reader, id: Id, deleted: Entry): Promise<Command> {
  const original = await r.recorded?.(deleted.id)
  must(original, 'This older entry has no saved command, so record it again by hand.')
  const { receipt: _receipt, manual: _manual, ...rest } = original,
    entry = await comeback(r, deleted)
  const wording = {
    id,
    day: entry.day,
    label: entry.label,
    time: entry.time,
    timeFilled: entry.timeFilled,
    note: entry.note,
    merchant: entry.merchant,
    tags: entry.tags,
  }
  if (entry.kind === 'adjustment' || entry.kind === 'valuation') {
    const leg = entry.legs.find((l) => !l.account.startsWith('@'))!
    return { ...wording, type: entry.kind, account: leg.account, amount: leg.delta }
  }
  const command = { ...rest, ...wording } as Command
  switch (command.type) {
    case 'purchase':
      if (entry.nextCycle?.length) command.nextCycle = entry.nextCycle
      else delete command.nextCycle
      if (command.subscription || command.holding) {
        const due = entry.occurrence?.due
        command.pastRenewal = true
        if (command.subscription) command.subscriptionDue = due
        else command.holdingDue = due
      }
      break
    case 'card-payment':
      // Restoring preserves the saved allocation, not the original form's read of the bills.
      delete command.expectedClosingBill
      if (entry.statement) command.statement = entry.statement
      else delete command.statement
      if (command.purchase) command.purchase = entry.linked
      break
    case 'refund':
    case 'cashback':
      command.purchase = entry.linked
      if (entry.statementCredit) command.statementCredit = entry.statementCredit
      else delete command.statementCredit
      // The people who got this refund, whatever was refunded after it.
      if (command.type === 'refund')
        command.allocation = {
          own: entry.own,
          shares: (entry.shares ?? []).map((s) => ({ person: s.person, amount: s.amount })),
        }
      break
    case 'settle-in':
    case 'settle-out':
      if (command.purchase) command.purchase = await successor(r, command.purchase)
      if (command.obligation) command.obligation = entry.allocations?.[0]?.obligation ?? command.obligation
  }
  return command
}
export async function expandedCommands(r: Reader, cmd: Command, session = false): Promise<Command[]> {
  if (cmd.type === 'statement-review') {
    const a = cmd.action
    must(
      session ||
        (!['reset', 'track', 'track-move', 'track-payment', 'track-conversion'].includes(a.type) &&
          !(a.type === 'link' && (a.correction || a.ownsPosting))),
      'Internal statement steps require their owning import operation.',
    )
    const { source, previous } = await reviewInputs(r, cmd),
      child = reviewChild(source, previous, cmd)
    return child ? [child] : []
  }
  if (cmd.type === 'batch') {
    must(
      cmd.postings.length >= 1 && cmd.postings.length <= 25,
      'Batch entry supports 1–25 manually recorded movements.',
    )
    for (const [i, post] of cmd.postings.entries())
      must(
        post.id === cmd.id + ':' + i && simple(post),
        'Use stable, simple manual posting identifiers in the batch; add receipts after saving.',
      )
    return cmd.postings
  }
  if (cmd.type === 'correct') {
    const original = await r.entry(cmd.entry)
    must(original, 'Choose an existing posting to correct.')
    const reason = correctionReason(cmd)
    label(reason, 2000)
    const undo: Command = {
      type: 'reversal',
      id: cmd.id + ':reversal',
      day: original.day,
      ...(original.time === undefined ? {} : { time: original.time, timeFilled: original.timeFilled }),
      label: 'Correction of ' + original.label.slice(0, 82),
      entry: original.id,
      note: reason,
      how: 'corrected',
    }
    if (cmd.replacement) {
      must(
        cmd.replacement.id === cmd.id + ':corrected' &&
          simple(cmd.replacement, original.kind === 'purchase' && Boolean(original.linked)),
        'Enter a stable, independent replacement movement.',
      )
      return [undo, cmd.replacement]
    }
    return [undo]
  }
  if (cmd.type === 'delete') {
    const original = await r.entry(cmd.entry)
    must(original && !original.voided, 'That entry was already deleted or corrected.')
    must(
      undoable.has(original.kind),
      'This entry was posted by your bank or a repayment plan, so it cannot be deleted.',
    )
    must(
      original.kind === 'adjustment' || original.kind === 'valuation' || (await r.recorded?.(original.id)),
      'This entry came from an older backup that did not keep enough to restore it later. Correct or reverse it instead.',
    )
    return [
      {
        type: 'reversal',
        id: cmd.id + ':reversal',
        day: original.day,
        ...(original.time === undefined ? {} : { time: original.time, timeFilled: original.timeFilled }),
        label: 'Deleted: ' + original.label.slice(0, 90),
        entry: original.id,
        how: 'deleted',
      },
    ]
  }
  if (cmd.type === 'restore') {
    const d = await r.document<Deletion>('deletion:' + cmd.entry)
    must(d && !d.restored, 'That entry is not in your deleted entries.')
    must(cmd.day <= restorableUntil(d.day), 'The 30 days to restore this entry have passed.')
    const original = await r.entry(cmd.entry)
    must(original, 'That entry could not be found.')
    await verifyReviewedPostingRestore(r, cmd.entry)
    return [await replay(r, cmd.id + ':restored', original)]
  }
  return []
}
export async function planOperation(r: Reader, cmd: Command, expanded: Command[], session = false): Promise<Patch> {
  if (cmd.type === 'statement-preferences') {
    key(cmd.id)
    label(cmd.label)
    validDay(cmd.day)
    must(cmd.day <= today(), 'Invalid preference date.')
    must(cmd.missingTime !== undefined || cmd.tolerance !== undefined, 'Choose a setting to save.')
    const current = (await r.document<StatementPreferences>('statement-preferences')) ?? defaultStatementPreferences
    const next: StatementPreferences = {
      ...defaultStatementPreferences,
      missingTime: cmd.missingTime ?? current.missingTime,
      tolerance: cmd.tolerance ?? current.tolerance,
    }
    validateStatementPreferences(next)
    return { docs: [next], entries: [], rollups: [] }
  }
  if (cmd.type === 'statement-review') {
    const { source, previous } = await reviewInputs(r, cmd)
    await verifyReviewBefore(r, source, previous, cmd)
    const proof = cmd.action.type === 'clear' && !session ? await recordedBillProofs(r, source.card) : undefined
    const returns =
      proof && cmd.action.type === 'clear'
        ? await statementProofReturns(r, source, previous, proof, cmd.action.row)
        : undefined
    const overlay = new Overlay(r)
    for (const step of expanded) overlay.apply(await planWrite(overlay, step))
    const movement = await verifyReviewResult(overlay, source, previous, cmd)
    const review = reduceReview(source, previous, cmd, movement, await reviewLinkTolerance(r, cmd))
    overlay.docs.set(review.id, review)
    if (
      !session &&
      movement &&
      (cmd.action.type === 'link' || cmd.action.type === 'post') &&
      (cmd.action.type === 'link' ? cmd.action.as : cmd.action.posting.kind) === 'payment'
    ) {
      const e = await overlay.entry(movement.entry)
      if (e) {
        const rows = cmd.action.rows.map((ref) => source.data.rows.find((row) => row.id === ref.row)!)
        must(
          !(await statementPaymentTarget(overlay, source, review.cycle, e, rows)),
          'Confirm the prior bill settlement together from Validate.',
        )
      }
    }
    if (proof) await protectRecordedBillProof(overlay, proof, undefined, returns)
    const patch = overlay.result()
    if (!session) await assertStatementCheckpoints(r, patch)
    return patch
  }
  if (cmd.type === 'batch' || cmd.type === 'correct' || cmd.type === 'delete' || cmd.type === 'restore') {
    validDay(cmd.day)
    must(cmd.day <= today(), 'Actual correction or batch confirmations cannot be future dated.')
    key(cmd.id)
    label(cmd.label)
    const overlay = new Overlay(r),
      was = cmd.type === 'restore' ? await comeback(r, (await r.entry(cmd.entry))!) : undefined
    for (const step of expanded) overlay.apply(await planWrite(overlay, step, was))
    if (cmd.type === 'correct')
      overlay.docs.set(cmd.id, {
        type: 'correction',
        id: cmd.id,
        original: cmd.entry,
        reversal: expanded[0].id,
        replacement: expanded[1]?.id,
        day: cmd.day,
        reason: correctionReason(cmd),
      })
    if (cmd.type === 'delete') {
      const id = 'deletion:' + cmd.entry
      overlay.docs.set(id, { type: 'deletion', id, entry: cmd.entry, reversal: expanded[0].id, day: cmd.day })
    }
    if (cmd.type === 'restore') {
      const id = 'deletion:' + cmd.entry,
        d = (await overlay.document<Deletion>(id))!,
        next = expanded[0].id
      overlay.docs.set(id, { ...d, restored: next })
      // Receipts follow the entry that counts.
      const original = (await overlay.entry(cmd.entry))!,
        restored = overlay.entries.get(next),
        receipts = entryReceipts(original)
      if (restored && receipts.length) {
        for (const receipt of receipts) {
          const link = await overlay.document<ReceiptLink>('receipt-link:' + receipt)
          if (link) overlay.docs.set(link.id, { ...link, entry: next })
        }
        overlay.entries.set(next, { ...restored, receipt: receipts[0], receipts })
        overlay.entries.set(original.id, { ...original, receipt: undefined, receipts: [] })
      }
    }
    return overlay.result()
  }
  if (cmd.type === 'receipt-add' || cmd.type === 'receipt-remove') {
    validDay(cmd.day)
    must(cmd.day <= today(), 'Receipt history cannot be future dated.')
    key(cmd.id)
    key(cmd.attachment)
    label(cmd.label)
    const entry = await r.entry(cmd.entry)
    must(entry, 'The posting could not be found.')
    const active = entryReceipts(entry)
    const id = 'receipt-link:' + cmd.attachment
    const old = await r.document<Document>(id)
    if (cmd.type === 'receipt-add') {
      must(
        cmd.receipt === cmd.attachment && !active.includes(cmd.attachment) && active.length < 20 && !old,
        'Choose a new attachment (up to twenty per entry).',
      )
      active.push(cmd.attachment)
      return {
        docs: [{ type: 'receipt-link', id, entry: entry.id, receipt: cmd.attachment, added: cmd.day }],
        entry: { ...entry, receipt: active[0], receipts: active },
      }
    }
    must(!cmd.receipt && active.includes(cmd.attachment), 'That receipt is not attached to this entry.')
    const next = active.filter((x) => x !== cmd.attachment)
    return {
      docs: [
        {
          ...(old?.type === 'receipt-link' ? old : {}),
          type: 'receipt-link',
          id,
          entry: entry.id,
          receipt: cmd.attachment,
          added: old?.type === 'receipt-link' ? old.added : entry.day,
          removed: cmd.day,
        },
      ],
      entry: { ...entry, receipt: next[0], receipts: next },
      removeReceipts: [cmd.attachment],
    }
  }
  return planWrite(r, cmd)
}
