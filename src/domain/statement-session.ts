import type {
  Account,
  BillLink,
  CardComponents,
  CashbackExpectation,
  Catalog,
  Claim,
  Command,
  Entry,
  Id,
  Meta,
  Patch,
  Plan,
  Reader,
  Statement,
} from './model'
import { Overlay, expandedCommands, planOperation } from './journal-operations'
import { defaultCatalog } from './model'
import { assertStatementCheckpoints, statementExternalDependents } from './ledger/checkpoints'
import { addMonths, canonical, dateName, key, label, LAST_DAY, must, today, validDay, validTime } from './math'
import { hasCashbackExpectation } from './rewards'
import { cardDelta, live } from './statements'
import {
  isReviewLink,
  reduceReview,
  requireSupportedRows,
  reviewId,
  sourceRow,
  validateReviewCommand,
} from './statement-reconciliation'
import type {
  ReviewAction,
  ReviewPosting,
  ReviewRowRef,
  StatementReconciliation,
  StatementReviewCommand,
} from './statement-reconciliation'
import {
  printedReviewCycle,
  readStatementReview,
  reviewLineage,
  verifyReviewResult,
  recordedBillProofs,
  protectRecordedBillProof,
  statementProofReturns,
  statementPaymentTarget,
  issuerIdentityForPlan,
  assertUnreservedStatementMove,
  reviewLinkTolerance,
} from './statement-reconciliation-work'
import type { ReviewView } from './statement-reconciliation-work'
import { statementTime, normalizeMerchant, sourceClosingRule, sameOrOneGlyphName } from './statement-validation'
import {
  confirmedIssuerPlan,
  conversionCandidates,
  conversionFirstOptions,
  hasConversionPurchaseClaim,
  installmentEvidence,
  loanReference,
  statementInstallmentLabel,
} from './statement-emi'
import type { IssuerPlanInput } from './statement-emi'
import type { StatementImport } from './statement-import'

export interface BulkStatementRow {
  row: Id
  time: string
  name: string
  category?: Id
  timeFilled?: true
}
export type StatementSessionAction =
  | { type: 'review'; action: ReviewAction }
  | { type: 'add'; rows: BulkStatementRow[]; includeMatches: boolean }
  | { type: 'correct'; row: Id; entry: Id }
  | { type: 'undo' }
  | { type: 'move-opening' }
  | { type: 'move-next'; entry: Id }
  | { type: 'adopt'; terms: IssuerPlanInput; posting: InstallmentAction; openingChecked: true }
  | {
      type: 'convert'
      terms: IssuerPlanInput
      purchase: Id
      row: Id
      time: string
      timeFilled?: true
      posting?: InstallmentAction
    }
export interface InstallmentAction {
  rows: ReviewRowRef[]
  time: string
  timeFilled?: true
  components?: CardComponents
  remaining?: number
}
export type StatementSessionCommand = Meta & {
  type: 'statement-session'
  importId: Id
  expectedRevision: number
  action: StatementSessionAction
}
export type SessionStep = { command: Command; parent: Id }
const stepId = (root: Id, i: number) => root + ':s' + String(i).padStart(4, '0')
export const sameSessionStep = (root: Id, id: Id) =>
  id.startsWith(root + ':s') && /^\d{4}$/.test(id.slice(root.length + 2))
const internals = ['reset', 'track', 'track-move', 'track-payment', 'track-conversion']
export const internalReviewAction = (a: ReviewAction) =>
  internals.includes(a.type) || (a.type === 'link' && Boolean(a.correction || a.ownsPosting))
export function validateStatementSession(cmd: StatementSessionCommand) {
  key(cmd.id)
  key(cmd.importId)
  validDay(cmd.day)
  label(cmd.label)
  must(
    cmd.day <= today() && Number.isSafeInteger(cmd.expectedRevision) && cmd.expectedRevision >= 0,
    'Invalid statement confirmation or revision.',
  )
  must(
    Object.keys(cmd).every((k) => ['type', 'id', 'day', 'label', 'importId', 'expectedRevision', 'action'].includes(k)),
    'Invalid statement confirmation fields.',
  )
  const a = cmd.action
  must(
    a && ['review', 'add', 'correct', 'undo', 'adopt', 'convert', 'move-next', 'move-opening'].includes(a.type),
    'Choose a statement action.',
  )
  if (a.type === 'add') {
    must(
      Array.isArray(a.rows) &&
        a.rows.length <= 1500 &&
        typeof a.includeMatches === 'boolean' &&
        new Set(a.rows.map((x) => x.row)).size === a.rows.length,
      'Choose each requested statement row only once.',
    )
    for (const x of a.rows) {
      key(x.row)
      label(x.name)
      validTime(x.time)
      if (x.category !== undefined) key(x.category)
      must(x.timeFilled === undefined || x.timeFilled === true, 'Invalid filled-in time.')
    }
  } else if (a.type === 'correct') {
    key(a.row)
    key(a.entry)
  } else if (a.type === 'move-next') key(a.entry)
  else if (a.type === 'adopt' || a.type === 'convert') {
    if (a.type === 'adopt')
      must(
        a.openingChecked === true,
        'Confirm the card opening balance does not already include this unbilled principal.',
      )
    else {
      key(a.purchase)
      key(a.row)
      validTime(a.time)
    }
    if (a.posting) {
      must(
        Array.isArray(a.posting.rows) && a.posting.rows.length > 0 && a.posting.rows.length <= 24,
        'Select the actual printed installment.',
      )
      validTime(a.posting.time)
    }
  } else if (a.type === 'review')
    must(!internalReviewAction(a.action), 'This action must come from the associated statement operation.')
}
export async function simpleAmountCorrection(r: Reader, source: StatementImport, id: Id) {
  const e = await r.entry(id)
  if (
    !e ||
    e.kind !== 'purchase' ||
    e.voided ||
    e.hidden ||
    e.split?.length !== 1 ||
    e.split[0].account !== source.card ||
    e.own !== e.amount ||
    e.shares?.length ||
    e.rewardUse ||
    e.linked ||
    e.receipt ||
    e.receipts?.length ||
    e.statement ||
    e.nextCycle?.length ||
    e.occurrence ||
    e.category === 'fees'
  )
    return
  const [q, expectation] = await Promise.all([
    r.document<Claim>(id),
    r.document<CashbackExpectation>('cashback-expectation:' + id),
  ])
  if (
    !q ||
    q.reversed ||
    q.refunded ||
    q.cashback ||
    q.plans.length ||
    q.shares.length ||
    hasCashbackExpectation(expectation)
  )
    return
  return e
}
export interface StatementUndoPreview {
  entries: Entry[]
  corrected: Entry[]
  moved: { e: Entry; previous: Id[] }[]
  edited: number
  bill?: Statement
  blocked: string[]
  hasChanges?: boolean
}
function changedMetadata(e: Entry, recorded: Command) {
  return (
    e.label !== recorded.label ||
    e.day !== recorded.day ||
    e.time !== recorded.time ||
    e.timeFilled !== recorded.timeFilled ||
    e.merchant !== recorded.merchant ||
    e.note !== recorded.note ||
    canonical(e.tags ?? []) !== canonical(recorded.tags ?? []) ||
    Boolean(e.receipt || e.receipts?.length) !== Boolean(recorded.receipt) ||
    (recorded.type === 'purchase' && (e.category !== recorded.category || e.project !== recorded.project))
  )
}
export async function statementUndoPreview(
  r: Reader,
  view: Pick<ReviewView, 'review' | 'source'>,
): Promise<StatementUndoPreview> {
  const { review, source } = view,
    entries = new Map<Id, Entry>(),
    corrected: Entry[] = [],
    blocked: string[] = []
  let edited = 0
  const owned = [
    ...new Set([
      ...(review?.ownedEntries ?? []),
      ...(review?.origins ?? []).map((x) => x.entry),
      ...(review?.relatedEntries ?? []),
    ]),
  ]
  for (const id of owned) {
    const current = (await reviewLineage(r, id)).current
    if (current && !entries.has(current)) {
      const e = await r.entry(current)
      if (e) {
        entries.set(current, e)
        const recorded = await r.recorded?.(current)
        if (current !== id || (recorded && changedMetadata(e, recorded))) edited++
      }
    }
  }
  for (const c of review?.corrections ?? []) {
    const current = (await reviewLineage(r, c.replacement)).current,
      original = await r.entry(c.original)
    if (current === c.replacement && original) corrected.push(original)
    else if (original)
      blocked.push(
        original.label +
          (current
            ? ' was changed again after its amount was corrected.'
            : ' was deleted or reversed after its amount was corrected.'),
      )
  }
  const other = r.related
    ? await r.related<StatementReconciliation>('statement-reconciliation', 'card', source.card)
    : (await r.list<StatementReconciliation>('statement-reconciliation')).filter((x) => x.card === source.card)
  for (const d of other.filter((o) => o.source !== source.id))
    for (const link of d.decisions.filter(isReviewLink)) {
      const current = (await reviewLineage(r, link.movement.entry)).current
      if (current && entries.has(current))
        blocked.push(entries.get(current)!.label + ' is linked to another statement.')
    }
  const moved: StatementUndoPreview['moved'] = []
  for (const x of review?.movedCharges ?? []) {
    const e = await r.entry(x.entry),
      audit = await r.document<BillLink>(x.operation)
    if (e && entries.has(e.id)) continue
    if (
      !e ||
      e.voided ||
      audit?.type !== 'bill-link' ||
      audit.entry !== x.entry ||
      canonical(e.nextCycle ?? []) !== canonical([...(audit.previous.nextCycle ?? []), source.card]) ||
      e.statement ||
      other.some((o) => o.source !== source.id && o.decisions.some((d) => isReviewLink(d) && d.movement.entry === e.id))
    ) {
      blocked.push(
        (e?.label ?? 'A moved purchase') + ' was changed or linked to another bill. Review it before undoing.',
      )
    } else moved.push({ e, previous: audit.previous.nextCycle ?? [] })
  }
  const pending = review?.bill?.mode === 'record' ? await r.document<Statement>(review.bill.id) : undefined,
    bills = r.related
      ? await r.related<Statement>('statement', 'card', source.card)
      : (await r.list<Statement>('statement')).filter((s) => s.card === source.card)
  let bill = pending
  if (!bill || !live(bill))
    for (const candidate of bills) {
      if (!live(candidate) || !candidate.id.endsWith(':bill')) continue
      const op = await r.recorded?.(candidate.id.slice(0, -5))
      if (op?.type === 'statement-review' && op.importId === source.id && op.action.type === 'record-bill') {
        bill = candidate
        break
      }
    }
  if (bill && !live(bill)) bill = undefined
  if (bill) {
    const names = (await r.movements(source.card, bill.close, LAST_DAY))
      .filter(
        (e) =>
          !e.voided &&
          !e.hidden &&
          e.kind !== 'reversal' &&
          !entries.has(e.id) &&
          (e.statementAllocations?.some((a) => a.id === bill!.id) ||
            e.statementCredit?.id === bill!.id ||
            e.statement === bill!.id),
      )
      .map((e) => e.label)
    if (names.length)
      blocked.push(
        'This bill is used by ' + [...new Set(names)].slice(0, 5).join(', ') + '. Remove those links before undoing.',
      )
  }
  const extra: Entry[] = []
  for (const c of review?.corrections ?? []) {
    const e = await r.entry(c.replacement)
    if (e) extra.push(e)
  }
  for (const e of entries.values())
    if (e.kind === 'purchase') {
      const q = await r.document<Claim>(e.id)
      if (!q) continue
      for (const plan of q.plans) {
        const p = await r.document<Plan>(plan)
        if (
          p &&
          !p.cancelled &&
          ![...entries.values()].some((x) => x.kind === 'emi-adopt' && x.linked === p.id) &&
          ![...entries.values()].some((x) => x.kind === 'emi-convert' && x.linked === p.id)
        )
          blocked.push(e.label + ' is used by ' + p.name + '.')
      }
    }
  // The amount correction's replacement is also taken back, even though it
  // is not one of this source's directly posted entries.
  for (const entry of [...entries.values(), ...extra.filter((entry) => !entries.has(entry.id))])
    if (
      entry.kind === 'purchase' &&
      hasCashbackExpectation(await r.document<CashbackExpectation>('cashback-expectation:' + entry.id))
    )
      blocked.push(entry.label + ' has a cashback expectation attached.')
  blocked.push(
    ...(await statementExternalDependents(
      r,
      [...entries.values(), ...extra],
      new Set([...entries.keys(), ...extra.map((e) => e.id)]),
      { ignoreBill: bill?.id },
    )),
  )
  return {
    entries: [...entries.values()],
    corrected,
    moved,
    edited,
    bill,
    blocked: [...new Set(blocked)],
    hasChanges: Boolean(
      review &&
      !review.undone &&
      (review.decisions.length ||
        review.origins.length ||
        review.relatedEntries?.length ||
        review.corrections?.length ||
        review.movedCharges?.length ||
        review.allocatedPayments?.length ||
        review.provenLinks?.length ||
        review.bill),
    ),
  }
}
/** Plan against a private overlay; all child records and movements publish
 * only via the caller's single revision-pinned CAS. */
export async function planStatementSession(
  r: Reader,
  cmd: StatementSessionCommand,
): Promise<{ patch: Patch; steps: SessionStep[] }> {
  validateStatementSession(cmd)
  const source = await r.document<StatementImport>(cmd.importId)
  must(
    source?.type === 'statement-import' && !source.discarded,
    'Open an active statement before confirming a decision.',
  )
  const work = new Overlay(r, cmd.expectedRevision),
    steps: SessionStep[] = []
  let ordinal = 0
  const id = () => stepId(cmd.id, ordinal++),
    reviewCmd = (action: ReviewAction): StatementReviewCommand => ({
      type: 'statement-review',
      id: id(),
      day: cmd.day,
      label: 'Credit card statement review',
      importId: source.id,
      expectedRevision: cmd.expectedRevision,
      action,
    })
  const addStep = (command: Command, parent = cmd.id) => {
    steps.push({ command, parent })
    work.operations.set(command.id, command)
  }
  const apply = async (command: Command, fast = false) => {
    const child = await expandedCommands(work, command, true)
    if (fast && command.type === 'statement-review') {
      const before = await work.document<StatementReconciliation>(reviewId(source.id))
      validateReviewCommand(command, source, before)
      const a = command.action
      if (a.type === 'post' || a.type === 'link')
        requireSupportedRows(source, a.rows, a.type === 'post' ? a.posting.kind : a.as)
      for (const c of child) work.apply(await planOperation(work, c, [], true))
      const evidence = await verifyReviewResult(work, source, before, command)
      const d = reduceReview(source, before, command, evidence, await reviewLinkTolerance(work, command))
      work.docs.set(d.id, d)
    } else work.apply(await planOperation(work, command, child, true))
    addStep(command)
    for (const x of child) addStep(x, command.id)
    // The printed next bill may settle a different, prior bill. Do so using
    // one canonical allocation operation after the exact movement is bound.
    if (command.type === 'statement-review' && (command.action.type === 'link' || command.action.type === 'post')) {
      const d = await work.document<StatementReconciliation>(reviewId(source.id))
      const decision = d?.decisions.find((x) => isReviewLink(x) && x.operation === command.id)
      if (decision && isReviewLink(decision) && decision.as === 'payment') {
        const e = await work.entry(decision.movement.entry)
        const target =
          e &&
          d &&
          (await statementPaymentTarget(
            work,
            source,
            d.cycle,
            e,
            decision.rows.map((x) => sourceRow(source, x.row)),
          ))
        if (target) {
          const op = id()
          await apply({
            type: 'statement-payment-allocation',
            id: op,
            day: cmd.day,
            label: 'Apply printed prior-close repayment',
            entry: target.entry,
            bill: target.bill,
          })
          await apply(reviewCmd({ type: 'track-payment', entry: target.entry, operation: op }), true)
        }
      }
    }
  }
  const a = cmd.action
  let previous = await work.document<StatementReconciliation>(reviewId(source.id))
  if (!previous && !(a.type === 'review' && a.action.type === 'cycle')) {
    const cycle = printedReviewCycle(source)
    must(cycle, 'Confirm the missing billing dates first.')
    await apply(reviewCmd({ type: 'cycle', cycle }))
    previous = await work.document<StatementReconciliation>(reviewId(source.id))
  }
  if (a.type === 'review') {
    const proof = a.action.type === 'clear' ? await recordedBillProofs(work, source.card) : undefined
    const returns =
      proof && a.action.type === 'clear'
        ? await statementProofReturns(work, source, previous, proof, a.action.row)
        : undefined
    let action = a.action
    if (action.type === 'record-bill') {
      const account = await work.document<Account>(source.card)
      must(account, 'Choose the active card.')
      action = { ...action, closingDayNextBill: sourceClosingRule(account, source, previous!.cycle.close) }
    }
    await apply(reviewCmd(action))
    if (proof) await protectRecordedBillProof(work, proof, undefined, returns)
  } else if (a.type === 'add') {
    const v = await readStatementReview(work, source.id, cmd.expectedRevision),
      card = await work.document<Account>(source.card),
      vld = v.validation
    must(
      vld && card?.kind === 'card' && !card.archived && !v.report.flags.includes('cycle-overlap'),
      'Choose an active card and valid billing cycle before adding rows.',
    )
    const map = new Map(vld.items.map((x) => [x.row, x])),
      book = (await work.document<Catalog>('catalog')) ?? defaultCatalog()
    const selections = a.rows.map((form) => {
      const item = map.get(form.row)
      must(
        item?.status === 'missing' && item.autoKind,
        'A selected row is no longer safe to add. Review the statement again.',
      )
      const row = sourceRow(source, form.row),
        base = {
          day: row.day,
          time: form.time,
          label: form.name.trim(),
          merchant: row.description.slice(0, 100),
          ...(form.timeFilled ? { timeFilled: true as const } : {}),
        }
      if (form.timeFilled)
        must(
          !statementTime(row, source) && form.time === vld.preferences.missingTime,
          'This filled-in time does not agree with the preview.',
        )
      const posting: ReviewPosting =
        item.autoKind === 'purchase'
          ? { ...base, kind: 'purchase', category: form.category ?? 'other' }
          : { ...base, kind: item.autoKind }
      if (posting.kind === 'purchase')
        must(
          book.categories.some((c) => c.id === posting.category && !c.archived) && posting.category !== 'fees',
          'Choose an active purchase category.',
        )
      return { type: 'post' as const, rows: [{ row: form.row }], posting }
    })
    const links = a.includeMatches
      ? vld.items.flatMap((x) =>
          x.status === 'matched' && !x.committed && x.row && x.entry && x.as
            ? [{ type: 'link' as const, entry: x.entry.id, rows: [{ row: x.row }], as: x.as }]
            : [],
        )
      : []
    must(selections.length + links.length > 0, 'No new entries or exact matches are selected.')
    // The full exact matching graph has already been checked against the
    // pinned overlay, including source history and cardinality. Applying its
    // independently selected rows never reclassifies a later identical row
    // as the same entry created just moments earlier.
    for (const link of links) await apply(reviewCmd(link), true)
    for (const posting of selections) {
      const d = await work.document<StatementReconciliation>(reviewId(source.id))
      if (d?.decisions.some((x) => x.rows.some((ref) => ref.row === posting.rows[0].row)))
        await apply(reviewCmd({ type: 'clear', row: posting.rows[0].row }), true)
      await apply(reviewCmd(posting), true)
    }
  } else if (a.type === 'correct') {
    const before = await simpleAmountCorrection(work, source, a.entry),
      v = await readStatementReview(work, source.id, cmd.expectedRevision),
      item = v.validation?.items.find((x) => x.row === a.row),
      row = sourceRow(source, a.row)
    must(
      before &&
        item?.status === 'possible' &&
        item.possibleReason === 'amount' &&
        item.entry?.id === before.id &&
        row.direction === 'charge',
      'Only an uncoupled card purchase with an unambiguous amount discrepancy can be corrected here.',
    )
    const original = await work.recorded(before.id)
    must(
      original?.type === 'purchase' && before.category,
      'Check this purchase in Activity before changing the amount.',
    )
    const correction = id(),
      replacement = correction + ':corrected'
    await apply({
      type: 'correct',
      id: correction,
      entry: before.id,
      day: cmd.day,
      label: 'Correct purchase against the statement',
      replacement: {
        type: 'purchase',
        id: replacement,
        day: before.day,
        time: before.time,
        timeFilled: before.timeFilled,
        label: before.label,
        note: before.note,
        merchant: before.merchant,
        tags: before.tags,
        project: before.project,
        funding: [{ account: source.card, amount: row.amount }],
        category: before.category,
        shares: [],
      },
    })
    await apply(
      reviewCmd({
        type: 'link',
        rows: [{ row: a.row }],
        as: 'purchase',
        entry: replacement,
        correction: { original: before.id, operation: correction },
      }),
    )
  } else if (a.type === 'move-opening') {
    const v = await readStatementReview(work, source.id, cmd.expectedRevision),
      opening = v.report.opening
    must(opening?.days.length && opening.before && v.review, 'A confirmed opening balance is not available to move.')
    const proof = await recordedBillProofs(work, source.card)
    const entries: Id[] = []
    for (const x of [
      ...opening.days.map((d) => ({ day: d.day, amount: -d.amount })),
      ...(opening.before.amount ? [opening.before] : []),
    ]) {
      const entry = id()
      entries.push(entry)
      await apply({
        type: 'adjustment',
        id: entry,
        day: x.day,
        time: v.validation?.preferences.missingTime ?? '00:30',
        timeFilled: true,
        label: 'Opening balance moved before ' + dateName(v.review.cycle.close, true) + ' statement',
        account: source.card,
        amount: x.amount,
      })
    }
    await apply(reviewCmd({ type: 'track', entries }), true)
    await protectRecordedBillProof(work, proof)
  } else if (a.type === 'move-next') {
    const v = await readStatementReview(work, source.id, cmd.expectedRevision),
      e = v.validation?.items.find((x) => x.status === 'book-only' && x.entry?.id === a.entry)?.entry
    must(
      e?.kind === 'purchase' &&
        !e.statement &&
        !e.nextCycle?.includes(source.card) &&
        !e.voided &&
        cardDelta(e, source.card) < 0 &&
        v.review &&
        e.day >= v.review.cycle.start &&
        e.day <= v.review.cycle.close,
      'Only a purchase in this cycle with no unresolved statement-row candidate can be moved to the next bill.',
    )
    await assertUnreservedStatementMove(work, source, v.review.cycle, e)
    const operation = id()
    await apply({
      type: 'bill-link',
      id: operation,
      day: cmd.day,
      label: 'Move unmatched purchase to next bill',
      entry: e.id,
      nextCycle: [...(e.nextCycle ?? []), source.card],
    })
    await apply(reviewCmd({ type: 'track-move', entry: e.id, operation }), true)
  } else if (a.type === 'adopt' || a.type === 'convert') {
    must(previous, 'Confirm the billing dates before entering issuer debt.')
    const rows = a.posting?.rows.map((x) => sourceRow(source, x.row)) ?? [],
      first = rows[0]
    must(
      !a.posting ||
        (first &&
          rows.every(
            (r) => Boolean(installmentEvidence(source, r)) || (a.posting!.rows.length > 1 && r.kind === 'fees'),
          )),
      'Choose an actual issuer installment, not a purchase marked eligible for EMI.',
    )
    const evidence = first ? installmentEvidence(source, first) : undefined,
      loan = evidence?.identity ?? evidence?.reference,
      terms = { ...a.terms, ...(loan ? { reference: loan } : {}) }
    must(
      !evidence?.count || evidence.count === terms.months,
      'The confirmed schedule must use the printed installment count.',
    )
    must(
      !evidence?.index || evidence.index === terms.first,
      'The confirmed installment number must match the statement.',
    )
    const newPlanId = id() + ':plan'
    ordinal--
    const payment = async (p: Plan) => {
      if (!a.posting || !first) return
      const grouped = a.posting.rows.some((x) => x.component !== undefined)
      await apply(
        reviewCmd({
          type: 'post',
          rows: a.posting.rows,
          posting: {
            kind: 'emi',
            day: first.day,
            time: a.posting.time,
            timeFilled: a.posting.timeFilled,
            label: statementInstallmentLabel(p.name, terms.first),
            plan: p.id,
            installment: p.installments[0].id,
            ...(grouped ? {} : { components: a.posting.components }),
            remaining: a.posting.remaining,
          },
        }),
      )
    }
    if (a.type === 'adopt') {
      must(first, 'Select the first installment recorded in this book.')
      const accepted = [evidence?.identity, evidence?.reference]
        .filter((x): x is string => Boolean(x))
        .map(normalizeMerchant)
      must(
        !a.terms.reference || accepted.includes(normalizeMerchant(a.terms.reference)),
        'Use the actual printed issuer identity; a new label cannot prove a separate loan.',
      )
      const known = await work.list<Plan>('plan')
      for (const p of known.filter((p) => p.debt === source.card && !p.cancelled && p.cardTerms)) {
        const ids = await issuerIdentityForPlan(work, source, p),
          active = Boolean(p.emiAccount || p.adopted),
          identity = terms.reference && normalizeMerchant(terms.reference)
        const explicit = Boolean(evidence?.explicitLoanId || evidence?.reference),
          weak = source.data.pages[first.page - 1] !== 'text' || source.data.issues.some((x) => x.page === first.page)
        const sameNarration = Boolean(identity && !explicit && [...ids].some((x) => sameOrOneGlyphName(x, identity)))
        const likelySchedule =
          active &&
          p.installments.some(
            (x, i) =>
              (!evidence?.index || (p.adopted?.first ?? 1) + i === evidence.index) &&
              Math.abs(Date.parse(first.day) - Date.parse(x.due)) <= 7 * 86400000,
          )
        const unresolvedAlternative = likelySchedule && (ids.size === 0 || (!explicit && weak))
        must(
          !identity
            ? !active
            : !ids.has(identity) &&
                !sameNarration &&
                !unresolvedAlternative &&
                !(ids.size === 0 && normalizeMerchant(p.name) === identity),
          'A matching issuer plan may already exist. Link or distinguish its next installment instead of opening a second loan.',
        )
      }
      const p = confirmedIssuerPlan(terms, source.card, first.day, newPlanId),
        opening = id()
      await apply({
        type: 'emi-adopt',
        id: opening,
        day: first.day,
        time: a.posting.time,
        timeFilled: a.posting.timeFilled,
        manual: true,
        issuerImport: true,
        label: 'Opening unbilled principal: ' + p.name.slice(0, 65),
        plan: p,
        source: source.id,
        first: terms.first,
        total: terms.months,
      })
      await apply(reviewCmd({ type: 'track', entries: [opening] }), true)
      await payment(p)
    } else {
      const credit = sourceRow(source, a.row),
        plans = await work.list<Plan>('plan'),
        all = await work.list<StatementImport>('statement-import'),
        original = await work.entry(a.purchase)
      must(
        original &&
          conversionCandidates(
            source,
            credit,
            [original],
            plans,
            all.filter((s) => s.id !== source.id && !s.discarded),
          ).some((e) => e.id === original.id),
        'Confirm the original purchase and exact issuer credit before recognizing a conversion.',
      )
      const claim = await work.document<Claim>(original.id)
      must(
        hasConversionPurchaseClaim(claim) &&
          terms.first === 1 &&
          terms.booked === credit.amount &&
          (!first || first.day >= credit.day),
        'Only a simple fully card-funded purchase with no dependent credits can be converted here.',
      )
      const options = conversionFirstOptions(
        source,
        credit,
        original,
        all.filter((s) => s.id !== source.id && !s.discarded),
      )
      const chosen = first
        ? options.find((x) => x.source === source && x.row.id === first.id)
        : options.length === 1
          ? options[0]
          : undefined
      must(
        !first || chosen,
        'The selected first installment does not match this conversion credit and original purchase.',
      )
      const printedRef = loanReference(credit.description),
        reference = chosen?.evidence.identity ?? chosen?.evidence.reference ?? printedRef
      const accepted = [reference, chosen?.evidence.identity, chosen?.evidence.reference, printedRef]
        .filter((x): x is string => Boolean(x))
        .map(normalizeMerchant)
      must(
        !a.terms.reference || accepted.includes(normalizeMerchant(a.terms.reference)),
        'The confirmed issuer reference must match this conversion; choose the correct loan.',
      )
      must(
        !chosen?.evidence.count || chosen.evidence.count === terms.months,
        'Use the first installment’s printed total count.',
      )
      const existing = plans.find((p) => p.purchase === original.id && !p.cancelled),
        exactTerms = { ...terms, reference },
        p =
          existing ??
          confirmedIssuerPlan(exactTerms, source.card, chosen?.row.day ?? addMonths(credit.day, 1), newPlanId, original)
      if (!existing && p.cardTerms) p.cardTerms.booking = original.day
      must(
        p.cardTerms &&
          p.cardTerms.booked === credit.amount &&
          !p.emiAccount &&
          p.installments.length === terms.months &&
          (!p.issuerLoan || !reference || accepted.includes(normalizeMerchant(p.issuerLoan))),
        'The existing quote does not match this conversion.',
      )
      if (!existing)
        await apply({
          type: 'plan',
          id: id(),
          day: cmd.day,
          label: 'Create confirmed issuer conversion plan',
          issuerImport: true,
          plan: p,
        })
      const conversion = id()
      await apply({
        type: 'emi-convert',
        id: conversion,
        day: credit.day,
        time: a.time,
        timeFilled: a.timeFilled,
        issuerImport: true,
        manual: true,
        plan: p.id,
        label: 'Issuer conversion: ' + p.name.slice(0, 78),
      })
      await apply(
        reviewCmd({
          type: 'link',
          as: 'emi-conversion',
          rows: [{ row: credit.id }],
          entry: conversion,
          ownsPosting: true,
        }),
      )
      await apply(
        reviewCmd({
          type: 'track-conversion',
          plan: p.id,
          existed: Boolean(existing),
          ...(reference ? { identity: reference } : {}),
        }),
        true,
      )
      await payment(p)
    }
  } else {
    must(previous && !previous.undone, 'There are no current statement decisions or postings to undo.')
    const preview = await statementUndoPreview(work, { source, review: previous })
    must(
      preview.hasChanges && preview.blocked.length === 0,
      preview.blocked.join(' ') || 'There are no current statement decisions or postings to undo.',
    )
    const proof = await recordedBillProofs(work, source.card)
    const returns = await statementProofReturns(work, source, previous, proof)
    for (const alloc of [...(previous.allocatedPayments ?? [])].reverse()) {
      const prior = await work.recorded(alloc.operation)
      must(prior?.type === 'statement-payment-allocation', 'The earlier repayment allocation could not be found.')
      await apply({
        type: 'statement-payment-allocation',
        id: id(),
        day: cmd.day,
        label: 'Restore prior repayment allocation',
        entry: alloc.entry,
        bill: prior.bill,
        restore: true,
        prior: alloc.operation,
      })
    }
    // Undo actual operations in reverse confirmation order, never sorted by
    // printed date. Imported+manually moved entries are reversed once only.
    for (const e of preview.entries.toReversed()) {
      const keep = e.kind === 'emi-convert' && previous.convertedPlans?.some((x) => x.plan === e.linked && x.existed)
      try {
        await apply({
          type: 'reversal',
          id: id(),
          entry: e.id,
          day: e.day,
          time: e.time ?? '00:30',
          timeFilled: e.time ? e.timeFilled : true,
          label: 'Undo statement: ' + e.label.slice(0, 75),
          statementUndo: source.id,
          ...(keep ? { keepQuote: true as const } : {}),
        })
      } catch (err) {
        throw new Error(e.label + ': ' + (err instanceof Error ? err.message : String(err)))
      }
    }
    for (const [i, original] of preview.corrected.entries()) {
      const c = previous.corrections![i],
        edited = await simpleAmountCorrection(work, source, c.replacement)
      must(edited && original.category, original.label + ' has a dependent entry. Undo that change first.')
      const restore = id()
      await apply({
        type: 'correct',
        id: restore,
        entry: edited.id,
        day: cmd.day,
        label: 'Restore purchase amount before statement correction',
        replacement: {
          type: 'purchase',
          id: restore + ':corrected',
          day: original.day,
          time: edited.time,
          timeFilled: edited.timeFilled,
          label: edited.label,
          note: edited.note,
          merchant: edited.merchant,
          tags: edited.tags,
          project: edited.project,
          funding: [{ account: source.card, amount: Math.abs(cardDelta(original, source.card)) }],
          category: original.category,
          shares: [],
        },
      })
    }
    for (const m of preview.moved)
      await apply({
        type: 'bill-link',
        id: id(),
        day: cmd.day,
        label: 'Restore prior statement placement',
        entry: m.e.id,
        nextCycle: m.previous,
      })
    if (preview.bill)
      await apply({
        type: 'statement-withdraw',
        id: id(),
        statement: preview.bill.id,
        day: cmd.day,
        label: 'Withdraw bill posted by the undone statement',
      })
    await apply(reviewCmd({ type: 'reset' }), true)
    await protectRecordedBillProof(work, proof, preview.bill?.id, returns)
  }
  const patch = work.result()
  await assertStatementCheckpoints(r, patch)
  return { patch, steps }
}
