import type {
  ActualBill,
  CardComponents,
  Command,
  Day,
  Entry,
  EventKind,
  Funding,
  Id,
  Paise,
  Reader,
  Statement,
} from './model'
import { billTotal } from './card-emi'
import { integer, key, label, money, must, sum, validDay, validTime } from './math'
import { assessStatementImport, issuerNames, specialStatementRow, unsupportedStatementType } from './statement-import'
import type { StatementImport, StatementImportRow } from './statement-import'
import { cardDelta } from './statements'
import {
  eligibleEmi,
  isInstallmentRow,
  sourceReviewKinds,
  sourceDefaultClosingRule,
  isSpecialCharge,
  explicitOrdinaryFee,
  defaultStatementPreferences,
} from './statement-validation'
import { hdfcLaterTax, installmentEvidence } from './statement-emi'
import { signedRow, dayDistance, movementKind } from './statement-rows'

/** Separate from the immutable imported document. All edits are reconstructed
 * from the canonical operations on restore. A link alone never moves money. */
export const reviewVersion = 1 as const
export const reviewId = (id: Id) => 'card-review:' + id
export interface ReviewCycle {
  start: Day
  close: Day
  due: Day
}
export const cycleKeys = ['start', 'close', 'due'] as const
export const emiParts = ['principal', 'interest', 'interestGst', 'fee', 'feeGst', 'adjustment'] as const
export type EmiPart = (typeof emiParts)[number]
export interface ReviewRowRef {
  row: Id
  component?: EmiPart
}
export const reviewKinds = [
  'purchase',
  'payment',
  'refund',
  'cashback',
  'fees',
  'reward-credit',
  'emi',
  'emi-tax',
  'emi-conversion',
  'emi-offset',
] as const
export type ReviewKind = (typeof reviewKinds)[number]
export interface ReviewMovement {
  entry: Id
  day: Day
  kind: EventKind
  delta: Paise
  plan?: Id
  installment?: Id
}
export type ReviewLink = {
  mode: 'link' | 'post'
  rows: ReviewRowRef[]
  as: ReviewKind
  movement: ReviewMovement
  operation: Id
  on: Day
  matchTolerance?: number
}
export type ReviewDismissal = { mode: 'defer' | 'skip'; rows: [ReviewRowRef]; reason: string; operation: Id; on: Day }
export type ReviewDecision = ReviewLink | ReviewDismissal
export interface ReviewBill {
  id: Id
  mode: 'attach' | 'record'
  total: Paise
  minimum: Paise
  rounding?: Paise
  operation: Id
  on: Day
}
export interface StatementReconciliation {
  type: 'statement-reconciliation'
  version: 1
  id: Id
  source: Id
  card: Id
  cycle: ReviewCycle
  decisions: ReviewDecision[]
  /** Even after clearing a decision, an active posting we created must not be
   * replaced with a second new movement for the same row. */
  origins: { entry: Id; rows: Id[] }[]
  /** A user-created movement confirmed as part of a recorded bill is still
   * that bill’s printed member after Clear or detach. It is not an owned posting. */
  provenLinks?: { entry: Id; rows: Id[]; bill: Id }[]
  bill?: ReviewBill
  corrections?: { original: Id; replacement: Id; operation: Id }[]
  relatedEntries?: Id[]
  ownedEntries?: Id[]
  movedCharges?: { entry: Id; operation: Id }[]
  allocatedPayments?: { entry: Id; operation: Id }[]
  convertedPlans?: { plan: Id; existed: boolean }[]
  issuerBindings?: { plan: Id; identity: string }[]
  undone?: Day
  operation: Id
  updatedOn: Day
}
/** A cycle confirmation and an explicit clear are no-impact audit steps.
 * Decisions must all be cleared; source-created postings (even cancelled
 * ones) remain in origins, and recorded bills are checked separately. */
export function canDiscardStatementReview(review: StatementReconciliation | undefined, last?: Command) {
  if (!review) return true
  if (
    review.decisions.length ||
    review.bill ||
    review.corrections?.length ||
    review.relatedEntries?.length ||
    review.movedCharges?.length ||
    review.allocatedPayments?.length ||
    review.provenLinks?.length
  )
    return false
  return Boolean(
    last?.type === 'statement-review' &&
    last.id === review.operation &&
    last.importId === review.source &&
    last.day === review.updatedOn &&
    (review.undone
      ? last.action.type === 'reset'
      : !review.origins.length && (last.action.type === 'cycle' || last.action.type === 'clear')),
  )
}
export async function reviewCreatedBill(
  r: Pick<Reader, 'recorded'>,
  source: Id,
  bills: readonly Pick<Statement, 'id' | 'withdrawn'>[],
) {
  for (const bill of bills)
    if (!bill.withdrawn && bill.id.endsWith(':bill')) {
      const origin = await r.recorded?.(bill.id.slice(0, -':bill'.length))
      if (origin?.type === 'statement-review' && origin.importId === source && origin.action.type === 'record-bill')
        return true
    }
  return false
}
/** A retired source retains its confirmation record but does not own a cycle. */
export function activeStatementReviews(
  reviews: readonly StatementReconciliation[],
  imports: readonly StatementImport[],
) {
  const active = new Set(imports.filter((s) => !s.discarded).map((s) => s.id))
  return reviews.filter((r) => active.has(r.source))
}
interface PostingMeta {
  day: Day
  time: string
  label: string
  timeFilled?: true
  merchant?: string
}
export type ReviewPosting = PostingMeta &
  (
    | { kind: 'purchase'; category: Id; project?: Id; shares?: { person: Id; amount: Paise }[] }
    | { kind: 'fees' }
    | { kind: 'payment'; funding: Funding[]; purchase?: Id }
    | { kind: 'refund'; purchase: Id; allocation?: { own: Paise; shares: { person: Id; amount: Paise }[] } }
    | { kind: 'cashback'; purchase?: Id }
    | { kind: 'reward-credit'; points: number }
    | { kind: 'emi-tax'; plan?: Id; installment?: Id }
    | { kind: 'emi'; plan: Id; installment: Id; components?: CardComponents; remaining?: Paise }
  )
export type ReviewAction =
  | { type: 'cycle'; cycle: ReviewCycle }
  | { type: 'dismiss'; row: Id; mode: 'defer' | 'skip'; reason: string }
  | { type: 'clear'; row: Id }
  | {
      type: 'link'
      rows: ReviewRowRef[]
      entry: Id
      as: ReviewKind
      correction?: { original: Id; operation: Id }
      ownsPosting?: true
    }
  | { type: 'post'; rows: ReviewRowRef[]; posting: ReviewPosting; distinct?: true }
  | { type: 'attach-bill'; bill: Id; rounding?: Paise }
  | { type: 'record-bill'; rounding?: Paise; closingDayNextBill?: boolean }
  | { type: 'detach-bill' }
  | { type: 'reset' }
  | { type: 'track'; entries: Id[] }
  | { type: 'track-move'; entry: Id; operation: Id }
  | { type: 'track-payment'; entry: Id; operation: Id }
  | { type: 'track-conversion'; plan: Id; existed: boolean; identity?: string }
export interface StatementReviewCommand {
  type: 'statement-review'
  id: Id
  day: Day
  label: string
  importId: Id
  expectedRevision: number
  action: ReviewAction
}

const exact = (o: unknown, fields: readonly string[]) =>
  must(
    o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => fields.includes(k)),
    'Invalid statement review fields.',
  )
const rowOrder = (id: Id) => Number(id.slice(4))
export function sourceRow(source: StatementImport, id: Id) {
  const row = source.data.rows[rowOrder(id) - 1]
  must(row && row.id === id, 'That row is not in this source statement.')
  return row
}
export const isReviewLink = (d: ReviewDecision): d is ReviewLink => d.mode === 'link' || d.mode === 'post'
export const unsupportedRows = (source: StatementImport, refs: readonly ReviewRowRef[]) =>
  refs.map((ref) => unsupportedStatementType(sourceRow(source, ref.row))).find(Boolean)
export function allowsReviewKind(row: StatementImportRow, as: ReviewKind, source?: StatementImport) {
  const special = specialStatementRow(row)
  if (special) return special.type === 'standalone-return-fee' && as === 'fees'
  if (!sourceReviewKinds(row, source).includes(as)) return false
  if (as === 'emi') return Boolean(source ? installmentEvidence(source, row) : isInstallmentRow(row))
  if (as === 'emi-tax') return Boolean(source && hdfcLaterTax(source, row))
  return true
}
const unreviewableMessage = {
  'payment-return':
    'A reversed card payment cannot be recorded or matched here. Check the original repayment in Activity.',
  'benefit-reversal':
    'An issuer benefit reversal cannot be recorded or matched here. Check the original cashback or rewards in Activity.',
  'return-fee-credit': 'A credited return fee cannot be recorded or matched here. Check the original fee in Activity.',
}
export function requireSupportedRows(source: StatementImport, refs: readonly ReviewRowRef[], as: ReviewKind) {
  const type = unsupportedRows(source, refs)
  if (type) must(false, unreviewableMessage[type])
  if (as !== 'fees')
    must(
      !refs.some((ref) => specialStatementRow(sourceRow(source, ref.row))?.type === 'standalone-return-fee'),
      'A return fee must match a standalone fee, not a purchase or installment.',
    )
  must(
    refs.every((ref) => allowsReviewKind(sourceRow(source, ref.row), as, source)),
    'The movement classification must agree with the immutable issuer line.',
  )
}
export function validateReviewCycle(source: StatementImport, cycle: ReviewCycle, confirmed: Day) {
  exact(cycle, cycleKeys)
  must(
    validDay(cycle.start) <= validDay(cycle.close) && cycle.close <= validDay(cycle.due) && cycle.close <= confirmed,
    'Confirm the actual start, close and due dates. A statement must have closed.',
  )
  must(
    !source.data.issues.some((i) => i.code === 'period-conflict'),
    'The source has conflicting billing dates. Check the original and use the manual bill workflow.',
  )
  for (const k of cycleKeys)
    must(
      !source.data.period[k] || source.data.period[k] === cycle[k],
      'Use the source date where it is known. Resolve conflicting evidence with the original issuer statement.',
    )
  must(
    !source.data.period.statementDate || source.data.period.statementDate <= cycle.due,
    'The printed generation date is later than the due date. Check the source.',
  )
}
export const sameCycle = (a: ReviewCycle, b: ReviewCycle) => cycleKeys.every((k) => a[k] === b[k])
export const overlaps = (a: Pick<ReviewCycle, 'start' | 'close'>, b: Pick<ReviewCycle, 'start' | 'close'>) =>
  a.start <= b.close && b.start <= a.close
export function reviewPrinted(source: StatementImport) {
  const { totalDue: total, minimumDue: minimum } = source.data.printed
  return total !== undefined && minimum !== undefined && total >= 0 && minimum >= 0 && minimum <= total
    ? { total, minimum }
    : undefined
}
const roundingValue = (value: Paise | undefined) => {
  if (value !== undefined)
    must(integer(value, 100) !== 0, 'Only an exact non-zero issuer rounding difference up to ₹1 may be recorded.')
}
const rowInDirection = (as: ReviewKind, row: StatementImportRow) =>
  as === 'emi-offset' ||
  (['purchase', 'fees', 'emi', 'emi-tax'].includes(as) ? row.direction === 'charge' : row.direction === 'credit')
export const isRewardCreditText = (text: string) =>
  /\b(?:reward\s+(?:points|redemption)|points\s+(?:redemption|redeemed)|redeemed\s+(?:reward\s+)?points)\b/i.test(text)
// The original shape checks remain frozen for authenticated operation replay.
export const possibleEmiRow = (row: StatementImportRow) =>
  !specialStatementRow(row) &&
  !eligibleEmi(row) &&
  (isInstallmentRow(row) || (row.kind === 'fees' && !explicitOrdinaryFee(row)))
export function inlineKinds(row: StatementImportRow, source?: StatementImport): ReviewPosting['kind'][] {
  if (source && hdfcLaterTax(source, row)) return ['emi-tax']
  if (source && installmentEvidence(source, row)) return ['emi']
  const special = specialStatementRow(row)
  return !special ? recordedInlineKinds(row) : special.type === 'standalone-return-fee' ? ['fees'] : []
}
function recordedInlineKinds(row: StatementImportRow): ReviewPosting['kind'][] {
  if (row.direction === 'charge') {
    if (isSpecialCharge(row.description)) return []
    if (eligibleEmi(row)) return ['purchase']
    if (isInstallmentRow(row)) return ['emi']
    if (explicitOrdinaryFee(row)) return ['fees']
    if (row.kind === 'fees') return /\b(?:GST|IGST|CGST|SGST)\b/i.test(row.description) ? [] : ['fees']
    return row.kind !== 'purchase'
      ? []
      : /\b(?:fees?|charges?|interest)\b/i.test(row.description)
        ? ['purchase', 'fees']
        : ['purchase']
  }
  if (isRewardCreditText(row.description)) return ['reward-credit']
  if (row.kind === 'payment' || row.kind === 'refund' || row.kind === 'cashback') return [row.kind]
  if (/\b(?:clawback|chargeback)\b/i.test(row.description)) return []
  // The line does not say what this credit is, so the person chooses.
  return row.kind === 'other-credit' ? ['payment', 'refund', 'cashback'] : []
}
export function rowBindings(source: StatementImport, refs: ReviewRowRef[], as: ReviewKind) {
  must(
    reviewKinds.includes(as) && Array.isArray(refs) && refs.length > 0 && refs.length <= 24,
    'Choose one statement line or up to 24 explicit EMI component lines.',
  )
  const grouped = refs.some((x) => x?.component !== undefined)
  must(
    refs.length === 1 || grouped,
    'Multiple lines require named EMI components. Do not group unrelated transactions.',
  )
  must(!grouped || as === 'emi', 'Only an actual EMI posting supports component groups.')
  must(new Set(refs.map((x) => x?.row)).size === refs.length, 'Choose each source row only once.')
  const rows = refs.map((ref) => {
    exact(ref, ['row', 'component'])
    const row = sourceRow(source, ref.row)
    must(rowInDirection(as, row), 'The selected entry type and source direction do not agree.')
    if (grouped) {
      must(
        ref.component && emiParts.includes(ref.component) && possibleEmiRow(row),
        'Each grouped line must identify a positive EMI component.',
      )
      const evidence = installmentEvidence(source, row)
      if (evidence?.part)
        must(ref.component === evidence.part, 'The printed issuer component cannot change its accounting role.')
    }
    return row
  })
  const components = grouped
    ? { principal: 0, interest: 0, interestGst: 0, fee: 0, feeGst: 0, adjustment: 0 }
    : undefined
  if (components)
    for (const [i, ref] of refs.entries())
      components[ref.component!] = sum([components[ref.component!], rows[i].amount])
  if (components) integer(components.adjustment, 100)
  return { rows, components, delta: sum(rows.map(signedRow)) }
}
/** Match the card's leg, not the entry's overall purchase / personal share. */
export const movementEvidence = (e: Entry, card: Id): ReviewMovement => ({
  entry: e.id,
  day: e.day,
  kind: e.kind,
  delta: cardDelta(e, card),
  ...(['emi-bill', 'emi-close'].includes(e.kind) && e.linked ? { plan: e.linked, installment: e.installment } : {}),
})
export const matchDays = 7
export function compatibleDays(rows: readonly StatementImportRow[], day: Day) {
  return rows.every(
    (r) => Math.min(dayDistance(r.day, day), r.postedDay ? dayDistance(r.postedDay, day) : Infinity) <= matchDays,
  )
}
export function validateMovement(
  source: StatementImport,
  refs: ReviewRowRef[],
  as: ReviewKind,
  e: Entry,
  actual?: ActualBill,
) {
  const info = rowBindings(source, refs, as)
  must(
    movementKind(e, source.card) === as && cardDelta(e, source.card) === info.delta,
    'The movement does not match the selected card, exact signed amount or classification.',
  )
  must(
    compatibleDays(info.rows, e.issuerDay ?? e.day),
    'The dates are too far apart to link this movement to the source.',
  )
  if (as === 'emi') {
    must(
      actual && actual.day === e.day && billTotal(actual) === -info.delta,
      'Choose an actual billed EMI, not a forecast or conversion.',
    )
    if (info.components)
      must(
        emiParts.every((k) => info.components![k] === actual[k]),
        'Each source component must equal its exact billed EMI component.',
      )
  }
}

const allocations = (a: { person: Id; amount: Paise }[]) => {
  must(Array.isArray(a) && a.length <= 30, 'Choose up to thirty person allocations.')
  for (const s of a) {
    exact(s, ['person', 'amount'])
    key(s.person)
    money(s.amount, true)
  }
}
const componentAmounts = (c: CardComponents) => {
  exact(c, emiParts)
  for (const k of emiParts)
    if (k === 'adjustment') integer(c[k], 100)
    else money(c[k], true)
}
export function validateReviewCommand(
  cmd: StatementReviewCommand,
  source: StatementImport,
  previous?: StatementReconciliation,
) {
  exact(cmd, ['type', 'id', 'day', 'label', 'importId', 'expectedRevision', 'action'])
  must(
    cmd.type === 'statement-review' && cmd.importId === source.id && cmd.day >= source.stagedOn,
    'The review must refer to this staged source.',
  )
  key(cmd.id)
  validDay(cmd.day)
  label(cmd.label)
  must(
    Number.isSafeInteger(cmd.expectedRevision) &&
      cmd.expectedRevision >= 0 &&
      cmd.expectedRevision < Number.MAX_SAFE_INTEGER,
    'Invalid statement review revision.',
  )
  const a = cmd.action
  must(a && typeof a === 'object', 'Choose a statement review action.')
  if (a.type === 'cycle') {
    exact(a, ['type', 'cycle'])
    validateReviewCycle(source, a.cycle, cmd.day)
    must(
      !previous || sameCycle(previous.cycle, a.cycle) || (!previous.decisions.length && !previous.bill),
      'Remove the active decisions and bill link before changing the cycle.',
    )
    return
  }
  must(previous, 'Confirm the billing cycle before reviewing its rows.')
  switch (a.type) {
    case 'dismiss':
      exact(a, ['type', 'row', 'mode', 'reason'])
      sourceRow(source, a.row)
      must(a.mode === 'defer' || a.mode === 'skip', 'Choose how to leave this row unresolved.')
      label(a.reason, 260)
      break
    case 'clear':
      exact(a, ['type', 'row'])
      sourceRow(source, a.row)
      must(
        previous.decisions.some((d) => d.rows.some((x) => x.row === a.row)),
        'This row has no saved decision.',
      )
      break
    case 'link':
      exact(a, ['type', 'rows', 'as', 'entry', 'correction', 'ownsPosting'])
      key(a.entry)
      if (a.correction) {
        key(a.correction.original)
        key(a.correction.operation)
      }
      must(a.ownsPosting === undefined || a.ownsPosting === true, 'Invalid ownership proof.')
      rowBindings(source, a.rows, a.as)
      break
    case 'post':
      exact(a, ['type', 'rows', 'posting', 'distinct'])
      must(a.distinct === undefined || a.distinct === true, 'Invalid separate transaction confirmation.')
      rowBindings(source, a.rows, a.posting.kind)
      break
    case 'attach-bill':
      exact(a, ['type', 'bill', 'rounding'])
      key(a.bill)
      roundingValue(a.rounding)
      must(reviewPrinted(source), 'A complete, non-negative printed total and minimum are needed to attach a bill.')
      break
    case 'record-bill':
      exact(a, ['type', 'rounding', 'closingDayNextBill'])
      must(
        a.closingDayNextBill === undefined || typeof a.closingDayNextBill === 'boolean',
        'Invalid closing date rule.',
      )
      roundingValue(a.rounding)
      if (a.rounding !== undefined)
        must(
          a.rounding === assessStatementImport(source.data).roundingCandidate,
          'Recheck the exact issuer rounding. The source does not support that isolated difference.',
        )
      must(reviewPrinted(source), 'A complete, non-negative printed total and minimum are needed to record a bill.')
      break
    case 'detach-bill':
      exact(a, ['type'])
      must(previous.bill, 'There is no bill link to remove.')
      break
    case 'reset':
      exact(a, ['type'])
      break
    case 'track':
      exact(a, ['type', 'entries'])
      must(
        Array.isArray(a.entries) && a.entries.length > 0 && new Set(a.entries).size === a.entries.length,
        'Invalid owned entry tracking.',
      )
      for (const id of a.entries) key(id)
      break
    case 'track-move':
    case 'track-payment':
      exact(a, ['type', 'entry', 'operation'])
      key(a.entry)
      key(a.operation)
      break
    case 'track-conversion':
      exact(a, ['type', 'plan', 'existed', 'identity'])
      key(a.plan)
      must(typeof a.existed === 'boolean', 'Invalid conversion provenance.')
      if (a.identity !== undefined) label(a.identity, 120)
      break
    default:
      must(false, 'Choose a supported statement review action.')
  }
}
export const targetEntry = (cmd: StatementReviewCommand) =>
  cmd.action.type === 'link' ? cmd.action.entry : cmd.action.type === 'post' ? cmd.id + ':posting' : undefined
export const targetBill = (cmd: StatementReviewCommand) =>
  cmd.action.type === 'attach-bill' ? cmd.action.bill : cmd.action.type === 'record-bill' ? cmd.id + ':bill' : undefined
/** A new review must not turn an issuer counter-movement into an expense. */
export function reviewChild(
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  cmd: StatementReviewCommand,
): Command | undefined {
  if (cmd.action.type === 'post') requireSupportedRows(source, cmd.action.rows, cmd.action.posting.kind)
  return deriveReviewChild(source, previous, cmd)
}
/** Reproduce an already recorded child exactly. This is only for authenticated
 * audit replay, not permission to create or trust a new live match. */
export function replayRecordedReviewChild(
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  cmd: StatementReviewCommand,
): Command | undefined {
  return deriveReviewChild(source, previous, cmd)
}
function deriveReviewChild(
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  cmd: StatementReviewCommand,
): Command | undefined {
  const a = cmd.action
  if (a.type === 'record-bill') {
    const id = targetBill(cmd)!,
      name = issuerNames[source.data.issuer] + ' · ' + previous!.cycle.close
    return {
      type: 'statement',
      id: cmd.id + ':bill-post',
      day: cmd.day,
      label: 'Record reviewed card statement',
      statement: {
        id,
        name,
        card: source.card,
        ...previous!.cycle,
        ...reviewPrinted(source)!,
        rounding: a.rounding !== undefined,
        closingDayNextBill: a.closingDayNextBill ?? sourceDefaultClosingRule(source, previous!.cycle.close),
      },
    }
  }
  if (a.type !== 'post') return
  const p = a.posting,
    { rows, components, delta } = rowBindings(source, a.rows, p.kind),
    amount = Math.abs(delta),
    card = source.card
  const base = ['kind', 'day', 'time', 'label', 'timeFilled', 'merchant']
  validDay(p.day)
  validTime(p.time)
  label(p.label)
  must(
    p.day <= cmd.day && rows.every((r) => r.day === p.day),
    'Keep the original printed transaction date for every selected row.',
  )
  must(p.timeFilled === undefined || p.timeFilled === true, 'Choose valid time provenance.')
  if (p.merchant !== undefined) label(p.merchant)
  const m = {
    id: targetEntry(cmd)!,
    day: p.day,
    time: p.time,
    manual: true,
    issuerImport: true as const,
    label: p.label.trim(),
    ...(p.timeFilled ? { timeFilled: true as const } : {}),
    ...(p.merchant ? { merchant: p.merchant.trim() } : {}),
  }
  if (p.kind === 'emi-tax') {
    must(
      rows.length === 1 && hdfcLaterTax(source, rows[0]),
      'Only a verified HDFC GST line can use the issuer tax action.',
    )
  } else if (p.kind === 'emi') {
    must(
      rows.some((r) => isInstallmentRow(r) || installmentEvidence(source, r)) &&
        rows.every((r) => !isSpecialCharge(r.description) && !eligibleEmi(r)),
      'Use an actual issuer installment, not an ordinary eligible purchase.',
    )
  } else
    must(
      rows.length === 1 &&
        (inlineKinds(rows[0], source).includes(p.kind) ||
          (p.kind === 'fees' && specialStatementRow(rows[0])?.type === 'standalone-return-fee')),
      'This source line does not support creating that entry here. Check the issuer context and use manual entry.',
    )
  switch (p.kind) {
    case 'purchase':
      exact(p, [...base, 'category', 'project', 'shares'])
      key(p.category)
      if (p.project !== undefined) key(p.project)
      if (p.shares !== undefined) allocations(p.shares)
      must(p.category !== 'fees', 'Use the fee action for standalone fees.')
      return {
        ...m,
        type: 'purchase',
        funding: [{ account: card, amount }],
        category: p.category,
        shares: p.shares ?? [],
        ...(p.project ? { project: p.project } : {}),
      }
    case 'fees':
      exact(p, base)
      return { ...m, type: 'purchase', funding: [{ account: card, amount }], category: 'fees', shares: [] }
    case 'payment':
      exact(p, [...base, 'funding', 'purchase'])
      must(
        Array.isArray(p.funding) && p.funding.length > 0 && p.funding.length <= 30,
        'Choose the accounts that paid this card.',
      )
      for (const f of p.funding) {
        exact(f, ['account', 'amount'])
        key(f.account)
        money(f.amount)
      }
      must(sum(p.funding.map((f) => f.amount)) === amount, 'Payment sources must add up to the printed credit.')
      if (p.purchase !== undefined) key(p.purchase)
      return {
        ...m,
        type: 'card-payment',
        card,
        funding: p.funding,
        ...(p.purchase ? { purchase: p.purchase } : {}),
        ...(p.day === previous!.cycle.close ? { beforeClose: true as const } : {}),
      }
    case 'refund':
      exact(p, [...base, 'purchase', 'allocation'])
      key(p.purchase)
      if (p.allocation) {
        exact(p.allocation, ['own', 'shares'])
        money(p.allocation.own, true)
        allocations(p.allocation.shares)
      }
      return {
        ...m,
        type: 'refund',
        account: card,
        amount,
        purchase: p.purchase,
        ...(p.allocation ? { allocation: p.allocation } : {}),
      }
    case 'cashback':
      exact(p, [...base, 'purchase'])
      if (p.purchase !== undefined) key(p.purchase)
      return { ...m, type: 'cashback', account: card, amount, ...(p.purchase ? { purchase: p.purchase } : {}) }
    case 'reward-credit':
      exact(p, [...base, 'points'])
      must(Number.isSafeInteger(p.points) && p.points > 0, 'Enter the actual points redeemed.')
      return { ...m, type: 'reward-credit', card, amount, points: p.points }
    case 'emi-tax': {
      exact(p, [...base, 'plan', 'installment'])
      must(Boolean(p.plan) === Boolean(p.installment), 'Choose both the prior plan and installment or neither.')
      if (p.plan && p.installment) {
        key(p.plan)
        key(p.installment)
      }
      return {
        ...m,
        type: 'emi-tax',
        card,
        amount,
        ...(p.plan && p.installment ? { plan: p.plan, installment: p.installment } : {}),
      }
    }
    case 'emi': {
      exact(p, [...base, 'plan', 'installment', 'components', 'remaining'])
      key(p.plan)
      key(p.installment)
      must(
        components ? !p.components : p.components,
        'Use the selected component lines or enter the confirmed component split, not both.',
      )
      const items = components ?? p.components!
      componentAmounts(items)
      const actual: ActualBill = {
        ...items,
        day: p.day,
        ...(p.remaining !== undefined ? { remaining: money(p.remaining, true) } : {}),
      }
      must(billTotal(actual) === amount, 'The actual billed EMI components must equal the source total.')
      // Reconciliation owns the source association. Do not make a V1 bill link
      // or record a second purchase for billed principal.
      const ref = rows
        .map((r) => {
          const e = installmentEvidence(source, r)
          return e?.identity ?? e?.reference
        })
        .find(Boolean)
      return {
        ...m,
        type: 'emi-bill',
        plan: p.plan,
        installment: p.installment,
        actual,
        ...(ref ? { issuerLoan: ref } : {}),
      }
    }
  }
}
/** Pure replay of one explicit review decision. The runtime and restore validate
 * the links before calling this; they both derive the exact same document. */
export function reduceReview(
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  c: StatementReviewCommand,
  movement?: ReviewMovement,
  matchTolerance = defaultStatementPreferences.tolerance,
): StatementReconciliation {
  const a = c.action
  const d: StatementReconciliation = previous
    ? { ...previous, operation: c.id, updatedOn: c.day }
    : {
        type: 'statement-reconciliation',
        version: reviewVersion,
        id: reviewId(source.id),
        source: source.id,
        card: source.card,
        cycle: (a as Extract<ReviewAction, { type: 'cycle' }>).cycle,
        decisions: [],
        origins: [],
        operation: c.id,
        updatedOn: c.day,
      }
  if (a.type === 'cycle') return { ...d, cycle: a.cycle }
  if (a.type === 'reset') {
    delete d.bill
    delete d.corrections
    delete d.relatedEntries
    delete d.ownedEntries
    delete d.movedCharges
    delete d.allocatedPayments
    delete d.convertedPlans
    delete d.issuerBindings
    delete d.provenLinks
    return { ...d, decisions: [], undone: c.day }
  }
  delete d.undone
  if (a.type === 'track') {
    const entries = [...new Set([...(d.ownedEntries ?? []), ...a.entries])]
    return { ...d, ownedEntries: entries, relatedEntries: [...new Set([...(d.relatedEntries ?? []), ...a.entries])] }
  }
  if (a.type === 'track-move')
    return { ...d, movedCharges: [...(d.movedCharges ?? []), { entry: a.entry, operation: a.operation }] }
  if (a.type === 'track-payment')
    return { ...d, allocatedPayments: [...(d.allocatedPayments ?? []), { entry: a.entry, operation: a.operation }] }
  if (a.type === 'track-conversion')
    return {
      ...d,
      convertedPlans: [...(d.convertedPlans ?? []), { plan: a.plan, existed: a.existed }],
      ...(a.identity ? { issuerBindings: [...(d.issuerBindings ?? []), { plan: a.plan, identity: a.identity }] } : {}),
    }
  if (a.type === 'detach-bill') {
    delete d.bill
    return d
  }
  const proveLink = (bill: Id, entry: Id, rows: Id[]) => {
    if (
      !d.provenLinks?.some(
        (p) =>
          p.bill === bill &&
          p.entry === entry &&
          p.rows.length === rows.length &&
          p.rows.every((row) => rows.includes(row)),
      )
    )
      d.provenLinks = [...(d.provenLinks ?? []), { entry, rows, bill }]
  }
  if (a.type === 'attach-bill' || a.type === 'record-bill') {
    const bill = targetBill(c)!
    for (const link of d.decisions.filter(isReviewLink))
      if (link.mode === 'link' && !d.origins.some((o) => o.entry === link.movement.entry))
        proveLink(
          bill,
          link.movement.entry,
          link.rows.map((r) => r.row),
        )
    return {
      ...d,
      bill: {
        id: bill,
        mode: a.type === 'attach-bill' ? 'attach' : 'record',
        ...reviewPrinted(source)!,
        ...(a.rounding !== undefined ? { rounding: a.rounding } : {}),
        operation: c.id,
        on: c.day,
      },
    }
  }
  const refs =
    a.type === 'link' || a.type === 'post'
      ? a.rows.toSorted((x, y) => rowOrder(x.row) - rowOrder(y.row))
      : [{ row: a.row }]
  const selected = new Set(refs.map((r) => r.row))
  // Changing any member removes the whole old decision; it can never leave a
  // partly covered aggregate linked to an entire posting.
  const kept = d.decisions.filter((x) => x.rows.every((ref) => !selected.has(ref.row)))
  if (a.type === 'dismiss')
    kept.push({ mode: a.mode, reason: a.reason.trim(), rows: [{ row: a.row }], operation: c.id, on: c.day })
  else if (a.type === 'link' || a.type === 'post') {
    must(movement, 'The reviewed movement is missing.')
    kept.push({
      mode: a.type,
      rows: refs,
      as: a.type === 'link' ? a.as : a.posting.kind,
      movement,
      operation: c.id,
      on: c.day,
      ...(a.type === 'link' && matchTolerance !== defaultStatementPreferences.tolerance ? { matchTolerance } : {}),
    })
    if (a.type === 'post' || (a.type === 'link' && a.ownsPosting)) {
      d.origins = [...d.origins, { entry: movement.entry, rows: refs.map((r) => r.row) }]
      d.ownedEntries = [...new Set([...(d.ownedEntries ?? []), movement.entry])]
    }
    if (a.type === 'link' && d.bill && !d.origins.some((o) => o.entry === movement.entry))
      proveLink(
        d.bill.id,
        movement.entry,
        refs.map((r) => r.row),
      )
    if (a.type === 'link' && a.correction)
      d.corrections = [
        ...(d.corrections ?? []),
        { original: a.correction.original, replacement: movement.entry, operation: a.correction.operation },
      ]
    if ((a.type === 'link' ? a.as : a.posting.kind) === 'emi' && movement.plan) {
      const identities = refs.flatMap((ref) => {
        const evidence = installmentEvidence(source, sourceRow(source, ref.row)),
          identity = evidence?.identity ?? evidence?.reference
        return identity ? [identity] : []
      })
      for (const identity of new Set(identities))
        if (!d.issuerBindings?.some((x) => x.plan === movement!.plan && x.identity === identity))
          d.issuerBindings = [...(d.issuerBindings ?? []), { plan: movement.plan, identity }]
    }
  }
  d.decisions = kept.sort((x, y) => rowOrder(x.rows[0].row) - rowOrder(y.rows[0].row))
  return d
}
export function billAgrees(bill: Statement, source: StatementImport, cycle: ReviewCycle) {
  const values = reviewPrinted(source)
  return Boolean(
    values &&
    bill.card === source.card &&
    sameCycle(bill, cycle) &&
    bill.total === values.total &&
    bill.minimum === values.minimum,
  )
}
