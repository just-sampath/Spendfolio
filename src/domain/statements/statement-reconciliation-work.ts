import { addDays } from '../core/math'
import type {
  Account,
  ActualBill,
  BillLink,
  Catalog,
  Command,
  Correction,
  Day,
  Deletion,
  Entry,
  Id,
  Paise,
  Plan,
  Reader,
  Reversed,
  Statement,
} from '../core/model'
import { activeAbsoluteCheckpoints } from '../ledger/checkpoints'
import { balanceAt } from '../ledger/rollup'
import { canonical, dateName, fmt, LAST_DAY, must, remainingBill, remainingMinimum, sum, today } from '../core/math'
import { assessStatementImport, displayedStatementKind, sameImportPeriod } from './statement-import'
import type { StatementImport, StatementImportRow, StatementRowKind } from './statement-import'
import { billTotals, cardDelta, isPayment, live, paidCard } from './statements'
import {
  explicitChargeBill,
  movedIssuerCharges,
  netIssuerRounding,
  sourcePlacements,
  placementFor,
  placedMovements,
  placedClosingLedger,
  closingRuleOn,
  inferredAfterClose,
} from './statement-attribution'
import type { SourcePlacement } from './statement-attribution'
import {
  compareStatement,
  defaultStatementPreferences,
  normalizeMerchant,
  sourceIdentityOverlap,
  sourceReviewKinds,
  statementTime,
  explicitReviewKind,
  sourceClosingRule,
  sourceDefaultClosingRule,
} from './statement-validation'
import type { StatementValidation, StatementPreferences } from './statement-validation'
import { assertIssuerInstallment, installmentEvidence, assessLaterTax, loanReference } from './statement-emi'
import {
  activeStatementReviews,
  allowsReviewKind,
  billAgrees,
  compatibleDays,
  emiParts,
  isReviewLink,
  matchDays,
  movementEvidence,
  overlaps,
  possibleEmiRow,
  requireSupportedRows,
  reviewId,
  reviewPrinted,
  rowBindings,
  sameCycle,
  validateReviewCycle,
  sourceRow,
  targetBill,
  targetEntry,
  unsupportedRows,
  validateMovement,
  validateReviewCommand,
} from './statement-reconciliation'
import { dayDistance, movementKind, signedRow } from './statement-rows'
import type {
  ReviewCycle,
  ReviewDecision,
  ReviewKind,
  ReviewMovement,
  ReviewRowRef,
  StatementReconciliation,
  StatementReviewCommand,
} from './statement-reconciliation'

const related = async <T extends Statement | StatementImport | StatementReconciliation>(
  r: Reader,
  kind: T['type'],
  card: Id,
) => (r.related ? await r.related<T>(kind, 'card', card) : (await r.list<T>(kind)).filter((x) => x.card === card))
const priorDay = (day: Day) => addDays(day, -1)
const boundsEqual = (a: ReviewCycle, b: ReviewCycle) => a.start === b.start && a.close === b.close
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const afterClosing = (e: Entry, s: Statement | undefined) =>
  Boolean(
    s &&
    e.day === s.close &&
    (e.statementCredit?.id === s.id ||
      (isPayment(e) &&
        (e.statementAllocations?.some((x) => x.id === s.id) || (!e.statementAllocations && e.statement === s.id)))),
  )

/** The cancellation and later replacement are retained in the journal. Keep a
 * reservation on the successor, but never implicitly count it as a matched row. */
export async function reviewLineage(r: Pick<Reader, 'document' | 'entry'>, id: Id, known?: Entry) {
  const seen = new Set<Id>()
  for (let current: Id | undefined = id; current;) {
    must(!seen.has(current) && seen.size < 2048, 'A reviewed movement has an invalid correction chain.')
    seen.add(current)
    const e: Entry | undefined = current === id && known ? known : await r.entry(current)
    must(e, 'A reviewed movement was not found in the journal.')
    const mark = e.voided
    if (!mark) {
      const old = await r.document<Reversed>('reversed:' + current)
      return old ? { current: undefined, changed: true } : { current, changed: current !== id }
    }
    if (mark.how === 'deleted') current = (await r.document<Deletion>('deletion:' + current))?.restored
    else if (mark.how === 'corrected')
      current = (await r.document<Correction>(mark.by.replace(/:reversal$/, '')))?.replacement
    else current = undefined
  }
  return { current: undefined, changed: true }
}
/** A user can restore an ordinary entry. An entry created from a source row
 * cannot come back while another live movement has since taken its place for
 * that source. Find the originating parent through canonical child commands. */
export async function verifyReviewedPostingRestore(r: Reader, id: Id) {
  const seen = new Set<Id>()
  for (let current: Id | undefined = id; current;) {
    must(!seen.has(current) && seen.size < 2048, 'The posting has an invalid correction history.')
    seen.add(current)
    if (current.endsWith(':posting')) {
      const parent = await r.recorded?.(current.slice(0, -':posting'.length))
      if (parent?.type === 'statement-review' && parent.action.type === 'post' && targetEntry(parent) === current) {
        const review = await r.document<StatementReconciliation>(reviewId(parent.importId))
        must(review, 'The source review of this posting could not be found.')
        const rows = new Set(parent.action.rows.map((x) => x.row))
        const alternatives = new Set([
          ...review.origins
            .filter((x) => x.entry !== current && x.rows.some((row) => rows.has(row)))
            .map((x) => x.entry),
          ...review.decisions
            .filter(isReviewLink)
            .filter((x) => x.rows.some((ref) => rows.has(ref.row)))
            .map((x) => x.movement.entry),
        ])
        for (const replacement of alternatives)
          must(
            !(await reviewLineage(r, replacement)).current,
            'An active posting already replaced this source row. Check the statement review and take back the duplicate before restoring it.',
          )
      }
      return
    }
    const parentId: Id = current.replace(/:(restored|corrected)$/, '')
    if (parentId === current) return
    const prior: Command | undefined = await r.recorded?.(parentId)
    if (
      (prior?.type === 'restore' && current.endsWith(':restored')) ||
      (prior?.type === 'correct' && current.endsWith(':corrected'))
    )
      current = prior.entry
    else return
  }
}
export async function reviewEmiActual(
  r: Pick<Reader, 'document'>,
  e: Entry,
  card: Id,
): Promise<ActualBill | undefined> {
  if (!e.linked || !['emi-bill', 'emi-close'].includes(e.kind)) return
  const p = await r.document<Plan>(e.linked)
  if (p?.type !== 'plan' || p.debt !== card) return
  return e.kind === 'emi-close' ? p.closeBill : p.installments.find((i) => i.id === e.installment)?.actual
}
interface Context {
  card: Id
  cycle: ReviewCycle
  existing?: Statement
  previous?: Statement
  overlap?: Statement
  bills: Map<Id, Statement>
  entries: Entry[]
  period: Entry[]
  entryMap: Map<Id, Entry>
  cancels: Map<Id, Entry>
  amounts: Map<Paise, Entry[]>
  guardStart: Day
  guardEnd: Day
  placements: Map<Id, SourcePlacement>
  account: Account
  nextAtClose: boolean
  issuer?: string
}
function countsInReviewCycle(
  e: Entry,
  c: Pick<
    Context,
    'card' | 'cycle' | 'existing' | 'previous' | 'bills' | 'placements' | 'account' | 'nextAtClose' | 'issuer'
  >,
) {
  const { cycle, card, existing, previous } = c
  const pin = placementFor(e, c.placements)
  if (pin) return boundsEqual(pin, cycle)
  if (e.day > cycle.close || afterClosing(e, existing)) return false
  const pinned = explicitChargeBill(e, card, c.bills)
  if (pinned) return pinned.id === existing?.id
  const boundary = e.day < cycle.start ? (previous?.close ?? priorDay(cycle.start)) : cycle.close
  const next = Boolean(
    e.nextCycle?.includes(card) ||
    (e.day === boundary &&
      (boundary === cycle.close
        ? c.nextAtClose
        : closingRuleOn(c.account, [...c.bills.values()], boundary, c.issuer)) &&
      inferredAfterClose(e)),
  )
  if (e.day >= cycle.start) return !next
  if (!previous) return next && e.day === priorDay(cycle.start)
  if (e.day < previous.start) return false
  return next || afterClosing(e, previous)
}
async function context(r: Reader, card: Id, cycle: ReviewCycle, source?: StatementImport): Promise<Context> {
  const all = (await related<Statement>(r, 'statement', card)).filter(live).sort((a, b) => compare(b.close, a.close))
  const existing = all.find((s) => boundsEqual(s, cycle)),
    overlap = all.find((s) => overlaps(s, cycle) && s.id !== existing?.id)
  const previous = all.find((s) => s.close === priorDay(cycle.start)),
    bills = new Map(all.map((b) => [b.id, b]))
  const start = addDays(cycle.start, -matchDays),
    guardStart = previous && previous.start < start ? previous.start : start,
    guardEnd = addDays(cycle.close, matchDays)
  const entryMap = new Map((await r.movements(card, guardStart, guardEnd)).map((e) => [e.id, e])),
    cancels = new Map<Id, Entry>()
  for (const e of await movedIssuerCharges(r, card, bills, priorDay(guardStart), cycle.start)) entryMap.set(e.id, e)
  const { placement: placements } = await sourcePlacements(r, card)
  for (const e of await placedMovements(r, card, placements, priorDay(cycle.start))) entryMap.set(e.id, e)
  const account = await r.document<Account>(card)
  must(account?.kind === 'card', 'Choose an existing credit card.')
  const issuer = source?.data.issuer,
    nextAtClose = existing
      ? (existing.closingDayNextBill ?? false)
      : source
        ? sourceClosingRule(account, source, cycle.close)
        : closingRuleOn(account, all, cycle.close, issuer)
  const entries = [...entryMap.values()],
    scope = { card, cycle, existing, previous, bills, placements, account, nextAtClose, issuer }
  for (const e of entries) if (e.kind === 'reversal' && e.linked) cancels.set(e.linked, e)
  const period = entries.filter((e) => cardDelta(e, card) !== 0 && countsInReviewCycle(e, scope)),
    amounts = new Map<Paise, Entry[]>()
  for (const e of period) {
    if (e.kind === 'reversal' || e.hidden || e.voided || cancels.has(e.id) || !movementKind(e, card)) continue
    const delta = cardDelta(e, card),
      bucket = amounts.get(delta) ?? []
    bucket.push(e)
    amounts.set(delta, bucket)
  }
  return { ...scope, overlap, entries, period, entryMap, cancels, amounts, guardStart, guardEnd }
}
function issuerClosing(raw: Paise, c: Context, close: Day, bill?: Pick<Statement, 'id' | 'card' | 'start' | 'close'>) {
  const totals = bill ? billTotals(bill, c.entries) : { deferred: 0, sameDayCredit: 0, sameDayPayment: 0 }
  const closingDayNextBill =
    close === c.cycle.close ? c.nextAtClose : closingRuleOn(c.account, [...c.bills.values()], close, c.issuer)
  return placedClosingLedger(
    raw,
    totals,
    { id: bill?.id, card: c.card, close, start: bill?.start, closingDayNextBill },
    c.entries,
    c.bills,
    c.placements,
  )
}
const expected: Record<StatementRowKind, ReviewKind | undefined> = {
  purchase: 'purchase',
  payment: 'payment',
  refund: 'refund',
  cashback: 'cashback',
  fees: 'fees',
  emi: 'emi',
  'other-charge': undefined,
  'other-credit': undefined,
}
const tokens = (s: string) =>
  new Set(
    s
      .normalize('NFKC')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((x) => x.length >= 3)
      .slice(0, 48),
  )
const hints = (r: StatementImportRow, e: Entry, kind: ReviewKind) => {
  const date = r.day === (e.issuerDay ?? e.day),
    posted = r.postedDay === e.day,
    days = Math.min(dayDistance(r.day, e.day), r.postedDay ? dayDistance(r.postedDay, e.day) : Infinity)
  const exactTime = Boolean(date && statementTime(r) && !e.timeFilled && e.time === statementTime(r))
  const timeConflict = Boolean(date && statementTime(r) && !e.timeFilled && e.time && statementTime(r) !== e.time)
  const rightKind = expected[displayedStatementKind(r)] === kind
  const target = tokens([e.label, e.merchant].filter(Boolean).join(' ')),
    wordHits = [...tokens(r.description)].filter((x) => target.has(x)).length
  // Exact dates first, then explicit type, local time and text. Stable entry IDs
  // only break presentation ties, never turn a tie into financial confidence.
  return {
    date,
    posted,
    days,
    exactTime,
    timeConflict,
    rightKind,
    wordHits,
    score: [days, Number(!rightKind), Number(timeConflict), Number(!exactTime), -wordHits],
  }
}
type Owner = { source: Id; row: Id; originRows?: readonly Id[] }
/** A cleared decision releases verification, not ownership of a movement
 * created by this particular source. Include the exact active successor. */
async function owners(r: Reader, all: readonly StatementReconciliation[], c: Context) {
  const map = new Map<Id, Owner>()
  const ownedIds = async (id: Id) => {
    const known = c.entryMap.get(id)
    const successor =
      known && !known.voided && !known.hidden && !c.cancels.has(id) ? id : (await reviewLineage(r, id, known)).current
    return new Set([id, ...(successor ? [successor] : [])])
  }
  for (const review of all)
    for (const d of review.decisions.filter(isReviewLink)) {
      for (const owned of await ownedIds(d.movement.entry)) {
        must(!map.has(owned), 'This card movement is claimed twice. Inspect the statement reviews.')
        map.set(owned, { source: review.source, row: d.rows[0].row })
      }
    }
  for (const review of all)
    for (const origin of [...review.origins, ...(review.provenLinks ?? []).filter((p) => c.bills.has(p.bill))])
      for (const owned of await ownedIds(origin.entry)) {
        const current = map.get(owned)
        must(
          !current || current.source === review.source,
          'This source-created movement is claimed by another statement.',
        )
        if (!current) map.set(owned, { source: review.source, row: origin.rows[0], originRows: origin.rows })
      }
  return map
}
const ownsOtherRow = (owner: Owner | undefined, source: Id, refs: readonly ReviewRowRef[]) =>
  Boolean(
    owner &&
    (owner.source !== source ||
      !owner.originRows ||
      owner.originRows.length !== refs.length ||
      owner.originRows.some((id) => !refs.some((x) => x.row === id))),
  )
/** A move is a billing-ownership mutation, not just a presentation action.
 * Recheck authoritative lineage within its transaction regardless of Compare. */
export async function assertUnreservedStatementMove(r: Reader, source: StatementImport, cycle: ReviewCycle, e: Entry) {
  const [ctx, reviews, sources] = await Promise.all([
    context(r, source.card, cycle, source),
    related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
    related<StatementImport>(r, 'statement-import', source.card),
  ])
  const active = activeStatementReviews(reviews, sources),
    claims = await owners(r, active, ctx)
  must(
    !claims.has(e.id),
    'This card movement is reserved by a statement source or confirmed bill. Review that source before moving it.',
  )
  const proof = await recordedSourceProof(r, ctx, active, sources),
    reason = protectedRecordedEntry(ctx, e, proof)
  must(!reason, reason ?? 'The movement belongs to a recorded bill.')
}

export interface ReviewCandidate {
  entry: Entry
  as: ReviewKind
  days: number
  exactDate: boolean
  exactTime: boolean
  timeConflict: boolean
  expectedKind: boolean
  textContext: boolean
  ownedBy?: Owner
  unavailable?: 'outside-cycle' | 'emi-components'
}
export interface ReviewCandidates {
  status: 'none' | 'candidate' | 'uncertain'
  repeats: number
  total: number
  items: ReviewCandidate[]
}
/** Rank the bounded current-cycle candidates; never pick a match automatically. */
async function ranked(
  r: Reader,
  c: Context,
  source: StatementImport,
  refs: ReviewRowRef[],
  reservation: Map<Id, Owner>,
  as?: ReviewKind,
): Promise<ReviewCandidates> {
  if (unsupportedRows(source, refs)) return { status: 'none', repeats: 0, total: 0, items: [] }
  const rows = refs.map((x) => sourceRow(source, x.row)),
    delta = sum(rows.map(signedRow))
  const group = as === 'emi' ? rowBindings(source, refs, 'emi').components : undefined
  const candidates: ({ e: Entry; kind: ReviewKind; score: number[] } & Omit<ReviewCandidate, 'entry' | 'as'>)[] = []
  for (const e of await movementGuard(r, c, rows)) {
    if (cardDelta(e, c.card) !== delta) continue
    const kind = movementKind(e, source.card)
    if (
      !kind ||
      (as && kind !== as) ||
      !rows.every((row) => allowsReviewKind(row, kind, source)) ||
      (await r.document<Reversed>('reversed:' + e.id))
    )
      continue
    const facts = rows.map((row) => hints(row, e, kind)),
      score = facts[0].score.map((_, p) => sum(facts.map((x) => x.score[p])))
    let belongs = !afterClosing(e, c.existing)
    if (reservation.has(e.id) && !countsInReviewCycle(e, c)) belongs = false
    const actual = group && belongs ? await reviewEmiActual(r, e, c.card) : undefined
    let unavailable: ReviewCandidate['unavailable'] = !belongs
      ? 'outside-cycle'
      : group && (!actual || emiParts.some((k) => group[k] !== actual[k]))
        ? 'emi-components'
        : undefined
    if (!unavailable && kind === 'emi')
      try {
        const p = await r.document<Plan>(e.linked!)
        must(p && e.installment, 'Choose a real issuer installment.')
        await assertStatementInstallment(r, source, refs, p, e.installment)
      } catch {
        unavailable = 'emi-components'
      }
    candidates.push({
      e,
      kind,
      score,
      days: Math.max(...facts.map((f) => f.days)),
      exactDate: facts.every((f) => f.date || f.posted),
      exactTime: facts.every((f) => f.exactTime),
      timeConflict: facts.some((f) => f.timeConflict),
      expectedKind: facts.every((f) => f.rightKind),
      textContext: facts.some((f) => f.wordHits > 0),
      ownedBy: reservation.get(e.id),
      unavailable,
    })
  }
  candidates.sort(
    (a, b) =>
      Number(Boolean(a.ownedBy || a.unavailable)) - Number(Boolean(b.ownedBy || b.unavailable)) ||
      a.score.reduce((found, n, i) => found || n - b.score[i], 0) ||
      compare(a.e.id, b.e.id),
  )
  // Equal signed rows can also compete when only one ledger entry exists. Page
  // and row ID never act as evidence that an apparent counterpart is unique.
  const repeats =
    rows.length !== 1
      ? rows.length
      : source.data.rows.filter(
          (row) => signedRow(row) === delta && candidates.some((x) => compatibleDays([row], x.e.day)),
        ).length
  const first = candidates[0],
    single =
      candidates.length === 1 &&
      repeats <= 1 &&
      first.exactDate &&
      !first.timeConflict &&
      first.expectedKind &&
      !first.ownedBy &&
      !first.unavailable
  return {
    status: !candidates.length ? 'none' : single ? 'candidate' : 'uncertain',
    repeats,
    total: candidates.length,
    items: candidates
      .slice(0, 30)
      .map(
        ({ e, kind, days, exactDate, exactTime, timeConflict, expectedKind, textContext, ownedBy, unavailable }) => ({
          entry: e,
          as: kind,
          days,
          exactDate,
          exactTime,
          timeConflict,
          expectedKind,
          textContext,
          ...(ownedBy ? { ownedBy } : {}),
          ...(unavailable ? { unavailable } : {}),
        }),
      ),
  }
}
export type ReviewRowState = 'open' | 'deferred' | 'skipped' | 'linked' | 'posted' | 'movement-changed'
export interface ReviewRowProjection {
  row: Id
  status: ReviewRowState
  decision?: ReviewDecision
  movement?: ReviewMovement
  changed?: 'cancelled' | 'replaced' | 'cycle' | 'evidence' | 'unsupported-type'
}
export type ReviewFlag =
  | 'source-gaps'
  | 'source-unverified'
  | 'source-difference'
  | 'source-summary-only'
  | 'cycle-overlap'
  | 'row-date-outside-cycle'
  | 'unresolved-rows'
  | 'unmatched-ledger'
  | 'later-opening'
  | 'prior-balance-difference'
  | 'closing-difference'
  | 'bill-unlinked'
  | 'bill-conflict'
  | 'bill-changed'
  | 'bill-rounding-unconfirmed'
export interface LaterOpening {
  days: { day: Day; amount: Paise }[]
  /** Other balance corrections since then. They were measured against the old opening balance. */
  corrections: ReviewMovement[]
  /** The balance on the day before the cycle, and the correction that sets it.
   * Absent when the statement neither prints that balance nor proves it. */
  before?: { day: Day; balance: Paise; amount: Paise; derived?: true }
}
export interface ReviewProjection {
  version: 1
  importId: Id
  card: Id
  cycle?: ReviewCycle
  status: 'staged' | 'in-review' | 'needs-attention' | 'reconciled'
  flags: ReviewFlag[]
  source: {
    printed: StatementImport['data']['printed']
    charges: Paise
    credits: Paise
    netCharge: Paise
    roundingCandidate?: Paise
    roundingNoted?: Paise
  }
  rows: ReviewRowProjection[]
  matched: { rows: number; movements: number; charges: Paise; credits: Paise }
  /** An opening balance dated after this cycle began, and the two corrections that move it before the cycle. */
  opening?: LaterOpening
  ledger?: {
    previousSigned: Paise
    closingSigned: Paise
    previousDifference?: Paise
    closingDifference?: Paise
    unmatched: ReviewMovement[]
  }
  bill?: {
    id: Id
    status: 'attached' | 'changed' | 'withdrawn'
    printedTotal: Paise
    printedMinimum: Paise
    paid?: Paise
    creditsApplied?: Paise
    remaining?: Paise
    minimumRemaining?: Paise
    roundingApplied?: Paise
  }
}
export interface ReviewView {
  revision: number
  source: StatementImport
  review?: StatementReconciliation
  report: ReviewProjection
  provisionalCycle?: true
  validation?: StatementValidation
  billOption?: { state: 'attach' | 'record' | 'blocked'; id?: Id; rounding?: Paise; reasons: ReviewFlag[] }
}
/** Commands with this prefix move a card's opening balance to an earlier day. */
export const openingMove = 'opening-move:'
/** A card added with what is owed today already includes every older statement
 * row. Once a matching correction on the same day cancels it, it counts no more. */
export async function laterOpening(r: Reader, card: Id, from: Day) {
  const found = await r.movements(card, from, LAST_DAY),
    undone = new Set(found.flatMap((e) => (e.kind === 'reversal' && e.linked ? [e.linked] : [])))
  const live = found.filter(
      (e) => !e.voided && !e.hidden && !undone.has(e.id) && (e.kind === 'opening' || e.kind === 'adjustment'),
    ),
    days = new Map<Day, Paise>()
  const starts = live.filter(
    (e) => e.kind === 'opening' || e.id.startsWith(openingMove) || e.label.startsWith('Opening balance moved before'),
  )
  for (const e of starts) days.set(e.day, sum([days.get(e.day) ?? 0, cardDelta(e, card)]))
  // A correction typed in by hand also moves it, if it cancels the balance exactly.
  for (const [day, amount] of days) {
    const own =
      amount === 0
        ? undefined
        : live.find((e) => e.day === day && !starts.includes(e) && cardDelta(e, card) === -amount)
    if (own) {
      starts.push(own)
      days.set(day, 0)
    }
  }
  return {
    days: [...days]
      .filter(([, amount]) => amount !== 0)
      .map(([day, amount]) => ({ day, amount }))
      .sort((a, b) => compare(a.day, b.day)),
    moved: new Set(starts.filter((e) => days.get(e.day) === 0).map((e) => e.id)),
    corrections: live.filter((e) => !starts.includes(e) && cardDelta(e, card) !== 0),
  }
}
const sourceGate = (source: StatementImport, rounding?: Paise): ReviewFlag[] => {
  const a = assessStatementImport(source.data),
    p = source.data.printed
  const result: ReviewFlag[] = []
  if (a.completeness === 'review-needed') result.push('source-gaps')
  if (a.status === 'unverified' || !reviewPrinted(source)) result.push('source-unverified')
  if (
    a.checks.some((x) => x.difference !== undefined && x.difference !== 0) &&
    !(rounding !== undefined && rounding === a.roundingCandidate)
  )
    result.push('source-difference')
  // These printed add-ons are outside the issuer's enumerated debit totals.
  // Do not convert them into transaction rows or assume a transaction includes them.
  if (p.financeCharges || p.feesAndInterest || p.cashWithdrawal) result.push('source-summary-only')
  return result
}
const billRounding = (s: Statement | undefined) => (s?.roundingEntry ? s.roundingDelta : undefined)
async function projection(
  r: Reader,
  source: StatementImport,
  review?: StatementReconciliation,
  ctx?: Context,
): Promise<ReviewProjection> {
  const a = assessStatementImport(source.data)
  const report: ReviewProjection = {
    version: 1,
    importId: source.id,
    card: source.card,
    cycle: review?.cycle,
    status: 'staged',
    flags: sourceGate(source),
    source: {
      printed: source.data.printed,
      charges: a.charges,
      credits: a.credits,
      netCharge: a.net,
      ...(a.roundingCandidate !== undefined ? { roundingCandidate: a.roundingCandidate } : {}),
      ...(source.reviewed.issuerRounding !== undefined ? { roundingNoted: source.reviewed.issuerRounding } : {}),
    },
    rows: [],
    matched: { rows: 0, movements: 0, charges: 0, credits: 0 },
  }
  const decisions = new Map<Id, ReviewRowProjection>()
  if (review && ctx) {
    const matched = new Set<Id>()
    const getEntry = (id: Id) => ctx.entryMap.get(id) ?? r.entry(id)
    const bill = review.bill ? await r.document<Statement>(review.bill.id) : undefined
    const current = Boolean(bill && live(bill) && billAgrees(bill, source, review.cycle))
    const rounding = current && review.bill?.rounding === billRounding(bill) ? review.bill?.rounding : undefined
    report.flags = sourceGate(source, rounding)
    if (ctx.overlap) report.flags.push('cycle-overlap')
    // Date is immutable. A confirmed source decision, not today's date rule, establishes membership.
    for (const d of review.decisions) {
      const base = { decision: d },
        e = isReviewLink(d) ? await getEntry(d.movement.entry) : undefined
      let status: ReviewRowState =
        d.mode === 'defer' ? 'deferred' : d.mode === 'skip' ? 'skipped' : d.mode === 'link' ? 'linked' : 'posted'
      let changed: ReviewRowProjection['changed']
      if (isReviewLink(d)) {
        if (!e || e.voided || e.hidden || ctx.cancels.has(e.id) || (await r.document<Reversed>('reversed:' + e.id))) {
          const lineage = e ? await reviewLineage(r, e.id, e) : undefined
          changed = lineage?.current ? 'replaced' : 'cancelled'
        } else if (!d.rows.every((ref) => allowsReviewKind(sourceRow(source, ref.row), d.as, source)))
          changed = 'unsupported-type'
        else if (!countsInReviewCycle(e, ctx)) changed = 'cycle'
        else {
          try {
            validateMovement(source, d.rows, d.as, e, await reviewEmiActual(r, e, source.card))
            if (canonical(movementEvidence(e, source.card)) !== canonical(d.movement)) changed = 'evidence'
          } catch {
            changed = 'evidence'
          }
        }
        if (changed) status = 'movement-changed'
        else if (e) {
          matched.add(e.id)
          report.matched.rows += d.rows.length
          const delta = cardDelta(e, source.card)
          report.matched.charges = sum([report.matched.charges, Math.max(0, -delta)])
          report.matched.credits = sum([report.matched.credits, Math.max(0, delta)])
        }
      }
      for (const ref of d.rows)
        decisions.set(ref.row, {
          ...base,
          row: ref.row,
          status,
          ...(changed ? { changed } : {}),
          ...(isReviewLink(d) && !changed ? { movement: d.movement } : {}),
        })
    }
    const outside = source.data.rows.filter(
      (row) => (row.postedDay ?? row.day) < review.cycle.start || (row.postedDay ?? row.day) > review.cycle.close,
    )
    if (outside.some((row) => !decisions.get(row.id)?.movement)) report.flags.push('row-date-outside-cycle')
    else if (outside.length && source.data.issues.every((x) => x.code === 'row-outside-period'))
      report.flags = report.flags.filter((x) => x !== 'source-gaps')
    for (const d of review.decisions.filter(isReviewLink))
      if (d.as === 'payment') {
        const e = await getEntry(d.movement.entry)
        if (
          e &&
          (await statementPaymentTarget(
            r,
            source,
            review.cycle,
            e,
            d.rows.map((x) => sourceRow(source, x.row)),
          ))
        ) {
          report.flags.push('unmatched-ledger')
          break
        }
      }
    report.matched.movements = matched.size
    const months = (await r.document<Catalog>('catalog'))?.months ?? []
    const rawPrevious = await balanceAt(r, months, source.card, priorDay(review.cycle.start))
    const previousSigned = issuerClosing(rawPrevious, ctx, priorDay(review.cycle.start), ctx.previous)
    const rawClose = await balanceAt(r, months, source.card, review.cycle.close)
    const closingSigned = issuerClosing(rawClose, ctx, review.cycle.close, {
      ...review.cycle,
      card: source.card,
      id: ctx.existing?.id ?? '',
    })
    const opening = await laterOpening(r, source.card, review.cycle.start)
    const unmatched: ReviewMovement[] = netIssuerRounding(ctx.period, source.card, ctx.bills)
      .filter(
        (e) =>
          !ctx.existing ||
          e.id !== ctx.existing.roundingEntry ||
          e.day !== ctx.existing.close ||
          cardDelta(e, source.card) !== -ctx.existing.roundingDelta!,
      )
      .map((e) => movementEvidence(e, source.card))
    for (const e of ctx.period) {
      if (matched.has(e.id) || e.kind === 'statement-rounding' || opening.moved.has(e.id)) continue
      if (e.kind === 'reversal') {
        const original = e.linked ? (ctx.entryMap.get(e.linked) ?? (await r.entry(e.linked))) : undefined
        if (original?.day === e.day) continue
      } else if (e.voided || ctx.cancels.has(e.id)) {
        const reversal = ctx.cancels.get(e.id) ?? (e.voided ? await r.entry(e.voided.by) : undefined)
        if (reversal?.day === e.day) continue
      }
      unmatched.push(movementEvidence(e, source.card))
    }
    unmatched.sort((a, b) => compare(a.day, b.day) || compare(a.entry, b.entry))
    const prev = source.data.printed.previousBalance,
      total = source.data.printed.totalDue
    const previousDifference = prev === undefined ? undefined : sum([prev, previousSigned])
    const closingDifference = total === undefined ? undefined : sum([total, -Math.max(0, -closingSigned)])
    report.ledger = { previousSigned, closingSigned, previousDifference, closingDifference, unmatched }
    if (report.matched.rows !== source.data.rows.length) report.flags.push('unresolved-rows')
    if (unmatched.length) report.flags.push('unmatched-ledger')
    if (opening.days.length) {
      // Some issuers print no previous balance. Their total less this cycle's rows
      // gives it, but only if every row was read and every printed figure agrees.
      const proved = a.status === 'figures-match' && total !== undefined ? sum([total, -a.net]) : undefined,
        printed = prev ?? proved
      report.opening = {
        days: opening.days,
        corrections: opening.corrections.map((e) => movementEvidence(e, source.card)),
        ...(printed === undefined
          ? {}
          : {
              before: {
                day: priorDay(review.cycle.start),
                balance: 0 - printed,
                amount: 0 - sum([printed, previousSigned]),
                ...(prev === undefined ? { derived: true as const } : {}),
              },
            }),
      }
      report.flags.push('later-opening')
    }
    if (previousDifference) report.flags.push('prior-balance-difference')
    if (closingDifference) report.flags.push('closing-difference')
    if (review.bill) {
      report.bill = {
        id: review.bill.id,
        status: bill?.withdrawn ? 'withdrawn' : current ? 'attached' : 'changed',
        printedTotal: review.bill.total,
        printedMinimum: review.bill.minimum,
        ...(current && bill
          ? {
              paid: bill.paid,
              creditsApplied: bill.creditApplied ?? 0,
              remaining: remainingBill(bill),
              minimumRemaining: remainingMinimum(bill),
              roundingApplied: billRounding(bill),
            }
          : {}),
      }
      if (!current) report.flags.push('bill-changed')
      else if (billRounding(bill) !== undefined && rounding === undefined)
        report.flags.push('bill-rounding-unconfirmed')
    } else if (ctx.existing && !billAgrees(ctx.existing, source, review.cycle)) report.flags.push('bill-conflict')
    else report.flags.push('bill-unlinked')
    report.status = !report.flags.length
      ? 'reconciled'
      : report.flags.every((x) => x === 'bill-unlinked' || x === 'unresolved-rows')
        ? 'in-review'
        : 'needs-attention'
  }
  report.rows = source.data.rows.map((row) => decisions.get(row.id) ?? { row: row.id, status: 'open' })
  return report
}
/** An adjustment on a saved bill can be confirmed if the PDF shows the same one,
 * or shows too little to tell. Printed figures that agree leave nothing to round. */
const supportsRounding = (source: StatementImport, rounding: Paise) => {
  const { status, roundingCandidate } = assessStatementImport(source.data)
  return roundingCandidate === undefined ? status !== 'figures-match' : roundingCandidate === rounding
}
function billOption(
  source: StatementImport,
  review: StatementReconciliation,
  report: ReviewProjection,
  ctx: Context,
): NonNullable<ReviewView['billOption']> {
  if (ctx.overlap) return { state: 'blocked', reasons: ['cycle-overlap'] }
  if (ctx.existing) {
    if (!billAgrees(ctx.existing, source, review.cycle)) return { state: 'blocked', reasons: ['bill-conflict'] }
    const rounding = billRounding(ctx.existing)
    return {
      state: 'attach',
      id: ctx.existing.id,
      ...(rounding !== undefined && Math.abs(rounding) <= 100 && rounding !== 0 && supportsRounding(source, rounding)
        ? { rounding }
        : {}),
      reasons: [],
    }
  }
  const diff = report.ledger!.closingDifference
  const candidate =
    diff !== undefined &&
    diff !== 0 &&
    Math.abs(diff) <= 100 &&
    report.ledger!.closingSigned <= 0 &&
    report.source.roundingCandidate === diff
      ? diff
      : undefined
  const flaws = report.flags.filter(
    (x) =>
      !['bill-unlinked', 'bill-changed'].includes(x) &&
      !(candidate !== undefined && x === 'closing-difference') &&
      !(x === 'source-difference' && candidate !== undefined && candidate === report.source.roundingCandidate),
  )
  return flaws.length
    ? { state: 'blocked', reasons: flaws }
    : { state: 'record', ...(candidate !== undefined ? { rounding: candidate } : {}), reasons: [] }
}
export function printedReviewCycle(source: StatementImport) {
  const c = { start: source.data.period.start, close: source.data.period.close, due: source.data.period.due }
  if (!c.start || !c.close || !c.due) return
  const cycle: ReviewCycle = { start: c.start, close: c.close, due: c.due }
  try {
    validateReviewCycle(source, cycle, today())
    if (dayDistance(c.start, c.close) <= 93) return cycle
  } catch {
    /* The printed dates break a rule, so the review asks for the cycle instead. */
  }
}
export async function issuerIdentityForPlan(r: Reader, source: StatementImport, plan: Plan) {
  const [sources, reviews] = await Promise.all([
    related<StatementImport>(r, 'statement-import', source.card),
    related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
  ])
  const byId = new Map(sources.map((s) => [s.id, s])),
    identities = new Set<string>()
  if (plan.issuerLoan) identities.add(normalizeMerchant(plan.issuerLoan))
  for (const rev of activeStatementReviews(reviews, sources))
    for (const x of rev.issuerBindings ?? []) if (x.plan === plan.id) identities.add(normalizeMerchant(x.identity))
  for (const rev of activeStatementReviews(reviews, sources))
    for (const d of rev.decisions.filter(isReviewLink)) {
      if (d.as !== 'emi') continue
      const e = await r.entry(d.movement.entry)
      if (!e || e.linked !== plan.id) continue
      const old = byId.get(rev.source)
      if (!old) continue
      for (const ref of d.rows) {
        const ev = installmentEvidence(old, sourceRow(old, ref.row)),
          name = ev?.identity ?? ev?.reference
        if (name) identities.add(normalizeMerchant(name))
      }
    }
  return identities
}
async function assertStatementInstallment(
  r: Reader,
  source: StatementImport,
  refs: ReviewRowRef[],
  plan: Plan,
  id: Id,
  actual?: import('../core/model').CardComponents,
) {
  const history = await issuerIdentityForPlan(r, source, plan)
  const printed = refs
    .map((ref) => installmentEvidence(source, sourceRow(source, ref.row)))
    .flatMap((x) => {
      const name = x?.identity ?? x?.reference
      return name ? [normalizeMerchant(name)] : []
    })
  must(
    !history.size || printed.every((x) => history.has(x)),
    'This plan was already verified against a different issuer loan.',
  )
  assertIssuerInstallment(source, refs, plan, id, actual)
}
export async function readStatementTaxChoices(r: Reader, source: StatementImport, row: StatementImportRow) {
  const [sources, reviews, plans] = await Promise.all([
    related<StatementImport>(r, 'statement-import', source.card),
    related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
    r.list<Plan>('plan'),
  ])
  const imports = new Map(sources.filter((x) => !x.discarded).map((x) => [x.id, x])),
    refs = new Map<string, { plan: Id; installment: Id; day?: Day; close?: Day }[]>()
  for (const rev of activeStatementReviews(reviews, sources)) {
    const old = imports.get(rev.source)
    if (!old || old.id === source.id) continue
    for (const d of rev.decisions.filter(isReviewLink)) {
      if (d.as !== 'emi') continue
      const e = await r.entry(d.movement.entry)
      if (!e?.linked || !e.installment || e.voided || e.hidden) continue
      for (const ref of d.rows) {
        const line = sourceRow(old, ref.row),
          ev = installmentEvidence(old, line),
          reference = ev?.reference ?? loanReference(line.description)
        if (ev?.part !== 'interest' || !reference) continue
        const xs = refs.get(reference) ?? []
        xs.push({ plan: e.linked, installment: e.installment, day: e.issuerDay ?? e.day, close: rev.cycle.close })
        refs.set(reference, xs)
      }
    }
  }
  return assessLaterTax(source, row, plans, refs)
}
export async function statementBillProof(r: Reader, bill: Statement) {
  const ctx = await context(r, bill.card, bill),
    months = (await r.document<Catalog>('catalog'))?.months ?? []
  const raw = await balanceAt(r, months, bill.card, bill.close),
    closing = issuerClosing(raw, ctx, bill.close, bill)
  const before = await balanceAt(r, months, bill.card, priorDay(bill.start)),
    opening = issuerClosing(before, ctx, priorDay(bill.start), ctx.previous)
  const active = ctx.period.filter(
    (e) =>
      !e.hidden &&
      !e.voided &&
      e.kind !== 'reversal' &&
      !ctx.cancels.has(e.id) &&
      !['opening', 'adjustment', 'statement-rounding'].includes(e.kind),
  )
  return {
    closing,
    opening,
    rows: active
      .map((e) => ({ entry: e.id, delta: cardDelta(e, bill.card), kind: e.kind, day: e.day }))
      .sort((a, b) => compare(a.entry, b.entry)),
  }
}
type BillProof = Awaited<ReturnType<typeof statementBillProof>>
type BillProofReturns = Map<Id, BillProof>
/** A source placement is not a new posting. Derive its exact inverse against
 * the *pre*-operation book using the same closing/period projections. Opening
 * and closing are cumulative, so intervening bills can change without gaining
 * a row. Only independently proven older snapshots may receive that inverse. */
export async function statementProofReturns(
  r: Reader,
  source: StatementImport,
  review: StatementReconciliation | undefined,
  before: ReadonlyMap<Id, { bill: Statement; proof: BillProof }>,
  clearRow?: Id,
) {
  const returns: BillProofReturns = new Map()
  if (!review) return returns
  const owned = new Set([
    ...(review.ownedEntries ?? []),
    ...review.origins.map((x) => x.entry),
    ...(review.relatedEntries ?? []),
    ...(review.corrections ?? []).map((x) => x.replacement),
  ])
  const links = review.decisions
    .filter(isReviewLink)
    .filter(
      (d) =>
        d.mode === 'link' && !owned.has(d.movement.entry) && (!clearRow || d.rows.some((ref) => ref.row === clearRow)),
    )
  const allocations = clearRow ? [] : (review.allocatedPayments ?? [])
  if (!links.length && !allocations.length) return returns
  const ctx = await context(r, source.card, review.cycle, source)
  const [all, sources] = await Promise.all([
    related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
    related<StatementImport>(r, 'statement-import', source.card),
  ])
  const proof = await recordedSourceProof(r, ctx, activeStatementReviews(all, sources), sources)
  type Effect = {
    entry: Entry
    restored: Entry
    operation: Id
    rows: StatementImportRow[]
    release: boolean
    allocationBill?: Id
    matchTolerance?: number
  }
  const effects = new Map<Id, Effect>()
  for (const d of links) {
    const e = await r.entry(d.movement.entry),
      pin = e && placementFor(e, ctx.placements)
    if (
      !e ||
      e.hidden ||
      e.voided ||
      (await r.document<Reversed>('reversed:' + e.id)) ||
      pin?.source !== source.id ||
      !boundsEqual(pin, review.cycle) ||
      canonical(movementEvidence(e, source.card)) !== canonical(d.movement)
    )
      continue
    effects.set(e.id, {
      entry: e,
      restored: e,
      operation: d.operation,
      rows: d.rows.map((ref) => sourceRow(source, ref.row)),
      release: true,
      matchTolerance: d.matchTolerance,
    })
  }
  // Clear only releases a source association. Undo additionally reverses
  // allocations actually created by this review, including a previously
  // cleared row. Prove the complete allocation state against its saved audit.
  for (const x of allocations) {
    const [op, audit, e] = await Promise.all([
      r.recorded?.(x.operation),
      r.document<BillLink>(x.operation),
      r.entry(x.entry),
    ])
    if (
      op?.type !== 'statement-payment-allocation' ||
      op.entry !== x.entry ||
      op.restore ||
      !audit?.after ||
      audit.entry !== x.entry ||
      !e ||
      owned.has(e.id) ||
      e.hidden ||
      e.voided ||
      !isPayment(e)
    )
      continue
    if (
      canonical(audit.after) !==
      canonical({
        ...(e.statement ? { statement: e.statement } : {}),
        ...(e.statementAllocations?.length ? { statementAllocations: e.statementAllocations } : {}),
      })
    )
      continue
    const restored = { ...e }
    if (audit.previous.statement) restored.statement = audit.previous.statement
    else delete restored.statement
    if (audit.previous.statementAllocations?.length) restored.statementAllocations = audit.previous.statementAllocations
    else delete restored.statementAllocations
    const effect = effects.get(e.id) ?? { entry: e, restored: e, operation: x.operation, rows: [], release: false }
    effects.set(e.id, { ...effect, restored, allocationBill: op.bill })
  }
  if (!effects.size) return returns
  for (const [id, { bill, proof: original }] of before) {
    if (bill.close >= review.cycle.start || ![...effects.values()].some(({ entry }) => entry.day <= bill.close))
      continue
    const scope = await context(r, source.card, bill),
      earlier = proof.get(id),
      rows = new Map(original.rows.map((row) => [row.entry, row]))
    const recording = bill.recordedBy ?? earlier?.operation
    const known = recording && (await r.operationRevision?.(recording)),
      attached = earlier?.operation && (await r.operationRevision?.(earlier.operation))
    let opening = original.opening,
      closing = original.closing,
      changed = false
    for (const effect of effects.values()) {
      const { entry, restored, operation, release } = effect
      const linked = await r.operationRevision?.(operation)
      if (
        known === undefined ||
        typeof known !== 'number' ||
        linked === undefined ||
        known >= linked ||
        (earlier && (!attached || attached >= linked))
      )
        continue
      if (
        effect.rows.some((row) =>
          earlier?.pdf.data.rows.some((old) =>
            sourceIdentityOverlap(
              source,
              row,
              earlier.pdf,
              old,
              effect.matchTolerance ?? defaultStatementPreferences.tolerance,
            ),
          ),
        )
      )
        continue
      // The prior book had neither a matching printed occurrence nor an
      // independently confirmed placement on the newer cycle. For a payment
      // spanning the immediately previous close, exact source evidence is
      // sufficient even when no (or no remaining) settlement was allocated.
      // The confirmed link already passed its original matching rules; a
      // later tolerance preference must not change its historical inverse.
      const boundaryPayment =
        movementKind(entry, source.card) === 'payment' &&
        entry.day === bill.close &&
        bill.close === priorDay(review.cycle.start) &&
        (effect.allocationBill === id ||
          (release && effect.rows.length === 1 && cardDelta(entry, source.card) === signedRow(effect.rows[0])))
      const placements = new Map(scope.placements)
      if (release) placements.delete(entry.id)
      const projected = { ...scope, placements }
      const oldRow = rows.get(entry.id),
        newRow = countsInReviewCycle(restored, projected)
      // New membership in an older cycle requires its complete omitted-row
      // evidence, except for the verified prior-close repayment above. Never
      // license taking away an earlier confirmed printed member.
      if ((oldRow && !newRow) || (!oldRow && newRow && !earlier?.complete && !boundaryPayment)) continue
      const delta = cardDelta(entry, source.card),
        at = (e: Entry, c: Context, day: Day, b?: Pick<Statement, 'id' | 'card' | 'start' | 'close'>) =>
          issuerClosing(e.day <= day ? delta : 0, { ...c, entries: [e] }, day, b)
      const priorClose = priorDay(bill.start)
      const openDelta = sum([
        at(restored, projected, priorClose, scope.previous),
        -at(entry, scope, priorClose, scope.previous),
      ])
      const closeDelta = sum([at(restored, projected, bill.close, bill), -at(entry, scope, bill.close, bill)])
      if (!oldRow && newRow) rows.set(entry.id, { entry: entry.id, delta, kind: entry.kind, day: entry.day })
      if (openDelta || closeDelta || (!oldRow && newRow)) {
        opening = sum([opening, openDelta])
        closing = sum([closing, closeDelta])
        changed = true
      }
    }
    if (changed)
      returns.set(id, { opening, closing, rows: [...rows.values()].sort((a, b) => compare(a.entry, b.entry)) })
  }
  return returns
}
export async function protectRecordedBillProof(
  r: Reader,
  before: ReadonlyMap<Id, { bill: Statement; proof: BillProof }>,
  except?: Id,
  returns?: BillProofReturns,
) {
  for (const [id, x] of before) {
    if (id === except) continue
    const b = await r.document<Statement>(id)
    must(
      b &&
        live(b) &&
        b.total === x.bill.total &&
        b.minimum === x.bill.minimum &&
        boundsEqual(b, x.bill) &&
        canonical(await statementBillProof(r, b)) === canonical(returns?.get(id) ?? x.proof),
      'This operation would change the confirmed printed membership or closing evidence of ' +
        x.bill.name +
        '. Review that recorded bill first.',
    )
  }
}
export async function recordedBillProofs(r: Reader, card: Id) {
  const result = new Map<Id, { bill: Statement; proof: Awaited<ReturnType<typeof statementBillProof>> }>()
  for (const b of (await related<Statement>(r, 'statement', card)).filter(live))
    result.set(b.id, { bill: b, proof: await statementBillProof(r, b) })
  return result
}
export interface SettlementChoice {
  entry: Id
  bill: Id
  amount: Paise
  billName: string
}
function closingPaymentBoundary(
  row: StatementImportRow,
  e: Entry,
  source: StatementImport,
  prior: Statement,
  cycle: ReviewCycle,
  tolerance: number,
) {
  const t = statementTime(row, source),
    et = e.timeFilled ? undefined : e.time
  return (
    row.day === prior.close ||
    Boolean(
      t &&
      et &&
      row.day === cycle.start &&
      Math.abs(Date.parse(row.day + 'T' + t + ':00Z') - Date.parse(e.day + 'T' + et + ':00Z')) <= tolerance * 60000,
    )
  )
}
/** Bilateral evidence: the next source prints a genuine prior-close credit and
 * the already-known payment sits on that close. Printed ownership and the
 * earlier bill settlement remain two independent facts. */
export async function statementPaymentTarget(
  r: Reader,
  source: StatementImport,
  cycle: ReviewCycle,
  e: Entry,
  rows: readonly StatementImportRow[],
): Promise<SettlementChoice | undefined> {
  if (
    movementKind(e, source.card) !== 'payment' ||
    rows.length !== 1 ||
    explicitReviewKind(rows[0], source) !== 'payment' ||
    cardDelta(e, source.card) !== signedRow(rows[0])
  )
    return
  const bills = (await related<Statement>(r, 'statement', source.card)).filter(live)
  const prior = bills.find((b) => b.close === priorDay(cycle.start) && e.day === b.close)
  if (
    !prior ||
    e.statement === prior.id ||
    e.statementAllocations?.some((x) => x.id === prior.id) ||
    remainingBill(prior) <= 0
  )
    return
  // Statement totals are cumulative snapshots, not disjoint debts. A payment
  // entered before this bill existed may already count against older bills.
  // Those allocations are not evidence that it paid *this* closing bill, nor
  // do they consume the amount available to its cumulative balance.
  const earlier = new Set(bills.filter((b) => b.close < prior.close).map((b) => b.id))
  if ((e.statement && !earlier.has(e.statement)) || e.statementAllocations?.some((a) => !earlier.has(a.id))) return
  const tolerance = (await r.document<StatementPreferences>('statement-preferences'))?.tolerance ?? 5
  if (!closingPaymentBoundary(rows[0], e, source, prior, cycle, tolerance)) return
  return {
    entry: e.id,
    bill: prior.id,
    amount: Math.min(cardDelta(e, source.card), remainingBill(prior)),
    billName: prior.name,
  }
}
const historyReason =
  'This transaction may already belong to an earlier statement or another recorded statement. Verify the original bill before moving it.'
/** Associate recorded bills with the real attached or creating PDF, even
 * after the optional review association was removed. */
async function recordedSourceProof(
  r: Reader,
  ctx: Context,
  others: readonly StatementReconciliation[],
  sources: readonly StatementImport[],
) {
  const byId = new Map(sources.filter((x) => !x.discarded).map((s) => [s.id, s])),
    proof = new Map<Id, { pdf: StatementImport; complete: boolean; operation?: Id }>()
  for (const b of ctx.bills.values()) {
    const association = others.find((x) => x.bill?.id === b.id)
    let pdf = association ? byId.get(association.source) : undefined,
      operation = association?.bill?.operation
    if (!pdf && b.id.endsWith(':bill')) {
      const creation = await r.recorded?.(b.id.slice(0, -5))
      if (creation?.type === 'statement-review' && creation.action.type === 'record-bill') {
        pdf = byId.get(creation.importId)
        operation = creation.id
      }
    }
    if (pdf) {
      const a = assessStatementImport(pdf.data),
        printed = reviewPrinted(pdf)
      const complete =
        a.completeness === 'no-known-gaps' &&
        !pdf.data.printed.financeCharges &&
        !pdf.data.printed.feesAndInterest &&
        !pdf.data.printed.cashWithdrawal &&
        printed?.total === b.total &&
        printed.minimum === b.minimum &&
        (a.status === 'figures-match' || (a.roundingCandidate !== undefined && a.roundingCandidate === b.roundingDelta))
      proof.set(b.id, { pdf, complete, operation })
    }
  }
  return proof
}
type RecordedSourceProof = Awaited<ReturnType<typeof recordedSourceProof>>
const proofReason = (pdf: boolean) =>
  pdf
    ? 'The older statement PDF has incomplete or unverified extraction. It cannot prove this transaction was omitted. Check the original bill before moving or adding it.'
    : 'An older recorded bill has no PDF proving this transaction was excluded. Check that original bill before moving or adding it.'
/** A midnight match can have an occurrence day in a recorded bill even when
 * the source row date is just outside it. Validate actual current membership,
 * not just the new PDF date. A complete independently proved omission is
 * eligible for late placement. Repayment allocation is handled separately. */
function protectedRecordedEntry(ctx: Context, e: Entry, proof: RecordedSourceProof) {
  if (movementKind(e, ctx.card) === 'payment') return
  const bills = [...ctx.bills.values()]
  for (const b of bills) {
    if (boundsEqual(b, ctx.cycle) || proof.get(b.id)?.complete) continue
    const previous = bills.find((p) => p.close === priorDay(b.start))
    if (countsInReviewCycle(e, { ...ctx, cycle: b, existing: b, previous, nextAtClose: b.closingDayNextBill ?? false }))
      return proofReason(proof.has(b.id))
  }
}
/** Immutable document evidence wins over a missing journal match. Compare
 * all other active source rows, irrespective of the order of import, including
 * staged rows and cleared links. Never infer a late charge from amount alone. */
async function historicalRows(
  r: Reader,
  ctx: Context,
  source: StatementImport,
  others: readonly StatementReconciliation[],
  sources: readonly StatementImport[],
  tolerance = 5,
  proof?: RecordedSourceProof,
) {
  const found = new Map<Id, string>()
  proof ??= await recordedSourceProof(r, ctx, others, sources)
  const otherSources = sources.filter((s) => !s.discarded && s.id !== source.id)
  const reviewBySource = new Map(others.map((x) => [x.source, x])),
    recordedSources = new Set([...proof.values()].map((p) => p.pdf.id))
  const buckets = new Map<Paise, { s: StatementImport; row: StatementImportRow }[]>()
  for (const s of otherSources) {
    const other = reviewBySource.get(s.id),
      close = other?.cycle.close ?? s.data.period.close ?? s.data.period.statementDate
    // Mere staging must not let a later cycle lock an older canonical
    // source. A later confirmed row or live bill still takes precedence;
    // this also catches older PDFs loaded after a later one was recorded.
    const earlier = close
      ? close < ctx.cycle.close
      : s.data.rows.length > 0 && s.data.rows.every((row) => (row.postedDay ?? row.day) < ctx.cycle.start)
    const confirmed = new Set<Id>()
    if (!earlier && !recordedSources.has(s.id) && other && !other.undone) {
      for (const d of other.decisions.filter(isReviewLink)) for (const ref of d.rows) confirmed.add(ref.row)
      for (const origin of [...other.origins, ...(other.provenLinks ?? []).filter((p) => ctx.bills.has(p.bill))])
        if ((await reviewLineage(r, origin.entry, ctx.entryMap.get(origin.entry))).current)
          for (const row of origin.rows) confirmed.add(row)
    }
    for (const row of s.data.rows)
      if (earlier || recordedSources.has(s.id) || confirmed.has(row.id)) {
        const k = signedRow(row),
          xs = buckets.get(k) ?? []
        xs.push({ s, row })
        buckets.set(k, xs)
      }
  }
  for (const row of source.data.rows) {
    if ((buckets.get(signedRow(row)) ?? []).some((x) => sourceIdentityOverlap(source, row, x.s, x.row, tolerance))) {
      found.set(row.id, historyReason)
      continue
    }
    const old = [...ctx.bills.values()].find((b) => {
      if (b.close >= ctx.cycle.close || row.day < b.start || row.day > b.close) return false
      const pdf = proof!.get(b.id)
      if (pdf) return !pdf.complete
      return !(
        row.day === b.close &&
        closingRuleOn(ctx.account, [...ctx.bills.values()], b.close, ctx.issuer) &&
        !['emi'].includes(explicitReviewKind(row, source) ?? '')
      )
    })
    if (old) {
      let provenSettlement = false
      if (explicitReviewKind(row, source) === 'payment')
        for (const e of ctx.entries)
          if (!e.hidden && !e.voided && (await statementPaymentTarget(r, source, ctx.cycle, e, [row]))) {
            provenSettlement = true
            break
          }
      if (!provenSettlement) found.set(row.id, proofReason(proof.has(old.id)))
    }
  }
  return found
}
function historicConflicts(
  ctx: Context,
  source: StatementImport,
  entries: readonly Entry[],
  claimed: ReadonlyMap<Id, Owner>,
  proof: RecordedSourceProof,
) {
  const out = new Map<Id, string>()
  for (const e of entries) {
    if (claimed.get(e.id) && claimed.get(e.id)!.source !== source.id) out.set(e.id, historyReason)
    else if (afterClosing(e, ctx.existing))
      out.set(e.id, 'This movement is allocated after this bill closed. Review its settlement link in Activity.')
    else {
      const reason = protectedRecordedEntry(ctx, e, proof)
      if (reason) out.set(e.id, reason)
    }
  }
  return out
}
export async function readStatementReview(r: Reader, id: Id, revision: number, validate = true): Promise<ReviewView> {
  const source = await r.document<StatementImport>(id)
  must(source?.type === 'statement-import' && !source.discarded, 'The source is unavailable or was discarded.')
  const saved = await r.document<StatementReconciliation>(reviewId(id)),
    cycle = saved?.cycle ?? printedReviewCycle(source)
  const review =
    saved ??
    (cycle
      ? {
          type: 'statement-reconciliation' as const,
          version: 1 as const,
          id: reviewId(id),
          source: id,
          card: source.card,
          cycle,
          decisions: [],
          origins: [],
          operation: '',
          updatedOn: source.stagedOn,
        }
      : undefined)
  const ctx = review ? await context(r, source.card, review.cycle, source) : undefined,
    report = await projection(r, source, review, ctx)
  const view: ReviewView = {
    revision,
    source,
    review,
    report,
    ...(!saved && review ? { provisionalCycle: true as const } : {}),
    ...(review && ctx ? { billOption: billOption(source, review, report, ctx) } : {}),
  }
  if (review && ctx && validate) {
    const [sources, others, stored] = await Promise.all([
      related<StatementImport>(r, 'statement-import', source.card),
      related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
      r.document<StatementPreferences>('statement-preferences'),
    ])
    const preferences = {
      ...(stored ?? defaultStatementPreferences),
      missingTime: (source.reviewed as { defaultTime?: string }).defaultTime ?? defaultStatementPreferences.missingTime,
    }
    const active = activeStatementReviews(others, sources),
      entries = await movementGuard(r, ctx, source.data.rows, false),
      ownersMap = await owners(r, active, ctx)
    const linked = new Map<Id, Entry>()
    for (const item of report.rows)
      if (item.movement) {
        const e = ctx.entryMap.get(item.movement.entry) ?? (await r.entry(item.movement.entry))
        if (e) linked.set(item.row, e)
      }
    const visiblePeriod = new Set(report.ledger?.unmatched.map((e) => e.entry) ?? []),
      opening = await laterOpening(
        r,
        source.card,
        source.data.rows.map((r) => r.day).toSorted()[0] ?? review.cycle.start,
      )
    const blocked = new Map<Id, string>(),
      originRows = new Set<Id>()
    // Load once. Any single-card nonzero historical posting changes a saved
    // absolute checkpoint, even when the original check had zero adjustment.
    const checks = await activeAbsoluteCheckpoints(r, source.card)
    const latestCheck = checks.toSorted((a, b) => compare(b.day, a.day))[0]
    for (const o of [...review.origins, ...(review.provenLinks ?? []).filter((p) => ctx.bills.has(p.bill))])
      if ((await reviewLineage(r, o.entry, ctx.entryMap.get(o.entry))).current)
        for (const id of o.rows) if (!linked.has(id)) originRows.add(id)
    const emiCandidates = await Promise.all(
      entries
        .filter((e) => e.kind === 'emi-bill' || e.kind === 'emi-close')
        .map(async (e) => ({ e, actual: await reviewEmiActual(r, e, source.card) })),
    )
    for (const row of source.data.rows) {
      if (originRows.has(row.id) || report.rows.find((x) => x.row === row.id)?.changed === 'replaced')
        blocked.set(
          row.id,
          'A previously verified movement is still reserved for this source row. Re-link it or check its successor.',
        )
      if (
        possibleEmiRow(row) &&
        sourceReviewKinds(row, source).includes('fees') &&
        emiCandidates.some(
          ({ e, actual }) =>
            actual && compatibleDays([row], e.day) && emiParts.some((k) => actual[k] > 0 && row.amount === actual[k]),
        )
      )
        blocked.set(row.id, 'An existing EMI may already include this fee or tax. Confirm the actual component.')
      const opened = opening.days.find((x) => x.day >= row.day)
      if (opened)
        blocked.set(row.id, 'Opening balance dated ' + dateName(opened.day, true) + ' may already include this row.')
      const later = opening.corrections.filter((e) => e.day >= row.day),
        delta = sum(later.map((e) => cardDelta(e, source.card)))
      if (Math.sign(delta) === Math.sign(signedRow(row)) && Math.abs(delta) >= row.amount)
        blocked.set(row.id, 'A later balance correction may already include this row.')
      if (latestCheck && row.day <= latestCheck.day && !blocked.has(row.id))
        blocked.set(
          row.id,
          ctx.account.name +
            ' has a later balance checkpoint on ' +
            dateName(latestCheck.day, true) +
            '. Review the checked balance before posting this row.',
        )
    }
    const history = await r.movements(source.card, addDays(review.cycle.start, -366), review.cycle.close),
      merchantHistory = new Map<string, Entry>()
    const shops = new Set(source.data.rows.map((x) => normalizeMerchant(x.description))),
      importsById = new Map(sources.map((s) => [s.id, s]))
    for (const prev of active
      .filter((x) => x.source !== source.id && x.cycle.close <= review.cycle.close)
      .sort((a, b) => compare(b.cycle.close, a.cycle.close))) {
      const old = importsById.get(prev.source)
      if (!old) continue
      for (const d of prev.decisions.filter(isReviewLink)) {
        if (d.as !== 'purchase') continue
        const n = normalizeMerchant(sourceRow(old, d.rows[0].row).description)
        if (!shops.has(n) || merchantHistory.has(n)) continue
        const e = ctx.entryMap.get(d.movement.entry) ?? (await r.entry(d.movement.entry))
        if (e && !e.voided && !e.hidden && cardDelta(e, source.card) === d.movement.delta) merchantHistory.set(n, e)
      }
    }
    const proof = await recordedSourceProof(r, ctx, active, sources),
      historical = await historicalRows(r, ctx, source, active, sources, preferences.tolerance, proof)
    const otherOwned = new Set([...ownersMap].filter(([, o]) => o.source !== source.id).map(([id]) => id))
    view.validation = compareStatement({
      source,
      cycle: review.cycle,
      entries,
      period: ctx.period.filter((e) => visiblePeriod.has(e.id)),
      linked,
      reserved: new Set(ownersMap.keys()),
      conflict: historicConflicts(ctx, source, entries, ownersMap, proof),
      otherOwned,
      deferred: new Set(report.rows.filter((x) => x.status === 'skipped' || x.status === 'deferred').map((x) => x.row)),
      preferences,
      categoryHistory: history,
      merchantHistory,
      blocked,
      historicalRows: historical,
      guard: ctx.overlap ? 'The confirmed dates overlap a recorded bill.' : undefined,
    })
    // Validate's bulk planner commits these matches in the same order. Each
    // payment can reserve only the capacity not already proposed in this batch.
    const reservedSettlement = new Map<Id, Paise>(),
      bulkSettlements: SettlementChoice[] = []
    for (const item of view.validation.items)
      if (item.status === 'matched' && !item.committed && item.row && item.entry) {
        const target = await statementPaymentTarget(r, source, review.cycle, item.entry, [sourceRow(source, item.row)])
        if (!target) continue
        item.settlement = target
        const reserved = reservedSettlement.get(target.bill) ?? 0
        const bill = ctx.bills.get(target.bill)!
        const amount = Math.min(target.amount, Math.max(0, remainingBill(bill) - reserved))
        if (amount) {
          bulkSettlements.push({ ...target, amount })
          reservedSettlement.set(target.bill, sum([reserved, amount]))
        }
      }
    if (bulkSettlements.length) view.validation.bulkSettlements = bulkSettlements
  }
  if (view.provisionalCycle) report.status = 'staged'
  return view
}
export async function readReviewCandidates(
  r: Reader,
  view: ReviewView,
  refs: ReviewRowRef[],
  groupAs?: ReviewKind,
): Promise<ReviewCandidates> {
  must(view.review, 'Confirm the billing cycle first.')
  if (groupAs) rowBindings(view.source, refs, groupAs)
  else must(refs.length === 1, 'Choose the components of one actual EMI posting.')
  const [cycle, others, sources] = await Promise.all([
    context(r, view.source.card, view.review.cycle, view.source),
    related<StatementReconciliation>(r, 'statement-reconciliation', view.source.card),
    related<StatementImport>(r, 'statement-import', view.source.card),
  ])
  const active = activeStatementReviews(others, sources),
    reservation = await owners(r, active, cycle)
  const ownOrigins = new Set<Id>()
  for (const [id, owner] of reservation)
    if (!ownsOtherRow(owner, view.source.id, refs)) {
      ownOrigins.add(id)
      reservation.delete(id)
    }
  const result = await ranked(r, cycle, view.source, refs, reservation, groupAs),
    proof = await recordedSourceProof(r, cycle, active, sources)
  const history = await historicalRows(
    r,
    cycle,
    view.source,
    active,
    sources,
    view.validation?.preferences.tolerance ?? 5,
    proof,
  )
  for (const item of result.items)
    if (
      (refs.some((x) => history.has(x.row)) && !ownOrigins.has(item.entry.id)) ||
      protectedRecordedEntry(cycle, item.entry, proof)
    )
      item.unavailable = 'outside-cycle'
  if (result.items.some((x) => x.unavailable) && result.status === 'candidate') result.status = 'uncertain'
  return result
}
/** Check both sides of the cutoff, plus distant printed transaction dates.
 * An amount already on the previous or next bill is not permission to post a
 * duplicate. Disagreements in attribution must be fixed deliberately in V1. */
async function movementGuard(r: Reader, c: Context, rows: readonly StatementImportRow[], narrow = true) {
  const seen = new Map(c.entryMap)
  const more = new Set<string>()
  for (const row of rows)
    for (const day of new Set([row.day, row.postedDay ?? row.day])) {
      const from = addDays(day, -matchDays),
        through = addDays(day, matchDays)
      if (from < c.guardStart || through > c.guardEnd) more.add(from + '|' + through)
    }
  for (const span of more) {
    const [from, through] = span.split('|')
    for (const e of await r.movements(c.card, from, through)) seen.set(e.id, e)
  }
  const cancelled = new Set([...seen.values()].flatMap((e) => (e.kind === 'reversal' && e.linked ? [e.linked] : [])))
  return [...seen.values()].filter(
    (e) =>
      e.kind !== 'reversal' &&
      !e.hidden &&
      !e.voided &&
      !cancelled.has(e.id) &&
      (!narrow || compatibleDays(rows, e.issuerDay ?? e.day)),
  )
}
async function noCycleDuplicate(
  r: Reader,
  source: StatementImport,
  cycle: ReviewCycle,
  others: StatementReconciliation[],
  sources: StatementImport[],
) {
  must(
    dayDistance(cycle.start, cycle.close) <= 93,
    'Cycles longer than 94 days must use the manual statement workflow.',
  )
  must(
    !others.some((x) => x.source !== source.id && overlaps(x.cycle, cycle)),
    'Another import already has a confirmed overlapping cycle on this card.',
  )
  must(
    !sources.some((x) => x.id !== source.id && !x.discarded && sameImportPeriod(x.data.period, cycle)),
    'Another staged PDF overlaps this card cycle. Discard the incorrect unposted import before confirming dates.',
  )
  const bills = (await related<Statement>(r, 'statement', source.card)).filter(live)
  must(
    !bills.some((b) => overlaps(b, cycle) && !boundsEqual(b, cycle)),
    'The chosen cycle overlaps an existing bill on this card. Check the original dates.',
  )
}
export async function reviewInputs(r: Reader, cmd: StatementReviewCommand) {
  const source = await r.document<StatementImport>(cmd.importId)
  must(
    source?.type === 'statement-import' && !source.discarded,
    'Open an active staged source before confirming its review.',
  )
  const previous = await r.document<StatementReconciliation>(reviewId(source.id))
  validateReviewCommand(cmd, source, previous)
  if (cmd.action.type === 'link' || cmd.action.type === 'post')
    requireSupportedRows(source, cmd.action.rows, cmd.action.type === 'link' ? cmd.action.as : cmd.action.posting.kind)
  must(cmd.day <= today(), 'Actual review confirmations cannot be future dated.')
  return { source, previous }
}
/** Read-time checks happen again inside the same CAS as the child posting. */
export async function verifyReviewBefore(
  r: Reader,
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  cmd: StatementReviewCommand,
) {
  const a = cmd.action,
    card = await r.document<Account>(source.card)
  must(
    card?.type === 'account' && card.kind === 'card' && !card.archived,
    'Choose an active card for the statement review.',
  )
  if (
    a.type === 'detach-bill' ||
    a.type === 'clear' ||
    a.type === 'reset' ||
    a.type === 'track' ||
    a.type === 'track-move' ||
    a.type === 'track-payment' ||
    a.type === 'track-conversion'
  )
    return
  const [all, sources] = await Promise.all([
    related<StatementReconciliation>(r, 'statement-reconciliation', source.card),
    related<StatementImport>(r, 'statement-import', source.card),
  ])
  const reviews = activeStatementReviews(all, sources)
  if (a.type === 'cycle') {
    if (previous && !sameCycle(previous.cycle, a.cycle))
      for (const origin of previous.origins)
        must(
          !(await reviewLineage(r, origin.entry)).current,
          'Take back any active postings made from this source before changing its previously confirmed cycle.',
        )
    await noCycleDuplicate(r, source, a.cycle, reviews, sources)
    return
  }
  const cycle = previous!.cycle
  if (a.type === 'dismiss') {
    must(
      !previous!.decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => ref.row === a.row)),
      'Clear the movement link before setting this row aside.',
    )
    return
  }
  await noCycleDuplicate(r, source, cycle, reviews, sources)
  const ctx = await context(r, source.card, cycle, source)
  if (a.type === 'attach-bill' || a.type === 'record-bill') {
    must(!previous!.bill, 'Remove the old association before attaching or recording a bill.')
    const report = await projection(r, source, previous, ctx),
      option = billOption(source, previous!, report, ctx)
    const attaching = a.type === 'attach-bill'
    if (!attaching)
      must(
        (a.closingDayNextBill ?? sourceDefaultClosingRule(source, cycle.close)) === ctx.nextAtClose,
        'Confirm the current issuer closing date rule before recording this bill.',
      )
    if (attaching)
      must(
        !reviews.some((x) => x.source !== source.id && x.bill?.id === a.bill),
        'Another source review is already attached to this bill. Detach it there first.',
      )
    must(
      attaching ? option.state === 'attach' && option.id === a.bill : option.state === 'record',
      'This bill cannot be recorded or attached yet. Check the existing cycle, source figures and unresolved ledger rows.',
    )
    if (attaching && a.rounding !== undefined)
      must(supportsRounding(source, a.rounding), 'The existing adjustment does not match the printed rounding.')
    must(
      attaching ? a.rounding === undefined || a.rounding === option.rounding : a.rounding === option.rounding,
      'Recheck the exact issuer rounding; it must be explicitly confirmed and match this ledger.',
    )
    return
  }
  const as = a.type === 'link' ? a.as : a.posting.kind
  const info = rowBindings(source, a.rows, as),
    rows = new Set(a.rows.map((ref) => ref.row))
  must(
    !previous!.decisions.some((d) => isReviewLink(d) && d.rows.some((ref) => rows.has(ref.row))),
    'Clear the existing row or component-group link before changing the decision.',
  )
  const owned = await owners(r, reviews, ctx),
    prefs = await r.document<StatementPreferences>('statement-preferences')
  const proof = await recordedSourceProof(r, ctx, reviews, sources),
    historical = await historicalRows(r, ctx, source, reviews, sources, prefs?.tolerance ?? 5, proof)
  // Reconfirming this source's own exact previously-created movement cannot
  // borrow another statement's posting; immutable origin proof survives Clear.
  const existingOwner = a.type === 'link' ? owned.get(a.entry) : undefined
  const restoringOwn = Boolean(existingOwner?.originRows && !ownsOtherRow(existingOwner, source.id, a.rows))
  for (const row of info.rows) must(restoringOwn || !historical.has(row.id), historical.get(row.id) ?? historyReason)
  if (a.type === 'link') {
    const e = (await movementGuard(r, ctx, info.rows)).find((x) => x.id === a.entry)
    must(
      e && cardDelta(e, source.card) === info.delta && !(await r.document<Reversed>('reversed:' + e.id)),
      'Choose an active movement that belongs to this card and has its exact signed amount.',
    )
    must(
      !ownsOtherRow(owned.get(e.id), source.id, a.rows),
      'This card movement is already used by a different source row. Inspect the existing link instead.',
    )
    const protectedReason = protectedRecordedEntry(ctx, e, proof)
    must(!protectedReason, protectedReason ?? historyReason)
    must(
      !afterClosing(e, ctx.existing),
      'An existing after-close allocation cannot also be inside that bill. Review the payment or credit link first.',
    )
    if (as === 'emi') {
      const p = await r.document<Plan>(e.linked!)
      must(p && e.installment, 'Choose an existing billed issuer installment.')
      await assertStatementInstallment(r, source, a.rows, p, e.installment, await reviewEmiActual(r, e, source.card))
    }
    validateMovement(source, a.rows, as, e, await reviewEmiActual(r, e, source.card))
    return
  }
  if (a.posting.kind === 'emi') {
    const p = await r.document<Plan>(a.posting.plan)
    must(p, 'Choose the identified issuer plan.')
    await assertStatementInstallment(
      r,
      source,
      a.rows,
      p,
      a.posting.installment,
      info.components ?? a.posting.components,
    )
  } else if (a.posting.kind === 'emi-tax') {
    const checked = await readStatementTaxChoices(r, source, info.rows[0]),
      p = a.posting
    must(
      !checked.duplicate,
      'This issuer tax may already be included in a verified installment. Check its existing components.',
    )
    if (p.plan)
      must(
        checked.choices.some((x) => x.plan.id === p.plan && x.installment.id === p.installment),
        'The issuer GST does not prove this earlier interest charge.',
      )
    else
      must(
        !checked.choices.length,
        'An earlier interest charge is identifiable; review that installment before recording separate issuer tax.',
      )
  }

  const opening = await laterOpening(r, source.card, a.posting.day),
    balance = opening.days[0]
  if (balance)
    must(
      false,
      'This card’s opening balance of ' +
        fmt(balance.amount) +
        ' is dated ' +
        dateName(balance.day, true) +
        ' and may already include this row. Move the opening balance before this cycle first.',
    )
  // Corrections that cancel each other out hold nothing. What is left of them may be this row.
  const corrected = sum(opening.corrections.map((e) => cardDelta(e, source.card))),
    last = opening.corrections.at(-1)
  if (last && Math.sign(corrected) === Math.sign(info.delta) && Math.abs(corrected) >= Math.abs(info.delta))
    must(
      false,
      (opening.corrections.length > 1
        ? 'Later balance corrections, ' + fmt(corrected) + ' in all up to '
        : 'A balance correction of ' + fmt(corrected) + ' on ') +
        dateName(last.day, true) +
        ' may already include this row. If so, delete the correction in Activity and record the row here. If not, add the entry in Activity and link it here.',
    )
  // Include wrong-type matches too: a pending typo is not grounds for another
  // debit or credit. Offset posting, legacy, and other uncertain cases stay manual.
  if (a.distinct) {
    const v = await readStatementReview(r, source.id, cmd.expectedRevision)
    must(
      a.rows.length === 1 && v.validation?.items.some((x) => x.row === a.rows[0].row && x.status === 'possible'),
      'Only a separately confirmed possible match can bypass the duplicate check.',
    )
  }
  const candidates = await movementGuard(r, ctx, info.rows)
  const possible = candidates.filter(
    (e) =>
      cardDelta(e, source.card) === info.delta &&
      info.rows.some(
        (row) =>
          sourceReviewKinds(row, source).includes(movementKind(e, source.card) ?? as) ||
          ((row.day === e.day || row.day === e.issuerDay) &&
            [e.label, e.merchant].some(
              (name) => name && normalizeMerchant(name) === normalizeMerchant(row.description),
            )),
      ),
  )
  for (const e of possible)
    if (!a.distinct && !owned.has(e.id) && !(await r.document<Reversed>('reversed:' + e.id)))
      must(false, 'An existing card movement could be this row. Link or check it before creating another posting.')
  if (as === 'payment' && info.rows.length === 1)
    for (const e of candidates) {
      const row = info.rows[0],
        delta = cardDelta(e, source.card)
      if (
        e.kind === 'emi-payment' &&
        paidCard(e) === source.card &&
        e.amount === info.delta &&
        delta !== info.delta &&
        (row.day === e.day || row.postedDay === e.day) &&
        !(await r.document<Reversed>('reversed:' + e.id))
      )
        must(
          false,
          'This amount matches a same-day EMI repayment including finance costs. Only the exact card credit can be matched; check the statement before posting.',
        )
    }
  // A different source may not borrow a confirmed row and counter it with a
  // duplicate. A movement that another statement already accounts for is a
  // separate one, unless this row is dated on that very day.

  if (info.rows.some(possibleEmiRow))
    for (const e of candidates) {
      if (owned.get(e.id)?.source === source.id) continue
      const actual = await reviewEmiActual(r, e, source.card)
      if (!actual) continue
      const parts = info.components
      const overlapsActual = parts
        ? emiParts.some((k) => parts[k] !== 0) && emiParts.every((k) => parts[k] === 0 || parts[k] === actual[k])
        : info.rows.length === 1 && emiParts.some((k) => actual[k] > 0 && actual[k] === info.rows[0].amount)
      must(
        !overlapsActual,
        'An actual EMI may already include this component. Compare the full installment and link its component lines; do not post a standalone duplicate.',
      )
    }
  for (const origin of [...previous!.origins, ...(previous!.provenLinks ?? []).filter((p) => ctx.bills.has(p.bill))])
    if (origin.rows.some((row) => rows.has(row)))
      must(
        !(await reviewLineage(r, origin.entry)).current,
        'A posting created from or previously verified for this row is still active or has a replacement. Re-link it or correct it in Activity; do not post it again.',
      )
  if (a.posting.kind === 'refund') {
    const q = await r.document<import('../core/model').Claim>(a.posting.purchase)
    must(
      q?.type === 'claim' && (!q.shares.length || a.posting.allocation),
      'Choose the original purchase and explicitly allocate any shared refund.',
    )
  }
}
// Persist a non-default confirmation-time policy as audit evidence. Replaying
// a link derives this from the same historical book revision, never today's UI.
export async function reviewLinkTolerance(r: Reader, cmd: StatementReviewCommand) {
  return cmd.action.type === 'link'
    ? (await r.document<StatementPreferences>('statement-preferences'))?.tolerance
    : undefined
}
export async function verifyReviewResult(
  r: Reader,
  source: StatementImport,
  previous: StatementReconciliation | undefined,
  cmd: StatementReviewCommand,
) {
  const a = cmd.action
  if (a.type === 'record-bill') {
    const s = await r.document<Statement>(targetBill(cmd)!)
    must(
      s?.type === 'statement' &&
        live(s) &&
        billAgrees(s, source, previous!.cycle) &&
        (a.rounding === undefined ? !s.roundingEntry : billRounding(s) === a.rounding),
      'The new bill no longer matches the reviewed statement and rounding. Nothing was saved.',
    )
  }
  const id = targetEntry(cmd)
  if (!id) return
  const e = await r.entry(id)
  must(e, 'The statement row has no saved movement.')
  const decision = a as Extract<StatementReviewCommand['action'], { type: 'link' | 'post' }>
  validateMovement(
    source,
    decision.rows,
    decision.type === 'link' ? decision.as : decision.posting.kind,
    e,
    await reviewEmiActual(r, e, source.card),
  )

  return movementEvidence(e, source.card)
}
