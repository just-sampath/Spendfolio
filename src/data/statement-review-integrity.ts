import type {
  Command,
  Correction,
  Day,
  Deletion,
  Document,
  Entry,
  Id,
  Patch,
  Reader,
  Reversed,
  Rollup,
} from '../domain/model'
import { sameImportPeriod, specialStatementRow, statementImportId } from '../domain/statement-import'
import type { StatementImport } from '../domain/statement-import'
import { canonical, must, sum, today } from '../domain/math'
import { cardDelta } from '../domain/statements'
import {
  billAgrees,
  canDiscardStatementReview,
  isReviewLink,
  movementEvidence,
  overlaps,
  reduceReview,
  replayRecordedReviewChild,
  reviewId,
  sameCycle,
  sourceRow,
  targetBill,
  targetEntry,
  validateMovement,
  validateReviewCommand,
} from '../domain/statement-reconciliation'
import { dayDistance } from '../domain/statement-rows'
import type { StatementReconciliation, StatementReviewCommand } from '../domain/statement-reconciliation'
import { reviewEmiActual, reviewLineage } from '../domain/statement-reconciliation-work'
import { planWrite } from '../domain/ledger'
import { expandedCommands, planOperation } from '../domain/journal-operations'
import { planStatementSession } from '../domain/statement-session'
import { referenceTerms, term } from './references'
import type { Operation } from './repository'

const need = (ok: unknown, text: string): void => must(ok, 'Book integrity: ' + text + ' Nothing was replaced.')
interface Event<T> {
  command: T
  revision: number
}
type BillCommand = Extract<Command, { type: 'statement' | 'statement-withdraw' }>
type Linked = Pick<Reader, 'document' | 'entry'>
/** A fixed historic purchase shape had no issuer provenance bit. Verify every
 * financial field and only recognize old counter-movement audits here, never
 * in live matching or posting. Missing provenance must not authorize moving
 * an actual installment to a different journal date. */
function historicalCounterMovement(
  source: StatementImport,
  review: StatementReviewCommand,
  saved: Command | undefined,
) {
  const a = review.action
  if (
    a.type !== 'post' ||
    a.posting.kind !== 'purchase' ||
    saved?.type !== 'purchase' ||
    saved.issuerImport !== undefined ||
    a.rows.length !== 1 ||
    a.rows[0].component !== undefined
  )
    return false
  const row = sourceRow(source, a.rows[0].row),
    p = a.posting
  if (
    row.kind !== 'purchase' ||
    row.direction !== 'charge' ||
    !specialStatementRow(row) ||
    p.day !== row.day ||
    p.day > review.day ||
    p.category === 'fees' ||
    Object.keys(p).some((k) => !['kind', 'day', 'time', 'label', 'category', 'shares', 'project'].includes(k))
  )
    return false
  const prior: Command = {
    type: 'purchase',
    id: review.id + ':posting',
    day: p.day,
    time: p.time,
    manual: true,
    label: p.label.trim(),
    funding: [{ account: source.card, amount: row.amount }],
    category: p.category,
    shares: p.shares ?? [],
    ...(p.project ? { project: p.project } : {}),
  }
  return canonical(prior) === canonical(saved)
}

/** Authenticate current review documents by replaying their compact decision
 * history, and validate the actual movements, statement witnesses, and CAS
 * children independently. Live amounts/row status are never trusted from a backup. */
export class ReviewIntegrity {
  readonly reviews: Event<StatementReviewCommand>[] = []
  readonly children = new Map<Id, Event<Command>[]>()
  readonly billHistory = new Map<Id, Event<BillCommand>[]>()
  readonly imports = new Map<Id, number>()
  readonly discards = new Map<Id, number>()
  readonly reactivations = new Map<Id, { next: Id; revision: number }>()
  readonly hasReviews: boolean
  constructor(
    readonly docs: Map<Id, Document>,
    readonly read: Linked,
  ) {
    this.hasReviews = [...docs.values()].some((d) => d.type === 'statement-reconciliation')
  }
  see(c: Command, revision: number, parent?: Id, attachment?: string) {
    if (c.type === 'statement-review') {
      need(
        !attachment && !c.receipt && c.expectedRevision + 1 === revision,
        'Invalid statement review operation or revision.',
      )
      if (!parent) this.reviews.push({ command: c, revision })
    }
    if (c.type === 'statement-import') this.imports.set(c.staged.id, revision)
    if (c.type === 'statement-import-reactivate') {
      const from = this.docs.get(c.previous)
      must(
        from?.type === 'statement-import' && !this.reactivations.has(c.previous),
        'Book integrity: A discarded statement placement cannot be reused twice. Nothing was replaced.',
      )
      const next = statementImportId(from.sourceHash, c.id)
      this.imports.set(next, revision)
      this.reactivations.set(c.previous, { next, revision })
    }
    if (c.type === 'statement-import-discard') {
      const s = this.docs.get(c.importId)
      need(
        !this.discards.has(c.importId) &&
          s?.type === 'statement-import' &&
          s.discarded?.operation === c.id &&
          s.discarded.day === c.day,
        'A discarded statement does not match its audit operation.',
      )
      this.discards.set(c.importId, revision)
    }
    if (this.hasReviews && (c.type === 'statement' || c.type === 'statement-withdraw')) {
      const id = c.type === 'statement' ? c.statement.id : c.statement,
        history = this.billHistory.get(id) ?? []
      history.push({ command: c, revision })
      this.billHistory.set(id, history)
    }
  }
  addChild(parent: Id, command: Command, revision: number) {
    const children = this.children.get(parent) ?? []
    children.push({ command, revision })
    this.children.set(parent, children)
  }
  private async historicalRounding(id: Id, card: Id, through: number) {
    let close: string | undefined,
      total = 0
    for (const { command: c, revision } of this.billHistory.get(id) ?? []) {
      if (revision > through) break
      if (c.type === 'statement-withdraw') {
        total = 0
        close = undefined
        continue
      }
      if (c.statement.close !== close) {
        total = 0
        close = c.statement.close
      }
      const e = await this.read.entry(c.id)
      if (e?.kind === 'statement-rounding' && e.linked === id && e.day === close)
        total = sum([total, -cardDelta(e, card)])
    }
    return total
  }
  private async effectiveAt(id: Id, through: number, revisionOf: (id: Id) => number | undefined) {
    const seen = new Set<Id>()
    for (let current: Id | undefined = id; current;) {
      need(!seen.has(current) && seen.size < 2048, 'A reviewed posting has an invalid correction history.')
      seen.add(current)
      const e = await this.read.entry(current),
        created = revisionOf(current)
      if (!e || (created !== undefined && created > through)) return
      const marker = await this.read.document<Reversed>('reversed:' + current)
      if (!marker || (revisionOf(marker.by) ?? 0) > through) return current
      if (e.voided?.how === 'deleted') current = (await this.read.document<Deletion>('deletion:' + current))?.restored
      else if (e.voided?.how === 'corrected')
        current = (await this.read.document<Correction>(marker.by.replace(/:reversal$/, '')))?.replacement
      else return
    }
  }
  async validate(revisionOf: (id: Id) => number | undefined, check: () => void) {
    const records = new Map<Id, StatementReconciliation>(),
      revisions = new Set<number>(),
      active = new Map<string, Id>()
    const last = new Map<Id, StatementReviewCommand>(),
      createdBill = new Set<Id>()
    const discardAt = (id: Id) => this.discards.get(id) ?? Infinity
    const publishedSources = [...this.docs.values()].filter((x): x is StatementImport => x.type === 'statement-import')
    const activeHashes = new Set<string>()
    for (const s of publishedSources) {
      check()
      if (!s.discarded) {
        need(!activeHashes.has(s.sourceHash), 'The same source bytes have multiple active review placements.')
        activeHashes.add(s.sourceHash)
        continue
      }
      const discarded = this.discards.get(s.id),
        handoff = this.reactivations.get(s.id)
      need(
        (this.imports.get(s.id) ?? Infinity) < (discarded ?? -Infinity),
        'A discarded statement is missing a later audit operation.',
      )
      need(
        s.discarded.reusedBy === handoff?.next &&
          (!handoff || (discarded! < handoff.revision && this.imports.get(handoff.next) === handoff.revision)),
        'A reused statement is missing a later reactivation audit.',
      )
    }
    this.reviews.sort((a, b) => a.revision - b.revision)
    for (const history of this.billHistory.values()) history.sort((a, b) => a.revision - b.revision)
    for (const { command: c, revision } of this.reviews) {
      check()
      need(!revisions.has(revision), 'Two review operations claim the same vault revision.')
      revisions.add(revision)
      const s = this.docs.get(c.importId),
        old = records.get(c.importId)
      must(
        s?.type === 'statement-import' && (this.imports.get(s.id) ?? Infinity) < revision && revision < discardAt(s.id),
        'Book integrity: A review has no active source at its audit revision. Nothing was replaced.',
      )
      validateReviewCommand(c, s, old)
      const child = this.children.get(c.id) ?? [],
        historic = child.length === 1 && historicalCounterMovement(s, c, child[0].command)
      const expected = historic ? child[0].command : replayRecordedReviewChild(s, old, c)
      need(
        expected
          ? child.length === 1 && child[0].revision === revision && canonical(child[0].command) === canonical(expected)
          : child.length === 0,
        'A statement review is missing its exact atomic child or has an unexpected posting.',
      )
      const a = c.action
      last.set(s.id, c)
      if (a.type === 'record-bill') createdBill.add(s.id)
      if (a.type === 'cycle') {
        if (old && !sameCycle(old.cycle, a.cycle))
          for (const origin of old.origins)
            need(
              !(await this.effectiveAt(origin.entry, c.expectedRevision, revisionOf)),
              'A review changed its confirmed cycle while a source posting was still active.',
            )
        need(
          dayDistance(a.cycle.start, a.cycle.close) <= 93 &&
            ![...records.values()].some(
              (x) =>
                x.card === s.card && x.source !== s.id && discardAt(x.source) >= revision && overlaps(x.cycle, a.cycle),
            ),
          'A statement review overlaps another confirmed review cycle.',
        )
        need(
          !publishedSources.some(
            (x) =>
              x.card === s.card &&
              x.id !== s.id &&
              (this.imports.get(x.id) ?? Infinity) < revision &&
              discardAt(x.id) >= revision &&
              sameImportPeriod(x.data.period, a.cycle),
          ),
          'A review duplicates a different staged PDF cycle.',
        )
      }
      if (a.type === 'dismiss' || a.type === 'post' || a.type === 'link') {
        const rows = new Set(a.type === 'dismiss' ? [a.row] : a.rows.map((ref) => ref.row))
        need(
          !old?.decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => rows.has(ref.row))),
          'A later statement decision overwrote an active link without clearing it.',
        )
      }
      if (a.type === 'post' && old) {
        const rows = new Set(a.rows.map((x) => x.row))
        for (const origin of old.origins.filter((x) => x.rows.some((row) => rows.has(row))))
          need(
            !(await this.effectiveAt(origin.entry, c.expectedRevision, revisionOf)),
            'A live source posting was duplicated after its review decision was cleared.',
          )
      }
      let evidence
      const id = targetEntry(c)
      if (id) {
        const e = await this.read.entry(id),
          recorded = revisionOf(id)
        must(
          e && (a.type === 'post' ? recorded === revision : recorded !== undefined && recorded < revision),
          'Book integrity: A review has a missing movement or points to a future posting. Nothing was replaced.',
        )
        const marker = await this.read.document<Reversed>('reversed:' + id)
        need(
          !marker || (revisionOf(marker.by) ?? 0) > revision,
          'A review linked to a movement that was already cancelled.',
        )
        if (a.type === 'post' || a.type === 'link') {
          validateMovement(
            s,
            a.rows,
            a.type === 'post' ? a.posting.kind : a.as,
            e,
            await reviewEmiActual(this.read, e, s.card),
          )
          evidence = movementEvidence(e, s.card)
        }
        need(!active.has(s.card + '|' + id), 'A card movement is assigned to more than one source row.')
      }
      const associated = targetBill(c)
      if (associated && old && (a.type === 'attach-bill' || a.type === 'record-bill')) {
        need(
          !old.bill && ![...records.values()].some((x) => x.source !== s.id && x.bill?.id === associated),
          'A bill was attached twice or replaced without detaching it.',
        )
        const bill = this.docs.get(associated)
        must(
          bill?.type === 'statement' && bill.card === s.card,
          'Book integrity: A review has no matching statement document. Nothing was replaced.',
        )
        const history = this.billHistory.get(associated) ?? [],
          prior = history.filter((x) => x.revision <= revision).at(-1)
        if (prior?.command.type === 'statement') {
          const facts = { ...bill, ...prior.command.statement }
          need(
            billAgrees(facts, s, old.cycle) &&
              (a.type === 'record-bill' ? prior.revision === revision : prior.revision < revision),
            'Statement review dates, amounts or chronology differ from the recorded issuer bill.',
          )
        } else need(false, 'A statement review refers to a bill that was withdrawn or missing at confirmation.')
        if (a.type === 'attach-bill' && a.rounding !== undefined && prior?.command.type === 'statement')
          need(
            (await this.historicalRounding(associated, s.card, revision)) === a.rounding,
            'An attached review confirms rounding that was not posted on this bill.',
          )
        if (a.type === 'record-bill') {
          const e = await this.read.entry(expected!.id)
          need(
            a.rounding === undefined
              ? !e
              : e?.kind === 'statement-rounding' &&
                  e.linked === associated &&
                  e.day === old.cycle.close &&
                  cardDelta(e, s.card) === -a.rounding,
            'A reviewed bill is missing the exact separately posted issuer adjustment.',
          )
        }
      }
      const now = reduceReview(s, old, c, evidence)
      for (const d of old?.decisions.filter(isReviewLink) ?? []) active.delete(s.card + '|' + d.movement.entry)
      for (const d of now.decisions.filter(isReviewLink)) active.set(s.card + '|' + d.movement.entry, now.source)
      records.set(s.id, now)
    }
    for (const d of this.docs.values())
      if (d.type === 'statement-reconciliation') {
        need(
          d.id === reviewId(d.source) && d.updatedOn <= today() && canonical(d) === canonical(records.get(d.source)),
          'Statement reconciliation differs from its confirmed decision history.',
        )
      }
    const effective = new Set<string>()
    for (const x of records.values()) {
      check()
      need(this.docs.get(x.id)?.type === 'statement-reconciliation', 'A statement review decision record is missing.')
      const s = this.docs.get(x.source) as StatementImport
      if (s.discarded) {
        need(
          s.discarded.day >= x.updatedOn && canDiscardStatementReview(x, last.get(s.id)) && !createdBill.has(s.id),
          'A discarded source has row decisions, postings or a bill review.',
        )
        continue
      }
      need(
        !publishedSources.some(
          (s) => s.card === x.card && s.id !== x.source && !s.discarded && sameImportPeriod(s.data.period, x.cycle),
        ),
        'Two saved PDF sources claim the same confirmed card cycle.',
      )
      const liveOrigins = new Set<Id>()
      for (const origin of x.origins) {
        check()
        const effective = await reviewLineage(this.read, origin.entry)
        if (!effective.current) continue
        for (const row of origin.rows) {
          need(!liveOrigins.has(row), 'An old source posting and its replacement are both active.')
          liveOrigins.add(row)
        }
      }
      for (const d of x.decisions.filter(isReviewLink)) {
        check()
        const { current } = await reviewLineage(this.read, d.movement.entry)
        if (!current) continue
        const k = x.card + '|' + current
        need(!effective.has(k), 'Two source decisions claim the same current movement after restoration or correction.')
        effective.add(k)
      }
    }
  }
}

/** Restore only: reconstruct the book without changing the live Vault. Temporary
 * indexes keep each replayed movement scoped to its own account and related
 * documents. Operation IDs and revisions remain the historical ones. */
class StatementReplay implements Reader {
  readonly docs = new Map<Id, Document>()
  readonly entries = new Map<Id, Entry>()
  private readonly rolls = new Map<string, Rollup>()
  private readonly ops = new Map<Id, Operation>()
  private readonly byType = new Map<string, Set<Id>>()
  private readonly byRef = new Map<string, Set<Id>>()
  private readonly byAccount = new Map<Id, Set<Id>>()
  private readonly byLinked = new Map<Id, Set<Id>>()
  private index(m: Map<string, Set<Id>>, key: string, id: Id, add: boolean) {
    const set = m.get(key)
    if (add) {
      if (set) set.add(id)
      else m.set(key, new Set([id]))
    } else if (set) {
      set.delete(id)
      if (!set.size) m.delete(key)
    }
  }
  async document<T extends Document>(id: Id) {
    return structuredClone(this.docs.get(id) as T | undefined)
  }
  async entry(id: Id) {
    return structuredClone(this.entries.get(id))
  }
  async month(m: string) {
    return structuredClone(this.rolls.get(m))
  }
  async list<T extends Document>(kind: T['type']) {
    return structuredClone([...(this.byType.get(kind) ?? [])].map((id) => this.docs.get(id) as T))
  }
  async related<T extends Document>(kind: T['type'], field: string, value: Id) {
    return structuredClone(
      [...(this.byRef.get(term(field, value)) ?? [])]
        .map((id) => this.docs.get(id))
        .filter((d) => d?.type === kind) as T[],
    )
  }
  /** The journal's own reading order: months from the oldest, and the newest
   * entry first inside each. A bill keeps what its dates released in this order. */
  private datedEntries(ids: ReadonlySet<Id> | undefined, from: Day, through: Day) {
    const order = (entry: Entry) => entry.day.slice(-2) + ':' + entry.id
    const entries = [...(ids ?? [])]
      .map((id) => this.entries.get(id)!)
      .filter((entry) => entry.day >= from && entry.day <= through)
    return structuredClone(
      entries.sort((a, b) => a.day.slice(0, 7).localeCompare(b.day.slice(0, 7)) || (order(a) < order(b) ? 1 : -1)),
    )
  }
  async movements(account: Id, from: Day, through: Day) {
    return this.datedEntries(this.byAccount.get(account), from, through)
  }
  async linkedEntries(linked: Id, from: Day, through: Day) {
    return this.datedEntries(this.byLinked.get(linked), from, through)
  }
  async recorded(id: Id) {
    return structuredClone(this.ops.get(id)?.command)
  }
  async operationRevision(id: Id) {
    return this.ops.get(id)?.revision
  }
  apply(p: Patch, operations: readonly Operation[]) {
    const remove = (id: Id) => {
      const old = this.docs.get(id)
      if (!old) return
      this.docs.delete(id)
      this.index(this.byType, old.type, id, false)
      for (const ref of referenceTerms('documents', old)) this.index(this.byRef, ref, id, false)
    }
    for (const d of p.docs) {
      remove(d.id)
      this.docs.set(d.id, d)
      this.index(this.byType, d.type, d.id, true)
      for (const ref of referenceTerms('documents', d)) this.index(this.byRef, ref, d.id, true)
    }
    for (const id of p.removeDocs ?? []) remove(id)
    for (const entry of p.entries ?? (p.entry ? [p.entry] : [])) {
      const prior = this.entries.get(entry.id)
      for (const leg of prior?.legs ?? [])
        if (!leg.account.startsWith('@')) this.index(this.byAccount, leg.account, entry.id, false)
      if (prior?.linked) this.index(this.byLinked, prior.linked, entry.id, false)
      this.entries.set(entry.id, entry)
      for (const leg of entry.legs)
        if (!leg.account.startsWith('@')) this.index(this.byAccount, leg.account, entry.id, true)
      if (entry.linked) this.index(this.byLinked, entry.linked, entry.id, true)
    }
    for (const r of p.rollups ?? (p.rollup ? [p.rollup] : [])) this.rolls.set(r.month, r)
    for (const op of operations) this.ops.set(op.command!.id, op)
  }
}

/** What an entry did to its accounts, and to the bills it counts towards. Its
 * wording is left out: it moves no money. */
const effect = ({ legs, statement, statementAllocations, statementCredit, nextCycle }: Entry) => ({
  legs,
  statement,
  statementAllocations,
  statementCredit,
  nextCycle,
})

/** An authenticated archive can contain many atomic child commands in the same
 * revision. Re-derive them with the production code from the prior book, and
 * verify the final effects, not merely the operation IDs and recorded amounts. */
export async function verifyStatementSessions(
  operations: readonly Operation[],
  currentDoc: (id: Id) => Document | undefined,
  currentEntry: (id: Id) => Promise<Entry | undefined>,
  check: () => void,
) {
  const roots: Operation[] = [],
    byRevision = new Map<number, Operation[]>(),
    used = new Set<Id>()
  for (const op of operations) {
    must(
      op.command && op.revision !== undefined && !used.has(op.command.id),
      'Book integrity: Duplicate or missing statement audit command. Nothing was replaced.',
    )
    used.add(op.command.id)
    if (op.parent) {
      const bucket = byRevision.get(op.revision) ?? []
      bucket.push(op)
      byRevision.set(op.revision, bucket)
    } else roots.push(op)
  }
  roots.sort((a, b) => a.revision! - b.revision!)
  const replay = new StatementReplay(),
    affectedEntries = new Set<Id>(),
    affectedDocs = new Set<Id>()
  let prior = 0
  for (const op of roots) {
    check()
    const c = op.command!,
      revision = op.revision!,
      saved = byRevision.get(revision) ?? [],
      session = c.type === 'statement-session'
    need(revision > prior, 'Two commands were recorded as the same top-level statement revision.')
    prior = revision
    byRevision.delete(revision)
    if (session || c.type === 'statement-review' || (c.type === 'batch' && c.expectedRevision !== undefined))
      need(c.expectedRevision === revision - 1, 'A statement confirmation did not use its reviewed book revision.')
    need(
      !c.issuerImport &&
        c.type !== 'emi-adopt' &&
        c.type !== 'emi-tax' &&
        c.type !== 'statement-payment-allocation' &&
        !(c.type === 'reversal' && c.statementUndo),
      'An issuer mutation was recorded outside its statement confirmation.',
    )
    let patch: Patch, steps: { command: Command; parent: Id }[]
    if (session) {
      const planned = await planStatementSession(replay, c)
      patch = planned.patch
      steps = planned.steps
    } else {
      const staged =
        c.type === 'statement-review' &&
        c.action.type === 'post' &&
        c.action.posting.kind === 'purchase' &&
        saved.length === 1
          ? await replay.document<StatementImport>(c.importId)
          : undefined
      const savedCommand = saved[0]?.command
      const previous = staged ? await replay.document<StatementReconciliation>(reviewId(staged.id)) : undefined
      if (
        staged &&
        previous &&
        !staged.discarded &&
        c.type === 'statement-review' &&
        c.action.type === 'post' &&
        savedCommand &&
        historicalCounterMovement(staged, c, savedCommand)
      ) {
        validateReviewCommand(c, staged, previous)
        const rows = new Set(c.action.rows.map((x) => x.row))
        need(
          !previous.decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => rows.has(ref.row))),
          'An archived counter-movement would replace a prior live decision.',
        )
        for (const origin of previous.origins)
          if (origin.rows.some((row) => rows.has(row)))
            need(
              !(await reviewLineage(replay, origin.entry)).current,
              'An archived counter-movement duplicated an existing posting.',
            )
        patch = await planWrite(replay, savedCommand)
        must(patch.entry, 'Book integrity: A historical purchase has no actual posting. Nothing was replaced.')
        validateMovement(staged, c.action.rows, c.action.posting.kind, patch.entry)
        patch.docs.push(reduceReview(staged, previous, c, movementEvidence(patch.entry, staged.card)))
        steps = [{ command: savedCommand, parent: c.id }]
      } else {
        const expanded = await expandedCommands(replay, c)
        patch = await planOperation(replay, c, expanded)
        steps = expanded.map((command) => ({ command, parent: c.id }))
      }
    }
    const savedById = new Map(saved.map((s) => [s.command!.id, s]))
    need(
      saved.length === steps.length &&
        steps.every((x) => {
          const entry = savedById.get(x.command.id)
          return (
            entry?.parent === x.parent && !entry.attachmentHash && canonical(entry.command) === canonical(x.command)
          )
        }),
      'An atomic statement step is missing, altered or routed to the wrong parent.',
    )
    if (c.receipt && op.attachmentHash) {
      const id = 'receipt-link:' + c.receipt,
        final = currentDoc(id)
      const posting = (patch.entries ?? (patch.entry ? [patch.entry] : [])).find(
        (e) => e.receipt === c.receipt || e.receipts?.includes(c.receipt!),
      )
      must(
        final?.type === 'receipt-link' && posting,
        'Book integrity: An archived attachment has no owner in the replay. Nothing was replaced.',
      )
      patch.docs = [
        ...patch.docs.filter((d) => d.id !== id),
        {
          type: 'receipt-link',
          id,
          receipt: c.receipt,
          entry: posting.id,
          added: c.day,
          name: final.name,
          mime: final.mime,
          size: final.size,
        },
      ]
    }
    if (
      session ||
      c.type === 'statement-review' ||
      c.type === 'statement-preferences' ||
      c.type === 'card-closing-preference'
    ) {
      for (const d of patch.docs) affectedDocs.add(d.id)
      for (const id of patch.removeDocs ?? []) affectedDocs.add(id)
      for (const e of patch.entries ?? (patch.entry ? [patch.entry] : [])) affectedEntries.add(e.id)
    }
    replay.apply(patch, [op, ...saved])
  }
  need(!byRevision.size, 'A statement audit child has no root revision.')
  for (const id of affectedDocs) {
    check()
    need(
      canonical(replay.docs.get(id)) === canonical(currentDoc(id)),
      'A statement effect differs from its audited state.',
    )
  }
  for (const d of replay.docs.values()) {
    if (d.type !== 'statement' || affectedDocs.has(d.id)) continue
    check()
    need(
      canonical(currentDoc(d.id)) === canonical(d),
      'A saved closing-payment snapshot differs from its audited state.',
    )
  }
  // Totals that agree with each other can still contradict the payments and
  // credits as they were recorded, so every entry is compared with its replay.
  const replayed = [...replay.entries.values()]
  for (let i = 0; i < replayed.length; i += 512) {
    check()
    const rows = replayed.slice(i, i + 512),
      current = await Promise.all(rows.map((e) => currentEntry(e.id)))
    for (const [n, e] of rows.entries()) {
      const saved = current[n],
        part = affectedEntries.has(e.id) ? (x: Entry) => x : effect
      need(
        saved && canonical(part(e)) === canonical(part(saved)),
        'A statement posting differs from its audited state.',
      )
    }
  }
}
