import type {
  Account,
  Day,
  Entry,
  Id,
  Obligation,
  Paise,
  Plan,
  Rewards,
  Reversed,
  Statement,
} from '../../domain/core/model'
import type { StatementImport } from '../../domain/statements/statement-import'
import { activeStatementReviews, isReviewLink } from '../../domain/statements/statement-reconciliation'
import type { StatementReconciliation } from '../../domain/statements/statement-reconciliation'
import type { ReviewFlag, ReviewProjection } from '../../domain/statements/statement-reconciliation-work'
import type {
  ActivityFacts,
  ActivityWindow,
  CardAnalyticsRequest,
  CardFact,
  CycleChoice,
  Evidence,
  PeriodCardFact,
  ScheduleFact,
  ScopedWindows,
} from '../../domain/cards/card-analytics'
import {
  analyticsLabels,
  dayInWindow,
  dayOffset,
  daysIntersect,
  earliestMovement,
  explicitAfterClose,
  offsetDay,
  projectCardLeg,
  projectLegacyEmiFinance,
  selectAnalyticsWindows,
  windowIncludes,
} from '../../domain/cards/card-analytics'
import { expectedRow, billTotal } from '../../domain/cards/card-emi'
import { canonical, must, remainingBill, remainingMinimum, sum, today } from '../../domain/core/math'
import { baseKind, cardDelta, direction, isCharge, isPayment, live, paidCard } from '../../domain/statements/statements'
import {
  explicitChargeBill,
  inferredAfterClose,
  movedIssuerCharges,
  netIssuerRounding,
  placedMovements,
  placementFor,
  sourcePlacements,
} from '../../domain/statements/statement-attribution'
import type { PlacementIndex } from '../../domain/statements/statement-attribution'
import type { Ledger } from '../core/repository'
import { term } from '../core/references'

type Span = { start: Day; end: Day }
export type SourceStatus = ReviewProjection['status']
export interface SourceFacts {
  id: Id
  card: Id
  issuer: StatementImport['data']['issuer']
  staged: Day
  period: StatementImport['data']['period']
  cycle?: CycleChoice
  status: SourceStatus
  flags: ReviewFlag[]
  issues: number
  rows: number
  figures: ReviewProjection['source']
  matched: ReviewProjection['matched']
  bill?: ReviewProjection['bill']
  unmatched: number
  unmatchedCharges: Paise
  unmatchedCredits: Paise
  inFocus: boolean
  undated: boolean
}
export interface BillFacts {
  id: Id
  name: string
  start: Day
  close: Day
  due: Day
  total: Paise
  minimum: Paise
  paid: Paise
  credits: Paise
  remaining: Paise
  minimumRemaining: Paise
  rounding?: Paise
  proof: 'reconciled' | 'in-review' | 'ledger'
}
export interface CardPosition {
  card: Id
  latest?: BillFacts
  selected?: BillFacts
  signed: Paise
  unbilled?: { start: Day; charges: Paise; credits: Paise; net: Paise }
  emiPrincipal: Paise
}
export interface CardAnalyticsData {
  revision: number
  request: CardAnalyticsRequest
  scopes: ScopedWindows
  cards: { id: Id; name: string; archived?: boolean; lastFour?: string }[]
  current: ActivityFacts
  previous: ActivityFacts
  sources: SourceFacts[]
  positions: CardPosition[]
  /** Only known ledger activity was analysed; there is no completeness claim. */
  outsideRecordedCycle: { postedDebits: Paise; postedCredits: Paise; movements: number }
}

const windowSpan = (w: ActivityWindow): Span | undefined =>
  w.through ? { start: earliestMovement(w), end: w.through } : undefined
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const knownClose = (s: StatementImport) => {
  const { start, close, due, statementDate } = s.data.period
  return s.data.issues.some((i) => i.code === 'period-conflict') ||
    (close && start && start > close) ||
    (close && due && close > due) ||
    (statementDate && due && statementDate > due)
    ? undefined
    : close
}
const factsEmpty = (): ActivityFacts => ({ movement: [], scheduled: [] })
const exactBill = (s: Pick<Statement, 'card' | 'start' | 'close'>, c: Pick<CycleChoice, 'card' | 'start' | 'close'>) =>
  s.card === c.card && s.start === c.start && s.close === c.close
const sourceBefore = (a: Pick<CycleChoice, 'start' | 'card'>, bills: Statement[]) =>
  bills.find((s) => s.card === a.card && s.close === offsetDay(a.start, -1))

function combinedSpans(spans: readonly Span[]) {
  const merged: Span[] = []
  for (const span of spans.toSorted((a, b) => compare(a.start, b.start))) {
    const prev = merged.at(-1)
    if (prev && span.start <= offsetDay(prev.end, 1)) {
      if (span.end > prev.end) prev.end = span.end
    } else merged.push({ ...span })
  }
  return merged
}

async function* journalKind(book: Ledger, months: readonly string[], bounds: readonly Span[], kind: Entry['kind']) {
  for (const month of months) {
    const range = bounds.filter((w) => month >= w.start.slice(0, 7) && month <= w.end.slice(0, 7))
    if (!range.length) continue
    let after: string | undefined
    do {
      const p = await book.page(month, 96, after, term('kind', kind))
      after = p.next
      for (const e of p.items) if (range.some((w) => e.day >= w.start && e.day <= w.end)) yield e
    } while (after)
  }
}

function bookedCycles(bills: Statement[], reviews: StatementReconciliation[]): CycleChoice[] {
  const result: CycleChoice[] = bills.map((s) => ({
    id: s.id,
    card: s.card,
    start: s.start,
    close: s.close,
    due: s.due,
    bill: s,
  }))
  for (const r of reviews) {
    const { cycle: c } = r
    const exact = result.find((s) => exactBill(s, { card: r.card, ...c }))
    if (exact) {
      exact.importId = r.source
      continue
    }
    // The V3 review might have been started before a bill was recorded with
    // conflicting dates. The review remains evidence, not a second period.
    if (result.some((s) => s.card === r.card && s.start <= c.close && c.start <= s.close)) continue
    result.push({ id: r.id, card: r.card, ...c, importId: r.source })
  }
  return result
}

const onCycle = (w: ActivityWindow, card: Id, e: Entry, bills: Map<Id, Statement>, placements?: PlacementIndex) => {
  if (!w.through || (w.card && w.card !== card)) return false
  const placed = w.cycle && placements && placementFor(e, placements)
  if (placed) return w.cycle!.close === placed.close && w.cycle!.start === placed.start
  if (e.day > w.through) return false
  if (w.cycle?.bill?.closingDayNextBill && e.day === w.cycle.close && inferredAfterClose(e)) return false
  if (w.preceding?.bill?.closingDayNextBill && e.day === w.preceding.close && inferredAfterClose(e)) return true
  // Manual links may explicitly put a deferred charge on the next recorded bill
  // across a missing cycle; never infer the same placement for other charges.
  const pinned = w.cycle && explicitChargeBill(e, card, bills)
  if (pinned) return w.cycle?.bill?.id === pinned.id
  return windowIncludes(w, card, e)
}

async function buildCardAnalytics(
  book: Ledger,
  request: CardAnalyticsRequest,
  revision: number,
): Promise<CardAnalyticsData> {
  const all = await book.accounts()
  const cards = all
    .filter((a) => a.kind === 'card' && (!request.card || request.card === a.id))
    .sort(
      (a, b) =>
        Number(Boolean(a.archived)) - Number(Boolean(b.archived)) ||
        a.name.localeCompare(b.name) ||
        compare(a.id, b.id),
    )
  const cardIds = new Set(cards.map((a) => a.id)),
    knownKinds = new Map(all.map((a) => [a.id, a.kind]))
  const catalog = await book.book()
  const byCard = await Promise.all(
    cards.map(async (a) => {
      const [bills, imports, reviews, plans, rewards] = await Promise.all([
        book.related<Statement>('statement', 'card', a.id),
        book.related<StatementImport>('statement-import', 'card', a.id),
        book.related<StatementReconciliation>('statement-reconciliation', 'card', a.id),
        book.related<Plan>('plan', 'debt', a.id),
        request.mode === 'calendar' ? book.related<Rewards>('reward', 'card', a.id) : Promise.resolve([]),
      ])
      return {
        a,
        bills: bills.filter((s) => live(s) && s.close <= request.today).sort((a, b) => compare(b.close, a.close)),
        imports,
        reviews: activeStatementReviews(reviews, imports),
        plans,
        rewards,
      }
    }),
  )
  const placementByCard = new Map<Id, PlacementIndex>(
    await Promise.all(cards.map(async (a) => [a.id, (await sourcePlacements(book, a.id)).placement] as const)),
  )
  const allBills = byCard.flatMap((x) => x.bills),
    billsById = new Map(allBills.map((s) => [s.id, s]))
  const allCycles = bookedCycles(
    allBills,
    byCard.flatMap((x) => x.reviews),
  )
  const scopes = selectAnalyticsWindows(request, [...cardIds], allCycles)
  const selectedWindows = [...scopes.current, ...scopes.previous]
  const byClosing = new Map(allCycles.map((c) => [c.card + ':' + c.close, c]))
  const issuerWindows = new Map<Id, ActivityWindow[]>()
  for (const c of allCycles) {
    const list = issuerWindows.get(c.card) ?? []
    list.push({
      card: c.card,
      cycle: c,
      start: c.start,
      end: c.close,
      through: c.close,
      preceding: byClosing.get(c.card + ':' + offsetDay(c.start, -1)),
    })
    issuerWindows.set(c.card, list)
  }
  const relevance = new Map<Id, { source: StatementImport; focus: boolean; undated: boolean; cycle?: CycleChoice }>()
  for (const { a, bills, reviews, imports } of byCard) {
    const reviewBySource = new Map(reviews.map((r) => [r.source, r]))
    for (const s of imports) {
      if (s.discarded) continue
      const review = reviewBySource.get(s.id),
        cycle = review?.cycle
      const cycleInfo = cycle && { id: review.id, card: s.card, ...cycle, importId: s.id }
      const close = cycle?.close ?? knownClose(s)
      const dateSpan = close ? { start: cycle?.start ?? s.data.period.start ?? close, end: close } : undefined
      const trueSpan = cycle
        ? { start: sourceBefore({ card: a.id, start: cycle.start }, bills)?.start ?? cycle.start, end: cycle.close }
        : dateSpan
      const undated = !close
      // In calendar scope, issuer evidence is always whole-source context, not
      // clipped or combined with monthly ledger amounts.
      const monthFocus = Boolean(
        close?.slice(0, 7) === request.month ||
        (request.mode === 'calendar' && dateSpan && scopes.current.some((w) => daysIntersect(w, dateSpan))),
      )
      const usedBy = (w: ActivityWindow) =>
        w.cycle?.importId === s.id || Boolean(trueSpan && windowSpan(w) && daysIntersect(trueSpan, windowSpan(w)!))
      // A reconciled installment can retain an older journal date outside its
      // printed billing window. Date decides which reviews to read; only the
      // live V3 projection below decides if the stored link is still proof.
      const effectiveDates =
        request.mode === 'calendar' &&
        review?.decisions.some((d) => isReviewLink(d) && selectedWindows.some((w) => dayInWindow(w, d.movement.day)))
      const pinned = Boolean(cycle && bills[0] && exactBill(bills[0], { card: a.id, ...cycle }))
      if (monthFocus || undated || effectiveDates || pinned || selectedWindows.some(usedBy))
        relevance.set(s.id, { source: s, focus: monthFocus, undated, cycle: cycleInfo })
    }
  }
  const sources: SourceFacts[] = [],
    proof = new Map<Id, Map<Id, Evidence>>(),
    sourceBills = new Map<Id, ReviewProjection['status']>()
  for (const { source, focus, undated, cycle } of relevance.values()) {
    const view = await book.statementReview(source.id),
      r = view.report
    must(view.revision === revision, 'Your ledger changed. Run card analytics again.')
    must(r.version === 1, 'This card statement review needs a newer version of Spendfolio.')
    const linked = new Set(
      r.rows.flatMap((row) =>
        (row.status === 'linked' || row.status === 'posted') && row.movement ? [row.movement.entry] : [],
      ),
    )
    const complete = r.status === 'reconciled' && r.bill?.status === 'attached'
    const selected = proof.get(source.card) ?? new Map<Id, Evidence>()
    for (const entry of linked)
      if (complete || !selected.has(entry)) selected.set(entry, complete ? 'reconciled' : 'matched')
    proof.set(source.card, selected)
    if (r.bill?.status === 'attached') sourceBills.set(r.bill.id, r.status)
    const unmatched = r.ledger?.unmatched ?? []
    sources.push({
      id: source.id,
      card: source.card,
      issuer: source.data.issuer,
      staged: source.stagedOn,
      period: source.data.period,
      cycle,
      status: r.status,
      flags: r.flags,
      issues: source.data.issues.length,
      rows: r.rows.length,
      figures: r.source,
      matched: r.matched,
      bill: r.bill,
      unmatched: unmatched.length,
      unmatchedCharges: sum(unmatched.map((e) => Math.max(0, -e.delta))),
      unmatchedCredits: sum(unmatched.map((e) => Math.max(0, e.delta))),
      inFocus: focus,
      undated,
    })
  }
  sources.sort(
    (a, b) =>
      Number(b.inFocus) - Number(a.inFocus) ||
      Number(a.undated) - Number(b.undated) ||
      compare(b.cycle?.close ?? b.period.close ?? b.staged, a.cycle?.close ?? a.period.close ?? a.staged) ||
      compare(a.id, b.id),
  )

  const plans = new Map(byCard.flatMap((x) => x.plans.map((p) => [p.id, p] as const)))
  const entries = new Map<Id, Promise<Entry | undefined>>()
  const markers = new Map((await book.list<Reversed>('reversed')).map((mark) => [mark.id, mark]))
  function entry(id: Id) {
    const hit = entries.get(id) ?? book.entry(id)
    entries.set(id, hit)
    return hit
  }
  async function included(e: Entry) {
    if (e.hidden) return false
    if (e.kind === 'reversal') return e.linked && (await entry(e.linked))?.day !== e.day
    if (e.voided) return (await entry(e.voided.by))?.day !== e.day
    const old = markers.get('reversed:' + e.id)
    return !old || (old.by !== e.id && !old.by.endsWith(':reversal') && (await entry(old.by))?.day !== e.day)
  }
  const pinnedCharges = new Map<Id, Entry[]>()
  if (request.mode === 'billing')
    for (const { a, bills } of byCard) {
      // The card's plans name the few older days to read, not the whole vault.
      const picked = bills.filter((b) => selectedWindows.some((w) => w.cycle?.bill?.id === b.id)),
        closes = picked.map((b) => b.close).sort()
      if (picked.length)
        pinnedCharges.set(
          a.id,
          (
            await movedIssuerCharges(book, a.id, new Map(picked.map((b) => [b.id, b])), closes.at(-1)!, closes[0])
          ).filter(isCharge),
        )
    }
  const current = factsEmpty(),
    previous = factsEmpty(),
    positions: CardPosition[] = []
  const outsideRecordedCycle = { postedDebits: 0, postedCredits: 0, movements: 0 }
  const monthWindow =
    request.mode === 'billing'
      ? selectAnalyticsWindows({ ...request, mode: 'calendar' }, [...cardIds], allCycles).current[0]
      : undefined
  const actualBounds = combinedSpans(
    selectedWindows.flatMap((w) => {
      const span = windowSpan(w)
      return span ? [span] : []
    }),
  )
  const addFact = (f: CardFact, now: ActivityWindow[], then: ActivityWindow[], posting?: Entry) => {
    const append = (period: PeriodCardFact[], list: ActivityWindow[]) => {
      const w = list.find((w) =>
        posting
          ? onCycle(w, f.card, posting, billsById, placementByCard.get(f.card))
          : (!w.card || w.card === f.card) && dayInWindow(w, f.day),
      )
      if (w) period.push({ ...f, elapsed: dayOffset(w.start, f.day) })
    }
    append(current.movement, now)
    append(previous.movement, then)
  }
  const attach = (fact: ScheduleFact, windows: ActivityWindow[], result: ActivityFacts) => {
    if (windows.some((w) => (!w.card || w.card === fact.card) && fact.due >= w.start && fact.due <= w.end))
      result.scheduled.push(fact)
  }
  const compareBill = (s?: Statement): BillFacts | undefined =>
    s && {
      id: s.id,
      name: s.name,
      start: s.start,
      close: s.close,
      due: s.due,
      total: s.total,
      minimum: s.minimum,
      paid: s.paid,
      credits: s.creditApplied ?? 0,
      remaining: remainingBill(s),
      minimumRemaining: remainingMinimum(s),
      rounding: s.roundingEntry ? s.roundingDelta : undefined,
      proof: sourceBills.get(s.id) === 'reconciled' ? 'reconciled' : sourceBills.has(s.id) ? 'in-review' : 'ledger',
    }
  const actualDayCutoff = request.today
  const signedByAccount = new Map<Id, Paise>()
  // The live account figure is already indexed. The secondary path exists for
  // dated sample workspaces and date-controlled tests, not historical bill settlement.
  const datedBook = actualDayCutoff < today()
  if (datedBook) {
    const balanceIds = [...cardIds, ...[...plans.values()].flatMap((p) => (p.emiAccount ? [p.emiAccount] : []))]
    const ms = catalog.months.filter((m) => m <= actualDayCutoff.slice(0, 7))
    for (let i = 0; i < ms.length; i += 24) {
      for (const roll of await Promise.all(ms.slice(i, i + 24).map((m) => book.month(m))))
        if (roll) {
          for (const id of balanceIds)
            for (const [day, n] of Object.entries(roll.accounts[id] ?? {}))
              if (day <= actualDayCutoff) signedByAccount.set(id, sum([signedByAccount.get(id) ?? 0, n]))
        }
    }
  }

  for (const { a, bills, plans: cardPlans, rewards } of byCard) {
    const card = a.id,
      placements = placementByCard.get(card)!,
      latest = bills[0],
      unbilled = latest ? { start: offsetDay(latest.close, 1), charges: 0, credits: 0, net: 0 } : undefined
    const currentIssuerWindows = issuerWindows.get(card) ?? []
    const inCard = (ws: ActivityWindow[]) => ws.filter((w) => !w.card || w.card === card)
    const now = inCard(scopes.current),
      then = inCard(scopes.previous)
    const extraScope = monthWindow?.through ? { start: monthWindow.start, end: monthWindow.through } : undefined
    const requested = combinedSpans([
      ...[...now, ...then].flatMap((w) => {
        const span = windowSpan(w)
        return span ? [span] : []
      }),
      ...(extraScope ? [extraScope] : []),
      ...(latest ? [{ start: latest.start, end: request.today }] : []),
    ])
    const hits = new Map<Id, Entry>((pinnedCharges.get(card) ?? []).map((e) => [e.id, e]))
    for (const span of requested)
      for (const e of await placedMovements(book, card, placements, span.start, span.end))
        if (e.day <= request.today) hits.set(e.id, e)
    for (const [id, e] of hits) entries.set(id, Promise.resolve(e))
    const effective = [...hits.values()].filter((e) => e.kind !== 'statement-rounding')
    const backedRounding = new Set<Id>()
    for (const e of netIssuerRounding(hits.values(), card, billsById)) {
      const bill = e.linked ? billsById.get(e.linked) : undefined
      if (
        bill?.roundingEntry === e.id &&
        bill.close === e.day &&
        !e.roundingUndo &&
        -cardDelta(e, card) === bill.roundingDelta &&
        sourceBills.get(bill.id) === 'reconciled'
      )
        backedRounding.add(e.id)
      effective.push(e)
    }
    for (const e of effective) {
      if (!(await included(e))) continue
      const delta = cardDelta(e, card)
      if (!delta) continue
      const place = placementFor(e, placements),
        pinned = explicitChargeBill(e, card, billsById)
      const owner = place ?? pinned
      if (
        unbilled &&
        latest &&
        !isPayment(e) &&
        !['opening', 'statement-rounding'].includes(baseKind(e)) &&
        (owner
          ? owner.close > latest.close
          : e.day > latest.close ||
            (e.day === latest.close &&
              (explicitAfterClose(e, latest) || (latest.closingDayNextBill && inferredAfterClose(e)))) ||
            (e.day >= latest.start && e.day <= latest.close && e.nextCycle?.includes(card)))
      ) {
        // Credits explicitly applied to an older bill are not unbilled again.
        const notApplied = sum([delta, -direction(e) * (e.statementCredit?.amount ?? 0)])
        unbilled.charges = sum([unbilled.charges, Math.max(0, -notApplied)])
        unbilled.credits = sum([unbilled.credits, Math.max(0, notApplied)])
        unbilled.net = sum([unbilled.net, -notApplied])
      }
      const inNow = now.some((w) => onCycle(w, card, e, billsById, placements)),
        inThen = then.some((w) => onCycle(w, card, e, billsById, placements))
      // Expose calendar-dated card activity only if it has no period selected in
      // either view and no known issuer close at all, not just because the billing
      // month's chosen cycle closed before the month's last transaction date.
      if (
        monthWindow &&
        dayInWindow(monthWindow, e.day) &&
        !inNow &&
        !inThen &&
        !currentIssuerWindows.some((w) => onCycle(w, card, e, billsById, placements))
      ) {
        outsideRecordedCycle.movements++
        outsideRecordedCycle.postedDebits = sum([outsideRecordedCycle.postedDebits, Math.max(0, -delta)])
        outsideRecordedCycle.postedCredits = sum([outsideRecordedCycle.postedCredits, Math.max(0, delta)])
      }
      if (!inNow && !inThen) continue
      const plan = e.linked ? plans.get(e.linked) : undefined
      // Cashback keeps its own labels, as it does under Activity's filters.
      const origin =
        e.linked && ['reversal', 'refund', 'card-payment'].includes(e.kind)
          ? await entry(e.linked)
          : plan?.purchase
            ? await entry(plan.purchase)
            : undefined
      const actual =
        plan?.debt === card
          ? e.kind === 'emi-close'
            ? plan.closeBill
            : plan.installments.find((i) => i.id === e.installment)?.actual
          : undefined
      const backing: Evidence = backedRounding.has(e.id) ? 'reconciled' : (proof.get(card)?.get(e.id) ?? 'ledger')
      const f = projectCardLeg(e, card, backing, origin, plan, actual)
      if (f) addFact(f, now, then, e)
      const finance = projectLegacyEmiFinance(e, card, origin, plan)
      if (finance) addFact(finance, now, then, e)
    }

    if (request.mode === 'calendar')
      for (const r of rewards) {
        if (
          !r.entry ||
          r.value === undefined ||
          !['checkout', 'return'].includes(r.kind) ||
          ![...now, ...then].some((w) => dayInWindow(w, r.date))
        )
          continue
        const e = await entry(r.entry)
        if (
          !e ||
          !(await included(e)) ||
          e.rewardUse?.card !== card ||
          baseKind(e) !== 'purchase' ||
          e.rewardUse.value !== r.value
        )
          continue
        const original = e.kind === 'reversal' && e.linked ? await entry(e.linked) : undefined
        addFact(
          {
            id: r.id,
            card,
            day: r.date,
            kind: 'checkout-redemption',
            evidence: 'ledger',
            impact: { checkoutValue: direction(e) * r.value, checkoutPoints: -r.points },
            labels: analyticsLabels(e, original),
          },
          now,
          then,
        )
      }
    for (const p of cardPlans) {
      if (!p.cardTerms || p.cancelled || p.closed) continue
      const origin = p.purchase ? await entry(p.purchase) : undefined
      for (const row of p.installments) {
        if (row.actual) continue
        const { principal, interest, interestGst, fee, feeGst } = expectedRow(row)
        const total = billTotal({ principal, interest, interestGst, fee, feeGst, adjustment: 0 })
        if (!total) continue
        const fact = {
          id: p.id + ':' + row.id,
          card,
          due: row.due,
          principal,
          interest,
          interestGst,
          fee,
          feeGst,
          total,
          estimated: p.certainty === 'estimated' || Boolean(p.staleQuote),
          pendingConversion: !p.emiAccount,
          labels: analyticsLabels(origin ?? { category: undefined }, origin, p),
        }
        attach(fact, now, current)
        attach(fact, then, previous)
      }
    }
    const signed = datedBook ? (signedByAccount.get(card) ?? 0) : a.balance
    let emiPrincipal = 0
    for (const p of cardPlans)
      if (p.emiAccount) {
        const signed = datedBook
          ? (signedByAccount.get(p.emiAccount) ?? 0)
          : ((all.find((a) => a.id === p.emiAccount) as Account | undefined)?.balance ?? 0)
        emiPrincipal = sum([emiPrincipal, Math.max(0, -signed)])
      }
    positions.push({
      card,
      signed,
      latest: compareBill(latest),
      selected: compareBill(now[0]?.cycle?.bill),
      unbilled,
      emiPrincipal,
    })
  }
  // Zero-principal direct EMI payments never enter the card-leg index.
  for await (const e of journalKind(book, catalog.months, actualBounds, 'emi-payment')) {
    const card = paidCard(e)
    if (!card || !cardIds.has(card) || cardDelta(e, card) || !e.spend || !(await included(e))) continue
    const plan = e.linked ? plans.get(e.linked) : undefined,
      origin = plan?.purchase ? await entry(plan.purchase) : undefined
    const f = projectLegacyEmiFinance(e, card, origin, plan)
    if (f) addFact(f, scopes.current, scopes.previous, e)
  }
  if (request.mode === 'calendar') {
    for await (const e of journalKind(book, catalog.months, actualBounds, 'emi-offset')) {
      const plan = e.linked ? plans.get(e.linked) : undefined
      // Some credited offsets reach a bank or wallet, not the card statement.
      // The linked card plan establishes its origin but supplies no issuer date.
      // A credit to another card already appears as a card posting there.
      if (
        !plan ||
        !cardIds.has(plan.debt) ||
        e.legs.some((l) => knownKinds.get(l.account) === 'card') ||
        !e.cashback ||
        !(await included(e))
      )
        continue
      const origin = plan.purchase ? await entry(plan.purchase) : undefined
      addFact(
        {
          id: e.id,
          card: plan.debt,
          day: e.day,
          kind: 'emi-offset',
          evidence: 'ledger',
          labels: analyticsLabels(e, origin, plan),
          impact: { bankEmiOffset: e.cashback },
        },
        scopes.current,
        scopes.previous,
      )
    }
    const obligationCache = new Map<Id, Promise<Obligation | undefined>>()
    for await (const e of journalKind(book, catalog.months, actualBounds, 'settle-in')) {
      if (!(await included(e))) continue
      const parts: { id: Id; purchase: Id; person?: Id; amount: Paise }[] = []
      if (e.allocations?.length) {
        for (const a of e.allocations) {
          if (a.amount <= 0) continue
          const item = obligationCache.get(a.obligation) ?? book.document<Obligation>(a.obligation)
          obligationCache.set(a.obligation, item)
          const o = await item
          if (o?.kind === 'share' && o.purchase)
            parts.push({ id: a.obligation, purchase: o.purchase, person: o.person, amount: a.amount })
        }
      } else if (e.linked) parts.push({ id: e.id, purchase: e.linked, person: e.person, amount: e.amount })
      for (const a of parts) {
        const original = await entry(a.purchase)
        if (original?.kind !== 'purchase') continue
        const funding = original.legs.filter((l) => l.delta < 0 && knownKinds.has(l.account)),
          interest = funding.filter((l) => cardIds.has(l.account))
        if (!interest.length) continue
        const mixed = funding.length !== 1
        // A deposit into a bank isn't an issuer posting. A mixed tender purchase
        // doesn't say which tender the friend repaid, so show just the unresolved
        // all-card amount once, never credit it to each funding card.
        if (mixed && request.card) continue
        const card = interest[0].account
        const labels = analyticsLabels(
          { ...e, person: a.person, project: original.project, shares: undefined },
          original,
        )
        addFact(
          {
            id: e.id + ':' + a.id,
            card,
            day: e.day,
            kind: 'reimbursement',
            evidence: 'ledger',
            labels,
            impact: mixed ? { mixedReimbursements: a.amount } : { reimbursements: a.amount },
          },
          scopes.current,
          scopes.previous,
        )
      }
    }
  }

  return {
    revision,
    request,
    scopes,
    cards: cards.map(({ id, name, archived, lastFour }) => ({ id, name, archived, lastFour })),
    current,
    previous,
    sources,
    positions,
    outsideRecordedCycle,
  }
}

export async function readCardAnalytics(book: Ledger, request: CardAnalyticsRequest): Promise<CardAnalyticsData> {
  return book.snapshot('card-analytics:' + canonical(request), async () => {
    const revision = await book.adapter.revision()
    try {
      return await buildCardAnalytics(book, request, revision)
    } catch (e) {
      if (revision !== (await book.adapter.revision()))
        throw new Error('Your ledger changed. Run card analytics again.')
      throw e
    }
  })
}
