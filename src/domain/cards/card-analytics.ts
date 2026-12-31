import type { ActualBill, Day, Entry, Id, Paise, Plan, Statement } from '../core/model'
import type { ReviewCycle } from '../statements/statement-reconciliation'
import { addMonths, allocate, integer, monthEnd, sum, validDay, validMonth } from '../core/math'
import { billTotal } from './card-emi'
import { baseKind, cardDelta, direction, isPayment, paidCard } from '../statements/statements'

export type CardPeriodMode = 'calendar' | 'billing'
export interface CardAnalyticsRequest {
  card?: Id
  month: string
  today: Day
  mode: CardPeriodMode
  bill?: Id
}
export type Evidence = 'reconciled' | 'matched' | 'ledger'
export type SliceKey = 'category' | 'merchant' | 'person' | 'project' | 'tag'
export interface CardFilters {
  category?: string
  merchant?: string
  person?: string
  project?: string
  tag?: string
  reconciledOnly?: boolean
}
export interface Labels {
  category?: Id
  merchant?: string
  people: Id[]
  project?: Id
  tags: string[]
}
export interface DateWindow {
  start: Day
  end: Day
  through?: Day
}
export interface CycleChoice extends ReviewCycle {
  id: Id
  card: Id
  bill?: Statement
  importId?: Id
}
export interface ActivityWindow extends DateWindow {
  card?: Id
  cycle?: CycleChoice
  preceding?: CycleChoice
}
export interface CyclePair {
  card: Id
  current?: ActivityWindow
  previous?: ActivityWindow
}
export interface ScopedWindows {
  current: ActivityWindow[]
  previous: ActivityWindow[]
  choices: CycleChoice[]
  pairs: CyclePair[]
}

const dayMS = 86_400_000
export const offsetDay = (day: Day, offset: number): Day =>
  new Date(Date.parse(day) + offset * dayMS).toISOString().slice(0, 10)
export const dayOffset = (first: Day, day: Day) => (Date.parse(day) - Date.parse(first)) / dayMS
const lastAt = (a: Day, b: Day) => (a < b ? a : b)
const localCutoff = (start: Day, end: Day, cutoff: Day): DateWindow => ({
  start,
  end,
  through: cutoff >= start ? lastAt(end, cutoff) : undefined,
})
export const daysIntersect = (a: Pick<DateWindow, 'start' | 'end'>, b: Pick<DateWindow, 'start' | 'end'>) =>
  a.start <= b.end && b.start <= a.end
export const normalizeLabel = (s: string) => s.trim().normalize('NFKC').toLocaleLowerCase('en-IN')

/** Month to date compares equal elapsed days. Completed months compare the whole
 * prior month, including its extra/shorter days. Neither ever includes the future. */
export function calendarWindows(month: string, cutoff: Day) {
  validMonth(month)
  validDay(cutoff)
  const start = month + '-01',
    end = monthEnd(month),
    current = localCutoff(start, end, cutoff)
  if (!current.through || month === '1900-01') return { current, previous: undefined }
  const previousStart = addMonths(start, -1),
    previousEnd = monthEnd(previousStart.slice(0, 7))
  const previous = localCutoff(
    previousStart,
    previousEnd,
    cutoff >= end ? previousEnd : offsetDay(previousStart, dayOffset(start, current.through)),
  )
  return { current, previous }
}

/** Use only issuer dates already recorded or explicitly confirmed. One intended
 * close per card, not an arbitrary date range union or a cycle-day prediction. */
export function selectAnalyticsWindows(
  request: CardAnalyticsRequest,
  cards: readonly Id[],
  cycles: readonly CycleChoice[],
): ScopedWindows {
  validMonth(request.month)
  validDay(request.today)
  if (request.mode === 'calendar') {
    const { current, previous } = calendarWindows(request.month, request.today)
    return { current: [current], previous: previous ? [previous] : [], choices: [], pairs: [] }
  }
  const eligible = cycles.filter((c) => c.close <= request.today)
  const choices = eligible
    .filter((c) => cards.includes(c.card) && c.close.slice(0, 7) === request.month)
    .toSorted((a, b) => b.close.localeCompare(a.close) || a.id.localeCompare(b.id))
  const preceding = (cycle: CycleChoice) =>
    eligible.find((c) => c.card === cycle.card && c.close === offsetDay(cycle.start, -1))
  const window = (cycle: CycleChoice): ActivityWindow => ({
    cycle,
    card: cycle.card,
    start: cycle.start,
    end: cycle.close,
    through: cycle.close,
    preceding: preceding(cycle),
  })
  const pairs = cards.map((card) => {
    const selected = request.card ? choices.find((c) => c.card === card && c.id === request.bill) : undefined
    const current = selected ?? choices.find((c) => c.card === card)
    const before = current && preceding(current)
    return { card, current: current && window(current), previous: before && window(before) }
  })
  return {
    choices,
    pairs,
    current: pairs.flatMap((p) => (p.current ? [p.current] : [])),
    previous: pairs.flatMap((p) => (p.previous ? [p.previous] : [])),
  }
}

/** V1 legacy payments can reference a statement directly rather than have an
 * allocation array. A same-date credit or payment explicitly after close
 * moves to the adjacent cycle only; a gap doesn't invent a cycle date. */
export function explicitAfterClose(e: Entry, bill: Pick<Statement, 'id' | 'close'> | undefined) {
  return Boolean(
    bill &&
    e.day === bill.close &&
    (e.statementCredit?.id === bill.id ||
      (isPayment(e) &&
        (e.statementAllocations?.some((a) => a.id === bill.id) ||
          (!e.statementAllocations && e.statement === bill.id)))),
  )
}
export function windowIncludes(w: ActivityWindow, card: Id, e: Entry) {
  if (!w.through || (w.card && w.card !== card) || e.day > w.through) return false
  if (!w.cycle) return e.day >= w.start
  if (explicitAfterClose(e, w.cycle.bill)) return false
  const deferred = Boolean(e.nextCycle?.includes(card))
  if (e.day >= w.start) return !deferred
  return Boolean(
    w.preceding?.bill && e.day >= w.preceding.start && (deferred || explicitAfterClose(e, w.preceding.bill)),
  )
}
/** V3 ownership uses the adjacent recorded bill, not a printed generation date
 * or a source-only close. This guard also defines the indexed read range. */
export const earliestMovement = (w: ActivityWindow) => w.preceding?.bill?.start ?? w.start
export const dayInWindow = (w: DateWindow, day: Day) => Boolean(w.through && day >= w.start && day <= w.through)

export const cardMeasures = [
  'ownSpend',
  'ownPurchases',
  'ownRefunds',
  'financeSpend',
  'purchases',
  'purchaseReversals',
  'refunds',
  'payments',
  'friendShares',
  'friendRefunds',
  'friendPayments',
  'friendPaymentsUnallocated',
  'reimbursements',
  'mixedReimbursements',
  'cashback',
  'checkoutValue',
  'checkoutPoints',
  'statementReward',
  'statementPoints',
  'emiOffset',
  'bankEmiOffset',
  'standaloneFees',
  'emiActual',
  'emiPrincipal',
  'emiInterest',
  'emiInterestGst',
  'emiFee',
  'emiFeeGst',
  'emiAdjustment',
  'emiUnitemised',
  'legacyFinance',
  'conversion',
  'rounding',
  'otherDebits',
  'otherCredits',
  'debits',
  'credits',
] as const
export type CardMeasure = (typeof cardMeasures)[number]
export type CardTotals = Record<CardMeasure, Paise>
export const emptyCardTotals = () => Object.fromEntries(cardMeasures.map((k) => [k, 0])) as CardTotals
export interface CardFact {
  id: Id
  card: Id
  day: Day
  kind: Entry['kind'] | 'checkout-redemption' | 'reimbursement'
  labels: Labels
  evidence: Evidence
  impact: Partial<CardTotals>
  /** Only account postings count as card movements. A benefits or reimbursement
   * record does not acquire a card leg because it appears in analytics. */
  posting?: true
}
export interface ScheduleFact {
  id: Id
  card: Id
  due: Day
  labels: Labels
  principal: Paise
  interest: Paise
  interestGst: Paise
  fee: Paise
  feeGst: Paise
  total: Paise
  pendingConversion: boolean
  estimated: boolean
}
export interface PeriodCardFact extends CardFact {
  elapsed: number
}
export interface ActivityFacts {
  movement: PeriodCardFact[]
  scheduled: ScheduleFact[]
}

export function analyticsLabels(
  item: Pick<Entry, 'category' | 'merchant' | 'person' | 'project' | 'tags' | 'shares'>,
  origin?: Entry,
  plan?: Plan,
): Labels {
  return {
    category: item.category ?? origin?.category,
    merchant: item.merchant ?? origin?.merchant,
    people: [
      ...new Set([
        ...(item.person ? [item.person] : []),
        ...(item.shares?.map((r) => r.person) ?? []),
        ...(plan?.person ? [plan.person] : []),
        ...(plan?.purchase ? (origin?.shares?.map((s) => s.person) ?? []) : []),
      ]),
    ],
    project: item.project ?? plan?.project ?? origin?.project,
    tags: [...new Set([...(item.tags ?? []), ...(origin?.tags ?? [])].map((t) => t.trim()).filter(Boolean))],
  }
}

/** Exact V1 personal attribution: split the signed personal measure across
 * all real funding legs before restricting to the selected card(s). */
function ownOnCard(e: Entry, card: Id) {
  if (!e.spend) return 0
  const sign = direction(e),
    funding = e.legs.filter((l) => !l.account.startsWith('@') && l.delta * sign < 0)
  return (
    Math.sign(e.spend) *
    (allocate(
      Math.abs(e.spend),
      funding.map((l) => ({ id: l.account, weight: Math.abs(l.delta) })),
    ).get(card) ?? 0)
  )
}

export function projectCardLeg(
  e: Entry,
  card: Id,
  evidence: Evidence,
  origin?: Entry,
  plan?: Plan,
  actual?: ActualBill,
): CardFact | undefined {
  const delta = cardDelta(e, card)
  if (!delta) return
  const kind = baseKind(e),
    sign = direction(e),
    debt = -delta
  const impact: Partial<CardTotals> = { debits: Math.max(0, debt), credits: Math.max(0, delta) }
  switch (kind) {
    case 'purchase': {
      const own = ownOnCard(e, card)
      impact.ownSpend = own
      if (e.category === 'fees') {
        impact.standaloneFees = debt
        impact.financeSpend = own
      } else {
        impact.ownPurchases = own
        if (sign === 1) impact.purchases = debt
        else impact.purchaseReversals = delta
      }
      // The cash part of the checkout (already after any points redemption).
      // Keeping the other owners separate avoids treating settlements as savings.
      impact.friendShares = sum([debt, -own])
      break
    }
    case 'refund':
      impact.refunds = delta
      impact.ownSpend = e.spend
      impact.ownRefunds = -e.spend
      impact.friendRefunds = sum([delta, e.spend])
      break
    case 'card-payment':
    case 'emi-payment':
      if (paidCard(e) === card) {
        impact.payments = delta
        if (e.shares?.length) {
          // A direct EMI payment can cover principal and separately booked
          // finance costs. The friend-funded portion of the gross debit is not
          // necessarily all principal. Attribute only what its actual funding
          // legs guarantee, and expose the remaining possible principal separately.
          const principal = Math.abs(delta)
          const friend = Math.min(
            e.amount,
            sum([...new Set(e.shares.map((s) => s.person))].map((person) => Math.max(0, -sign * cardDelta(e, person)))),
          )
          const costs = Math.max(0, e.amount - principal)
          const confirmed = Math.min(principal, Math.max(0, friend - costs))
          impact.friendPayments = sign * confirmed
          impact.friendPaymentsUnallocated = sign * (Math.min(friend, principal) - confirmed)
        }
      } else if (delta < 0) impact.otherDebits = debt
      else impact.otherCredits = delta
      break
    case 'cashback':
      impact.cashback = delta
      break
    case 'reward-credit':
      impact.statementReward = delta
      if (e.rewardUse) impact.statementPoints = sign * e.rewardUse.points
      break
    case 'emi-offset':
      impact.emiOffset = delta
      break
    case 'emi-convert':
      impact.conversion = delta
      break
    case 'emi-tax':
      impact.emiActual = debt
      impact.emiInterestGst = debt
      impact.ownSpend = e.spend
      impact.financeSpend = e.spend
      break
    case 'emi-bill':
    case 'emi-close':
      impact.emiActual = debt
      impact.ownSpend = e.spend
      impact.financeSpend = e.spend
      if (actual && actual.day === e.day && billTotal(actual) === debt && debt - actual.principal === e.spend) {
        impact.emiPrincipal = actual.principal
        impact.emiInterest = actual.interest
        impact.emiInterestGst = actual.interestGst
        impact.emiFee = actual.fee
        impact.emiFeeGst = actual.feeGst
        impact.emiAdjustment = actual.adjustment
      } else impact.emiUnitemised = debt
      break
    case 'statement-rounding':
      impact.rounding = debt
      break
    default:
      if (delta < 0) impact.otherDebits = debt
      else impact.otherCredits = delta
  }
  return {
    id: e.id,
    card,
    day: e.day,
    kind: e.kind,
    evidence,
    impact,
    labels: analyticsLabels(e, origin, plan),
    posting: true,
  }
}

/** The internal cost leg of a direct EMI payment is not a posting on this
 * card. A PDF verifying principal never validates these separate costs. */
export function projectLegacyEmiFinance(e: Entry, card: Id, origin?: Entry, plan?: Plan): CardFact | undefined {
  if (baseKind(e) !== 'emi-payment' || paidCard(e) !== card || !e.spend) return
  return {
    id: e.id + ':finance',
    card,
    day: e.day,
    kind: e.kind,
    evidence: 'ledger',
    labels: analyticsLabels(e, origin, plan),
    impact: { ownSpend: e.spend, financeSpend: e.spend, legacyFinance: e.spend },
  }
}

export function labelsMatch(labels: Labels, filters: CardFilters) {
  return (
    (!filters.category || labels.category === filters.category) &&
    (!filters.person || labels.people.includes(filters.person)) &&
    (!filters.project || labels.project === filters.project) &&
    (!filters.merchant || normalizeLabel(labels.merchant ?? '') === normalizeLabel(filters.merchant)) &&
    (!filters.tag || labels.tags.some((t) => normalizeLabel(t) === normalizeLabel(filters.tag!)))
  )
}

function accumulate(target: CardTotals, impact: Partial<CardTotals>) {
  for (const key of cardMeasures) {
    const n = impact[key]
    if (n) target[key] = sum([target[key], n])
  }
}
export interface SpendGroup {
  id: string
  amount: Paise
}
export function summarizeCardActivity(facts: ActivityFacts, filters: CardFilters, weekSize: number) {
  const totals = emptyCardTotals(),
    counts = { postings: 0, reconciled: 0, matched: 0, ledger: 0, records: 0 }
  const groups = {
    category: new Map<string, Paise>(),
    merchant: new Map<string, Paise>(),
    card: new Map<string, Paise>(),
    project: new Map<string, Paise>(),
  }
  const trend = new Map<number, Paise>()
  const add = (group: Map<string, Paise>, key: string, n: Paise) => group.set(key, sum([group.get(key) ?? 0, n]))
  for (const fact of facts.movement) {
    if ((filters.reconciledOnly && fact.evidence !== 'reconciled') || !labelsMatch(fact.labels, filters)) continue
    counts.records++
    if (fact.posting) {
      counts.postings++
      counts[fact.evidence]++
    }
    accumulate(totals, fact.impact)
    const spend = fact.impact.ownSpend
    if (spend) {
      add(groups.category, fact.labels.category ?? '', spend)
      add(groups.merchant, fact.labels.merchant ? normalizeLabel(fact.labels.merchant) : '', spend)
      add(groups.card, fact.card, spend)
      add(groups.project, fact.labels.project ?? '', spend)
      const group = fact.elapsed < 0 ? -1 : Math.floor(fact.elapsed / weekSize)
      trend.set(group, sum([trend.get(group) ?? 0, spend]))
    }
  }
  const sorted = (m: Map<Id, Paise>): SpendGroup[] =>
    Array.from(m, ([id, amount]) => ({ id, amount }))
      .filter((x) => x.amount !== 0)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.id.localeCompare(b.id))
  const planned = {
    total: 0,
    principal: 0,
    interest: 0,
    interestGst: 0,
    fee: 0,
    feeGst: 0,
    count: 0,
    pendingConversion: 0,
    estimated: 0,
    due: undefined as Day | undefined,
  }
  // Schedules do not have source evidence and do not become actual even when
  // they fall in a reconciled report. Their filtering is independent of that switch.
  for (const s of facts.scheduled.filter((s) => labelsMatch(s.labels, filters))) {
    for (const key of ['total', 'principal', 'interest', 'interestGst', 'fee', 'feeGst'] as const)
      planned[key] = sum([planned[key], s[key]])
    planned.count++
    if (s.pendingConversion) planned.pendingConversion++
    if (s.estimated) planned.estimated++
    if (!planned.due || s.due < planned.due) planned.due = s.due
  }
  return {
    totals,
    counts,
    groups: {
      category: sorted(groups.category),
      merchant: sorted(groups.merchant),
      card: sorted(groups.card),
      project: sorted(groups.project),
    },
    trend,
    planned,
  }
}

/** A month needs booked days before it. In billing cycles every card needs its
 * selected cycle and the one before. */
export function periodsComparable(mode: CardPeriodMode, scopes: Pick<ScopedWindows, 'previous' | 'pairs'>) {
  return mode === 'calendar'
    ? Boolean(scopes.previous[0]?.through)
    : scopes.pairs.length > 0 && scopes.pairs.every((r) => Boolean(r.current && r.previous))
}
type ComparedActivity = Pick<ReturnType<typeof summarizeCardActivity>, 'totals' | 'counts'>
/** The earlier figure shows only for comparable periods with something recorded in
 * them, and the change only when the selected period has something too. */
export function compareCardActivity<T extends ComparedActivity>(current: T, previous: T, comparable: boolean) {
  const prior = comparable && previous.counts.records ? previous : undefined
  const difference =
    prior && current.counts.records ? sum([current.totals.ownSpend, -prior.totals.ownSpend]) : undefined
  return { prior, difference }
}

/** Formatting quoted aggregate paise through a floating rupee amount can drop a
 * cent near the safe-integer boundary. Use the whole-rupee bigint for grouping. */
const wholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
export function analyticsMoney(value: Paise) {
  const n = BigInt(integer(value)),
    absolute = n < 0n ? -n : n
  return (
    (n < 0n ? '−' : '') + '₹' + wholeRupees.format(absolute / 100n) + '.' + String(absolute % 100n).padStart(2, '0')
  )
}
