import type {
  Account,
  Correction,
  Day,
  Deletion,
  Document,
  Entry,
  Id,
  Paise,
  Plan,
  Reader,
  Reversed,
  Statement,
} from './model'
import type { StatementReconciliation } from './statement-reconciliation'
import type { StatementImport } from './statement-import'
import { canonical, must, sum, today } from './math'
import { baseKind, canPostNextCycle, cardDelta, closingLedger, isPayment } from './statements'
import type { BillTotals } from './statements'

type IssuerBill = Pick<Statement, 'id' | 'card' | 'start' | 'close' | 'withdrawn'>

/** Explicit ownership beats date inference, including across an unrecorded cycle. */
export const explicitChargeId = (e: Entry) => (canPostNextCycle(baseKind(e)) ? e.statement : undefined)
/** The plan projection identifies precisely which older issuer days have an
 * installment or closure pointing to this bill. Read those postings by scope,
 * not every entry in the gap from the last recorded close. */
export function earlierChargeDates(p: Pick<Plan, 'installments' | 'closeBill'>, bill: Id, before: Day) {
  const days = new Set<Day>()
  for (const i of p.installments) if (i.actual?.statement === bill && i.actual.day < before) days.add(i.actual.day)
  if (p.closeBill?.statement === bill && p.closeBill.day < before) days.add(p.closeBill.day)
  return days
}
export function explicitChargeBill<T extends IssuerBill>(e: Entry, card: Id, bills: ReadonlyMap<Id, T>) {
  const id = explicitChargeId(e),
    bill = id ? bills.get(id) : undefined
  return bill?.card === card && !bill.withdrawn ? bill : undefined
}

/** Find explicit cross-cycle charges even before the usual indexed date range.
 * The plan identifies only the relevant days; the ledger supplies the amount. */
export async function movedIssuerCharges(
  r: Reader,
  card: Id,
  bills: ReadonlyMap<Id, IssuerBill>,
  through: Day,
  minDestination: Day,
) {
  if (![...bills.values()].some((s) => s.card === card && !s.withdrawn && s.close >= minDestination)) return []
  const plans = r.related
    ? await r.related<Plan>('plan', 'debt', card)
    : (await r.list<Plan>('plan')).filter((p) => p.debt === card)
  const months = new Map<string, Set<Day>>()
  for (const p of plans)
    for (const actual of [...p.installments.map((i) => i.actual), p.closeBill]) {
      const bill = actual?.statement ? bills.get(actual.statement) : undefined
      if (
        !actual ||
        !bill ||
        bill.card !== card ||
        bill.withdrawn ||
        bill.close < minDestination ||
        actual.day >= bill.start ||
        actual.day > through
      )
        continue
      const month = actual.day.slice(0, 7),
        days = months.get(month) ?? new Set<Day>()
      days.add(actual.day)
      months.set(month, days)
    }
  const result: Entry[] = []
  for (const days of months.values()) {
    const sorted = [...days].sort()
    for (const e of await r.movements(card, sorted[0], sorted.at(-1)!)) {
      if (!days.has(e.day)) continue
      const bill = explicitChargeBill(e, card, bills)
      if (bill && bill.close >= minDestination && e.day < bill.start) result.push(e)
    }
  }
  return result
}

/** An explicitly moved charge was not yet owed on the issuer side before its
 * destination close. Don't subtract it twice if this cycle already deferred it. */
export function issuerClosingLedger(
  raw: Paise,
  totals: Partial<BillTotals>,
  cycle: { card: Id; close: Day; start?: Day },
  entries: Iterable<Entry>,
  bills: ReadonlyMap<Id, IssuerBill>,
) {
  const { card, close, start } = cycle
  const outside: Paise[] = []
  for (const e of entries) {
    if (e.day > close) continue
    const pinned = explicitChargeBill(e, card, bills)
    if (!pinned) continue
    const deferred = Boolean(start && e.day >= start && e.nextCycle?.includes(card)),
      pending = pinned.close > close
    if (pending !== deferred) outside.push((pending ? -1 : 1) * cardDelta(e, card))
  }
  return sum([closingLedger(raw, totals), ...outside])
}

/** Corrections are permanent audit rows, but only their net counts as issuer
 * activity. Match the bill AND original close so unrelated adjustments never cancel. */
export function netIssuerRounding(entries: Iterable<Entry>, card: Id, bills: ReadonlyMap<Id, Statement>) {
  const groups = new Map<string, { first: Entry; active?: Entry; delta: number }>()
  for (const e of entries) {
    if (e.kind !== 'statement-rounding' || e.hidden) continue
    const key = canonical([e.linked, e.day])
    const g = groups.get(key) ?? { first: e, delta: 0 }
    g.delta = sum([g.delta, cardDelta(e, card)])
    const bill = e.linked ? bills.get(e.linked) : undefined
    if (bill?.roundingEntry === e.id && bill.close === e.day && !e.roundingUndo) g.active = e
    groups.set(key, g)
  }
  return [...groups.values()].flatMap(({ first, active, delta }) =>
    delta ? [{ ...(active ?? first), amount: Math.abs(delta), legs: [{ account: card, delta }] }] : [],
  )
}

/** A confirmed source assigns billing ownership, not a different book date. */
export interface SourcePlacement {
  source: Id
  start: Day
  close: Day
  due: Day
  bill?: Id
  day?: Day
}
export type PlacementIndex = ReadonlyMap<Id, SourcePlacement>
type ClosingCard = Pick<Account, 'closingDayNextBill' | 'institution' | 'cycleDay'> & Partial<Pick<Account, 'name'>>
type ClosingBill = IssuerBill & Pick<Statement, 'closingDayNextBill'>

export const nextBillingDay = (day: Day, days = 1) =>
  new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000 * days).toISOString().slice(0, 10)
/** Only confirmed bills freeze a rule. A staged PDF cannot move old entries. */
export function closingRuleOn(card: ClosingCard, bills: readonly ClosingBill[], day: Day, provisionalIssuer?: string) {
  const confirmed = bills.find((s) => !s.withdrawn && s.close === day)
  if (confirmed) return confirmed.closingDayNextBill ?? false
  return (
    card.closingDayNextBill ??
    (provisionalIssuer !== undefined
      ? provisionalIssuer.toLowerCase() === 'hdfc'
      : /\bhdfc\b/i.test(card.institution ?? card.name ?? ''))
  )
}
export async function sourcePlacements(
  r: Reader,
  card: Id,
): Promise<{ placement: Map<Id, SourcePlacement>; rules: Map<Day, boolean> }> {
  const related = <T extends Document & { card: Id }>(kind: T['type']) =>
    r.related ? r.related<T>(kind, 'card', card) : r.list<T>(kind).then((rows) => rows.filter((d) => d.card === card))
  const [reviews, sources, bills] = await Promise.all([
    related<StatementReconciliation>('statement-reconciliation'),
    related<StatementImport>('statement-import'),
    related<Statement>('statement'),
  ])
  const active = new Map(sources.filter((s) => !s.discarded).map((s) => [s.id, s]))
  const rules = new Map(bills.filter((b) => !b.withdrawn).map((b) => [b.close, b.closingDayNextBill ?? false]))
  const placement = new Map<Id, SourcePlacement>()
  for (const review of reviews) {
    const source = active.get(review.source)
    if (!source || ('undone' in review && review.undone)) continue
    const p = { source: review.source, ...review.cycle, bill: review.bill?.id }
    // Source-created lines retain their printed provenance when their editor link
    // is cleared. The original plus its same-day reversal keep this position.
    for (const origin of review.origins) {
      const id = origin.rows[0],
        n = Number(id?.slice(4)),
        row = source.data.rows[n - 1]
      placement.set(origin.entry, { ...p, day: row?.id === id ? row?.day : undefined })
    }
    for (const d of review.decisions)
      if (d.mode === 'link' || d.mode === 'post') placement.set(d.movement.entry, { ...p, day: d.movement.day })
  }
  return { placement, rules }
}
export async function sourceLineage(r: Pick<Reader, 'document' | 'entry'>, id: Id): Promise<Id | undefined> {
  const seen = new Set<Id>()
  for (let current: Id | undefined = id; current;) {
    must(!seen.has(current) && seen.size < 2048, 'The source posting has an invalid correction chain.')
    seen.add(current)
    const e: Entry | undefined = await r.entry(current)
    if (!e) return
    if (!e.voided) return e.hidden || (await r.document<Reversed>('reversed:' + current)) ? undefined : current
    if (e.voided.how === 'deleted') current = (await r.document<Deletion>('deletion:' + current))?.restored
    else if (e.voided.how === 'corrected')
      current = (await r.document<Correction>(e.voided.by.replace(/:reversal$/, '')))?.replacement
    else return
  }
}
export const placementFor = (e: Entry, placements: PlacementIndex) => {
  const direct = placements.get(e.id)
  if (direct) return direct
  // Same-day cancellation neutralizes exactly the same issuer cycle. A reversal
  // entered on a later day is a fresh movement, not proof of a historic charge.
  const inherited = e.kind === 'reversal' && e.linked ? placements.get(e.linked) : undefined
  return inherited && (!inherited.day || inherited.day === e.day) ? inherited : undefined
}

/** All ordinary entries in range plus source-placed exceptions. Look up the
 * latter by posting ID, not by scanning a multi-year gap between two bills. */
export async function placedMovements(
  r: Reader,
  card: Id,
  placements: PlacementIndex,
  from: Day,
  through: Day = today(),
) {
  const rows = await r.movements(card, from, through)
  const byId = new Map(rows.map((e) => [e.id, e]))
  for (const [id, p] of placements) {
    if ((p.day && p.close < from && p.day < from) || (p.close > through && p.day && p.day > through)) continue
    const e = byId.get(id) ?? (await r.entry(id))
    if (!e || !cardDelta(e, card)) continue
    if (
      (e.day >= from && e.day <= through) ||
      (p.close >= from && p.close <= through) ||
      (e.day <= through && p.close > through)
    ) {
      byId.set(id, e)
      if (e.voided?.by && !byId.has(e.voided.by)) {
        const cancelled = await r.entry(e.voided.by)
        if (cancelled?.day === e.day) byId.set(cancelled.id, cancelled)
      }
    }
  }
  return [...byId.values()]
}

/** The inferred closing-day rule excludes ordinary movements, never statement
 * rounding or actual installment principal/cost. Source evidence takes priority. */
export const inferredAfterClose = (e: Entry) =>
  [
    'purchase',
    'card-payment',
    'emi-payment',
    'refund',
    'cashback',
    'reward-credit',
    'emi-convert',
    'emi-offset',
    'emi-tax',
  ].includes(baseKind(e))

/** One issuer-side closing balance for review, recording, Cards and analytics.
 * Each posting contributes its own signed card movement once. Cash flow and
 * spending continue to use the original journal day. */
export function placedClosingLedger(
  raw: Paise,
  totals: Partial<BillTotals>,
  cycle: { card: Id; close: Day; start?: Day; id?: Id; closingDayNextBill?: boolean },
  entries: Iterable<Entry>,
  bills: ReadonlyMap<Id, IssuerBill>,
  placements: PlacementIndex,
) {
  const { card, close, start } = cycle
  const adjustment: Paise[] = []
  for (const e of entries) {
    const source = placementFor(e, placements)
    const pinned = !source ? explicitChargeBill(e, card, bills) : undefined
    const inRaw = e.day <= close
    const alreadyRemoved =
      Number(
        inRaw && Boolean(totals.deferred !== undefined && start && e.day >= start && e.nextCycle?.includes(card)),
      ) +
      Number(
        Boolean(
          totals.sameDayPayment !== undefined &&
          cycle.id &&
          e.day === close &&
          isPayment(e) &&
          e.statementAllocations?.some((a) => a.id === cycle.id),
        ),
      ) +
      Number(
        Boolean(
          totals.sameDayCredit !== undefined && cycle.id && e.day === close && e.statementCredit?.id === cycle.id,
        ),
      )
    let count = Number(inRaw) - alreadyRemoved
    if (source || pinned) count = Number((source ?? pinned)!.close <= close)
    else if (cycle.closingDayNextBill && e.day === close && inferredAfterClose(e)) count = 0
    const residual = count - (Number(inRaw) - alreadyRemoved)
    if (residual) adjustment.push(residual * cardDelta(e, card))
  }
  return sum([closingLedger(raw, totals), ...adjustment])
}
