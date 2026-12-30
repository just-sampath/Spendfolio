import { addDays } from './math'
import {
  reactivateStatementImport,
  sameImportPeriod,
  validateStatementImportCommand,
  validateStatementImportDiscardCommand,
} from './statement-import'
import type { StatementImport } from './statement-import'
import {
  activeStatementReviews,
  canDiscardStatementReview,
  reviewCreatedBill,
  reviewId,
} from './statement-reconciliation'
import type { StatementReconciliation } from './statement-reconciliation'
import { defaultCatalog, holdingKinds, liquidKinds } from './model'
import type {
  Account,
  Catalog,
  Claim,
  Command,
  Document,
  Entry,
  EventKind,
  Funding,
  Id,
  Patch,
  Project,
  Reader,
  Rollup,
  Statement,
  Subscription,
  Plan,
  Reversed,
  Deletion,
  Editable,
  Reserve,
  Obligation,
  Holding,
  ReleasedLink,
  RewardUse,
  RewardProgram,
  Rewards,
  StatementCredit,
  Day,
  BillState,
  BillLink,
  ScheduleRevision,
  Leg,
  Reconciliation,
  Paise,
} from './model'
import { billTotal, financeCost, reconcileForecast, taxOn, validateTerms } from './card-emi'
import {
  addMonths,
  addRollup,
  canonical,
  dateName,
  allocate,
  dueDay,
  installmentDue,
  integer,
  key,
  label,
  LIMIT,
  money,
  monthEnd,
  must,
  sum,
  today,
  validDay,
  validMonth,
  validTime,
  remainingBill,
  remainingMinimum,
  principalLeft,
} from './math'

import {
  baseKind,
  billTotals,
  cashMoved,
  canCreditBill,
  canPostNextCycle,
  cardDelta,
  direction,
  isPayment,
  live,
  paidCard,
  statementPaid,
} from './statements'
import {
  closingRuleOn,
  sourceLineage,
  inferredAfterClose,
  earlierChargeDates,
  placedClosingLedger,
  placedMovements,
  movedIssuerCharges,
  sourcePlacements,
  explicitChargeBill,
} from './statement-attribution'
import { exposureChange, makeShare, openShare, shareId } from './obligations'
import { loanDueDay, loanReserveId, reviseLoan, remainingMonths } from './loans'
import { checkRewardDebit, REWARD_LIMIT, rewardValue, validPoints, validRate, validateRewardProgram } from './rewards'

const EQUITY = '@equity'
const SPEND = '@spend'
const INCOME = '@income'
const CASHBACK = '@cashback'
const REWARD_CREDIT = '@reward-credit'
const manualActual = new Set<Command['type']>([
  'purchase',
  'income',
  'refund',
  'cashback',
  'reward-credit',
  'transfer',
  'adjustment',
  'valuation',
  'card-payment',
  'lend',
  'borrow',
  'settle-in',
  'settle-out',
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
  'reconcile',
])
/** Postings that can be taken back as if they had never been entered. */
export const undoable = new Set<EventKind>([
  'purchase',
  'transfer',
  'income',
  'adjustment',
  'valuation',
  'card-payment',
  'refund',
  'cashback',
  'lend',
  'borrow',
  'settle-in',
  'settle-out',
  'loan-draw',
])
export const statementEmiUndoKinds: EventKind[] = ['emi-adopt', 'emi-convert', 'emi-bill', 'emi-tax', 'reward-credit']
const cadenceMonths = { monthly: 1, quarterly: 3, yearly: 12 }
const monthsBetween = (d: Subscription | Holding) => (d.cadence && d.cadence !== 'once' ? cadenceMonths[d.cadence] : 0)
/** Write down the day a schedule keeps, once its next date no longer shows it. */
const keepDay = (d: Subscription | Holding, day: number) => {
  if (d.anchorDay !== undefined || (d.next && dueDay(d.next) !== day)) d.anchorDay = day
}
/** The due date that follows one, on the schedule's own rhythm. */
const dueAfter = (d: Subscription | Holding, due: Day): Day | undefined =>
  monthsBetween(d) ? addMonths(due, monthsBetween(d), dueDay(due, d.anchorDay)) : undefined
/** Which due date a renewal paid. Entries from an earlier version kept it only in
 * the command that recorded them. */
export const occurrencePaid = (paid: Entry, command?: Command): Entry['occurrence'] => {
  const due =
    paid.occurrence?.due ?? (command?.type === 'purchase' ? (command.subscriptionDue ?? command.holdingDue) : undefined)
  return paid.occurrence ?? (due ? { due } : undefined)
}
/** The date that becomes due again when this renewal or premium is taken back.
 * Undefined when a later one was recorded since, so the schedule stays as it is. */
export function renewalDue(paid: Entry, d: Subscription | Holding, command?: Command): Day | undefined {
  const occurrence = occurrencePaid(paid, command)
  if (d.lastPaid !== paid.day) return undefined
  if (occurrence) return d.next === (occurrence.next ?? dueAfter(d, occurrence.due)) ? occurrence.due : undefined
  return d.next && monthsBetween(d) ? addMonths(d.next, -monthsBetween(d), dueDay(d.next, d.anchorDay)) : paid.day
}
const allKinds = [...liquidKinds, ...holdingKinds, 'card', 'loan', 'person']
const tinted = (s: string) => /^#[a-f0-9]{6}$/i.test(s)
const clone = <T>(x: T) => structuredClone(x)
const deltaAt = (map: Record<Id, number>, id: Id, delta: number) => {
  map[id] = sum([map[id] ?? 0, delta])
}

export function applyRollup(roll: Rollup, e: Entry): void {
  // A deleted entry and its cancelling posting are not counted at all.
  roll.entries += e.kind === 'reversal' && e.hidden ? -1 : 1
  for (const key of ['income', 'spend', 'cashback', 'refund'] as const) roll[key] = sum([roll[key], e[key]])
  const cash = cashMoved(e)
  roll.cashIn = sum([roll.cashIn, cash.cashIn])
  roll.cashOut = sum([roll.cashOut, cash.cashOut])
  if (baseKind(e) === 'reward-credit') roll.rewardCredits = sum([roll.rewardCredits ?? 0, direction(e) * e.amount])
  if (e.rewardUse && (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase')))
    roll.rewardSavings = sum([roll.rewardSavings ?? 0, e.kind === 'reversal' ? -e.rewardUse.value : e.rewardUse.value])
  if (e.category && e.spend) deltaAt(roll.categories, e.category, e.spend)
  if (e.spend) deltaAt(roll.days, e.day, e.spend)
  for (const l of e.legs) if (!l.account.startsWith('@')) deltaAt((roll.accounts[l.account] ??= {}), e.day, l.delta)
  if (isPayment(e)) {
    const debt = paidCard(e)
    if (debt) deltaAt(((roll.cardPayments ??= {})[debt] ??= {}), e.day, cardDelta(e, debt))
  }
  if (e.project) {
    const p = (roll.projects[e.project] ??= { gross: 0, own: 0, recovered: 0, refunded: 0, expected: 0 })
    if (e.kind === 'reversal' && e.reversalKind === 'purchase') {
      p.gross = sum([p.gross, -e.amount])
      p.expected = sum([p.expected, -(e.amount - e.own)])
    }
    if (e.kind === 'reversal' && e.reversalKind === 'refund') {
      p.refunded = sum([p.refunded, -e.amount])
      p.expected = sum([p.expected, e.amount - e.own])
    }
    if (e.kind === 'purchase') {
      p.gross = sum([p.gross, e.amount])
      p.expected = sum([p.expected, e.amount - e.own])
    }
    if (
      e.kind === 'emi-payment' ||
      e.kind === 'emi-bill' ||
      e.kind === 'emi-close' ||
      e.kind === 'emi-tax' ||
      e.kind === 'card-payment' ||
      (e.kind === 'reversal' && statementEmiUndoKinds.includes(baseKind(e)))
    ) {
      const friends = sum((e.shares ?? []).map((x) => x.amount))
      p.gross = sum([p.gross, e.spend])
      if (!e.projectSettlements?.length) p.recovered = sum([p.recovered, friends])
    }
    if (e.kind === 'refund') {
      p.refunded = sum([p.refunded, e.amount])
      p.expected = sum([p.expected, -(e.amount - e.own)])
    }
    if (!e.projectSettlements?.length && (e.kind === 'settle-in' || e.kind === 'settle-out'))
      p.recovered = sum([p.recovered, e.kind === 'settle-in' ? e.amount : -e.amount])
    p.own = sum([p.own, e.spend])
  }
  for (const allocation of e.projectSettlements ?? []) {
    const p = (roll.projects[allocation.project] ??= { gross: 0, own: 0, recovered: 0, refunded: 0, expected: 0 })
    p.recovered = sum([p.recovered, allocation.amount])
  }
}

export async function balanceAt(r: Reader, months: string[], account: Id, close: string) {
  const rolls = await Promise.all(months.filter((m) => m <= close.slice(0, 7)).map((m) => r.month(m)))
  return sum(
    rolls.flatMap((r) =>
      Object.entries(r?.accounts[account] ?? {})
        .filter(([day]) => day <= close)
        .map(([, delta]) => delta),
    ),
  )
}

/** `was` is the deleted entry that this command brings back. Whatever was settled
 * about it after it was recorded comes back as it stood, not as a new entry would. */
export async function planWrite(r: Reader, cmd: Command, was?: Entry): Promise<Patch> {
  key(cmd.id)
  validDay(cmd.day)
  label(cmd.label)
  if (cmd.time !== undefined) validTime(cmd.time)
  must(
    cmd.timeFilled === undefined || (cmd.timeFilled === true && cmd.time !== undefined),
    'A filled time must still be valid.',
  )
  must(cmd.issuerImport === undefined || cmd.issuerImport === true, 'Issuer date provenance is invalid.')
  if (cmd.manual && (manualActual.has(cmd.type) || (cmd.type === 'account' && cmd.opening !== 0)))
    must(cmd.time !== undefined, 'Enter the local transaction time.')
  must(
    cmd.day <= today(),
    'Future actual postings are not allowed. Record future commitments in a schedule or subscription instead.',
  )
  if (cmd.note) label(cmd.note, 2000)
  if (cmd.merchant) label(cmd.merchant)
  if (cmd.receipt) key(cmd.receipt)
  if (cmd.tags) {
    must(cmd.tags.length <= 16, 'Choose up to 16 tags.')
    cmd.tags.forEach((t) => label(t, 60))
  }
  const docs = new Map<Id, Document>()
  let book: Catalog | undefined
  const reading = async <T extends Document>(id: Id) =>
    (docs.get(id) as T | undefined) ?? clone(await r.document<T>(key(id)))
  const requireDoc = async <T extends Document>(id: Id, type: T['type']) => {
    const d = await reading<T>(id)
    must(d && d.type === type, 'A linked record is no longer available.')
    return d
  }
  const put = (d: Document) => docs.set(key(d.id), d)
  const catalog = async () => (book ??= (await reading<Catalog>('catalog')) ?? defaultCatalog())
  const account = async (id: Id, kinds?: string[]) => {
    const a = await requireDoc<Account>(id, 'account')
    must(!a.archived, 'That account is archived.')
    if (kinds) must(kinds.includes(a.kind), 'That account cannot be used for this action.')
    return a
  }
  /** Unbilled EMI principal belongs to its plan; only issuer postings move it. */
  const issuerOnly = async (id: Id) =>
    must(
      !(await related<Plan>('plan', 'emiAccount', id)).length,
      'This account holds unbilled EMI principal, so only that plan’s issuer postings can change it. Choose the card or another account.',
    )
  const project = async (id: Id | undefined) => {
    if (id) await requireDoc<Project>(id, 'project')
  }
  const category = async (id: Id) =>
    must(
      (await catalog()).categories.some((c) => c.id === id && (!c.archived || was?.category === id)),
      'Choose an active category.',
    )
  const unique = <T>(items: T[], message: string) => must(items.length === new Set(items).size, message)
  const recorded = (kind: EventKind, amount: number, own = amount): Entry => ({
    id: cmd.id,
    day: cmd.day,
    ...(cmd.time !== undefined ? { time: cmd.time } : {}),
    ...(cmd.timeFilled ? { timeFilled: cmd.timeFilled } : {}),
    label: cmd.label.trim(),
    kind,
    amount,
    own,
    receipt: cmd.receipt,
    note: cmd.note?.trim(),
    merchant: cmd.merchant?.trim(),
    tags: [...new Set(cmd.tags ?? [])],
    legs: [],
    income: 0,
    spend: 0,
    cashback: 0,
    refund: 0,
    cashIn: 0,
    cashOut: 0,
  })
  const add = (e: Entry, account: Id, delta: number) => {
    if (delta) e.legs.push({ account, delta: integer(delta) })
  }
  const funding = async (list: Funding[], kinds: string[]) => {
    must(list.length >= 1 && list.length <= 30, 'Choose at least one funding source (up to 30).')
    unique(
      list.map((f) => f.account),
      'Choose each funding source only once.',
    )
    await Promise.all(list.map((f) => account(f.account, kinds)))
    return money(sum(list.map((f) => money(f.amount))))
  }
  const pay = (e: Entry, list: Funding[]) => {
    e.split = list
    for (const f of list) add(e, f.account, -f.amount)
  }
  const related = async <T extends Document>(kind: T['type'], field: string, value: Id) => {
    const rows = r.related
      ? await r.related<T>(kind, field, value)
      : (await r.list<T>(kind)).filter((x) => (x as unknown as Record<string, unknown>)[field] === value)
    return [
      ...new Map(
        [
          ...rows,
          ...([...docs.values()].filter(
            (d) => d.type === kind && (d as unknown as Record<string, unknown>)[field] === value,
          ) as T[]),
        ].map((d) => [d.id, d]),
      ).values(),
    ]
  }
  const addObligation = async (o: Obligation) => {
    const old = await reading<Obligation>(o.id)
    const a = await account(o.person, ['person'])
    exposureChange(a, old?.remaining ?? 0, o.remaining)
    put(a)
    put(o)
  }
  const refreshShare = async (q: Claim, s: Claim['shares'][number]) => {
    const id = shareId(q.id, s.person)
    const old = await reading<Obligation>(id)
    must(old, 'This purchase share must be entered in the obligations index before settlement.')
    await addObligation({ ...old, remaining: q.reversed ? 0 : openShare(s) })
  }
  const sameDebts = async (allocations: NonNullable<Entry['allocations']>, person: Id, amount: number) => {
    const applied = new Map<Id, number>()
    for (const a of allocations) {
      const o = await reading<Obligation>(a.obligation)
      if (o?.person !== person) continue
      const q = o.purchase ? await reading<Claim>(o.purchase) : undefined,
        share = q?.shares.find((s) => s.person === person)
      // A refund may have come after the share was settled, so only the share limits it.
      const fits = q
        ? !q.reversed && share && share.settled + a.amount >= 0 && share.settled + a.amount <= share.amount
        : Math.sign(o.remaining) === Math.sign(a.amount) && Math.abs(o.remaining) >= Math.abs(a.amount)
      if (!fits) return undefined
      applied.set(o.id, Math.abs(a.amount))
    }
    return applied.size && sum(applied.values()) === amount ? applied : undefined
  }
  const settle = async (
    person: Id,
    amount: number,
    incoming: boolean,
    reference?: Id,
    purchase?: Id,
    entry?: Entry,
  ) => {
    let candidates: Obligation[]
    // Without a chosen debt, the oldest is settled first. A restored settlement
    // returns to the debts it had settled, unless something else has settled them.
    const exact = was?.allocations && (await sameDebts(was.allocations, person, amount))
    if (exact) candidates = await Promise.all([...exact.keys()].map((id) => requireDoc<Obligation>(id, 'obligation')))
    else if (purchase) {
      const id = shareId(purchase, person)
      must(!reference || reference === id, 'The selected obligation does not belong to this purchase share.')
      candidates = [await requireDoc<Obligation>(id, 'obligation')]
    } else if (reference) candidates = [await requireDoc<Obligation>(reference, 'obligation')]
    else candidates = await related<Obligation>('obligation', 'person', person)
    if (!exact)
      candidates = candidates
        .filter((o) => o.day <= cmd.day && o.person === person && (incoming ? o.remaining > 0 : o.remaining < 0))
        .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
    must(
      exact || sum(candidates.map((o) => Math.abs(o.remaining))) >= amount,
      'This settlement exceeds the outstanding balance or share in that direction.',
    )
    let left = amount
    for (const o of candidates) {
      if (!left) break
      const applied = exact?.get(o.id) ?? Math.min(left, Math.abs(o.remaining))
      left -= applied
      if (o.purchase) {
        const q = await requireDoc<Claim>(o.purchase, 'claim')
        const s = q.shares.find((s) => s.person === person)
        must(s && !q.reversed, 'This purchase share is unavailable.')
        s.settled = sum([s.settled, incoming ? applied : -applied])
        put(q)
        if (entry && q.project) {
          const rows = (entry.projectSettlements ??= [])
          const existing = rows.find((x) => x.project === q.project)
          if (existing) existing.amount = sum([existing.amount, incoming ? applied : -applied])
          else rows.push({ project: q.project, amount: incoming ? applied : -applied })
        }
        if (entry && (exact ? was!.linked === q.id : candidates.length === 1) && entry.kind !== 'emi-payment') {
          entry.project = q.project
          entry.linked = q.id
        }
      }
      await addObligation({ ...o, remaining: o.remaining + (incoming ? -applied : applied) })
      if (entry) (entry.allocations ??= []).push({ obligation: o.id, amount: incoming ? applied : -applied })
    }
  }
  const rewardRows = async (card: Id) => related<Rewards>('reward', 'card', card)
  const redeem = async (card: Id, points: number, mechanism: 'checkout' | 'statement-credit'): Promise<RewardUse> => {
    await account(card, ['card'])
    validPoints(points)
    // Points already spent keep the rate they were spent at.
    if (was?.rewardUse) {
      checkRewardDebit(await rewardRows(card), cmd.day, points)
      return was.rewardUse
    }
    const program = await requireDoc<RewardProgram>('reward-program:' + card, 'reward-program')
    const configured = mechanism === 'checkout' ? program.checkout : program.statement
    must(configured, 'Enable this redemption mechanism and enter its conversion rate first.')
    const rate = validRate(configured),
      value = rewardValue(rate, points)
    const minimumPoints = mechanism === 'statement-credit' ? program.statement!.minimumPoints : undefined
    if (minimumPoints !== undefined)
      must(points >= minimumPoints, 'The issuer redemption threshold has not been reached.')
    checkRewardDebit(await rewardRows(card), cmd.day, points)
    return { card, points, rate, value, ...(minimumPoints !== undefined ? { minimumPoints } : {}) }
  }
  const rewardEntry = async (use: RewardUse, kind: 'checkout' | 'statement-credit' | 'return', entry: Entry) => {
    const id = 'reward:' + entry.id
    must(!(await reading<Rewards>(id)), 'This reward posting already exists.')
    put({
      type: 'reward',
      id,
      card: use.card,
      date: entry.day,
      points: kind === 'return' ? use.points : -use.points,
      note: entry.label,
      kind,
      entry: entry.id,
      rate: use.rate,
      value: use.value,
      ...(use.minimumPoints !== undefined ? { minimumPoints: use.minimumPoints } : {}),
    })
  }
  const applyStatementCredit = async (card: Id, n: number, credit: StatementCredit | undefined, entry: Entry) => {
    if (!credit) return
    await account(card, ['card'])
    const s = await requireDoc<Statement>(credit.id, 'statement')
    must(
      live(s) && s.card === card && s.close <= entry.day,
      'Choose an already-closed statement for the credited card.',
    )
    const applied = money(credit.amount),
      minimum = money(credit.minimum ?? 0, true)
    // Payments make room for a credit that this bill already had.
    must(
      applied <= n && applied <= (was ? s.total - (s.creditApplied ?? 0) : remainingBill(s)),
      'Issuer-confirmed credit cannot exceed the actual credit or the outstanding bill.',
    )
    must(
      minimum <= applied && minimum <= (was ? s.minimum - (s.minimumCreditApplied ?? 0) : remainingMinimum(s)),
      'Issuer-confirmed minimum-due credit cannot exceed the applied credit or outstanding minimum.',
    )
    s.creditApplied = sum([s.creditApplied ?? 0, applied])
    if (minimum) s.minimumCreditApplied = sum([s.minimumCreditApplied ?? 0, minimum])
    if (s.close === entry.day) s.sameDayCredit = sum([s.sameDayCredit ?? 0, n])
    entry.statementCredit = { id: s.id, amount: applied, ...(minimum ? { minimum } : {}) }
    if (was) await repay(s)
    else put(s)
  }
  /** Payments to a card by date, for working out what each bill has received. */
  const paymentsTo = async (card: Id, from: Day) =>
    (await Promise.all((await catalog()).months.filter((m) => m >= from.slice(0, 7)).map((m) => r.month(m)))).flatMap(
      (x) => Object.entries(x?.cardPayments?.[card] ?? {}),
    )
  const cardBills = async (card: Id) => (await related<Statement>('statement', 'card', card)).filter(live)
  /** Take a payment or credit back out of every bill that counted it. */
  const releaseFromBills = async (original: Entry) => {
    if (isPayment(original)) {
      const card = paidCard(original)
      const bills = card ? (await cardBills(card)).filter((s) => s.close <= original.day) : []
      if (card && bills.length) {
        const rows = await paymentsTo(card, bills.map((s) => s.close).sort()[0])
        const amount = cardDelta(original, card)
        for (const s of bills) {
          const linked = s.close === original.day && original.statementAllocations?.some((a) => a.id === s.id)
          if (s.close === original.day && !linked) continue
          if (linked) s.sameDayPayment = sum([s.sameDayPayment ?? 0, -amount]) || undefined
          const after = sum([
            ...rows.filter(([day]) => day > s.close).map(([, n]) => n),
            s.close < original.day ? -amount : 0,
          ])
          s.paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
          put(s)
        }
      }
    }
    if (original.statementCredit) await releaseCredit(original)
  }
  const releaseCredit = async (original: Entry) => {
    const credit = original.statementCredit!,
      s = await requireDoc<Statement>(credit.id, 'statement')
    s.creditApplied = sum([s.creditApplied ?? 0, -credit.amount]) || undefined
    s.minimumCreditApplied = sum([s.minimumCreditApplied ?? 0, -(credit.minimum ?? 0)]) || undefined
    if (s.close === original.day) s.sameDayCredit = sum([s.sameDayCredit ?? 0, -original.amount]) || undefined
    await repay(s)
  }
  const repay = async (s: Statement) => {
    const after = sum((await paymentsTo(s.card, s.close)).filter(([day]) => day > s.close).map(([, n]) => n))
    s.paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
    put(s)
  }
  const creditClaim = async (q: Claim, n: number, day: string) => {
    const purchase = await r.entry(q.id)
    must(
      purchase && purchase.kind === 'purchase' && day >= purchase.day && !q.reversed && n <= q.total - q.cashback,
      'Linked cashback must follow an active purchase and cannot exceed its remaining paid amount.',
    )
    q.cashback = sum([q.cashback, n])
    put(q)
  }
  const oneSide = (cmd: { beforeClose?: true; statement?: Id }) =>
    must(
      cmd.beforeClose === undefined || (cmd.beforeClose === true && (!cmd.statement || Boolean(was))),
      'A before-close payment cannot also be applied explicitly to the closing bill.',
    )
  const allocateBill = async (
    card: Id,
    id: Id | undefined,
    amount: number,
    day: string,
    e: Entry,
    beforeClose = false,
  ) => {
    if (id) {
      const s = await requireDoc<Statement>(id, 'statement')
      must(live(s) && s.card === card && day >= s.close, 'Choose a statement for this card which has already closed.')
    }
    // A payment on the closing day counts towards that bill unless it was already
    // in the printed total. A selected older bill is not confirmation that the
    // payment happened after a different bill's close.
    if (!amount) {
      delete e.statement
      return
    }
    const eligible = (await cardBills(card))
      .filter(
        (s) =>
          s.close < day ||
          (s.close === day &&
            (was ? was.statementAllocations?.some((a) => a.id === s.id) : !beforeClose && (!id || id === s.id))),
      )
      .sort((a, b) => b.close.localeCompare(a.close))
    e.statement = was ? id : (id ?? eligible[0]?.id)
    const earlier = eligible.length ? await paymentsTo(card, eligible.at(-1)!.close) : []
    for (const s of eligible) {
      const applied = Math.min(remainingBill(s), amount)
      // Only its owner can say on which side of the close a closing-day payment fell.
      if (was && s.close === day && !was.statementAllocations?.some((a) => a.id === s.id)) continue
      if (s.close === day) s.sameDayPayment = sum([s.sameDayPayment ?? 0, amount])
      const after = sum([...earlier.filter(([on]) => on > s.close).map(([, n]) => n), s.close < day ? amount : 0])
      const paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
      if (paid === s.paid && s.close !== day) continue
      s.paid = paid
      put(s)
      if (!was) (e.statementAllocations ??= []).push({ id: s.id, amount: applied })
    }
    if (was?.statementAllocations) e.statementAllocations = was.statementAllocations
  }
  const unlinkPayment = (entry: Entry, id: Id) => {
    const kept = entry.statementAllocations?.filter((a) => a.id !== id)
    if (entry.statement !== id && kept?.length === entry.statementAllocations?.length) return
    if (entry.statement === id) delete entry.statement
    if (kept?.length) entry.statementAllocations = kept
    else delete entry.statementAllocations
    touched.set(entry.id, entry)
  }
  const setActualStatement = async (entry: Entry, id: Id | undefined) => {
    const p = await requireDoc<Plan>(entry.linked!, 'plan')
    const actual =
      entry.kind === 'emi-close' ? p.closeBill : p.installments.find((i) => i.id === entry.installment)?.actual
    if (actual) {
      if (id) actual.statement = id
      else delete actual.statement
    }
    put(p)
  }
  const unlinkCharge = async (entry: Entry) => {
    if (!entry.statement) return
    delete entry.statement
    touched.set(entry.id, entry)
    await setActualStatement(entry, undefined)
  }
  /** The bill printed for this charge: its own cycle, or the next when moved there. */
  const coversCharge = async (s: Statement, entry: Entry) => {
    if (!entry.nextCycle?.includes(s.card)) return entry.day >= s.start && entry.day <= s.close
    const next = (await cardBills(s.card))
      .filter((x) => x.start > entry.day)
      .sort((a, b) => a.start.localeCompare(b.start))[0]
    return next?.id === s.id
  }
  const linkPayment = async (entry: Entry, id: Id | undefined) => {
    const card = paidCard(entry)
    must(card, 'This payment did not reach a card.')
    await account(card, ['card'])
    const target = id ? await requireDoc<Statement>(id, 'statement') : undefined
    if (target) {
      must(live(target) && target.card === card, 'Choose a bill of the card that this payment reached.')
      must(
        entry.day >= target.close,
        'This payment was made before that bill closed, so the bill’s total already includes it.',
      )
    }
    // Later payments count by date alone. Only a closing-day payment needs its
    // side of the close confirmed.
    const closing = (await cardBills(card)).filter((s) => s.close === entry.day)
    must(
      target || closing.length,
      'This payment came after the bill closed, so it counts towards the bill by its date.',
    )
    const amount = cardDelta(entry, card)
    must(amount > 0, 'This repayment did not reduce the card principal.')
    for (const s of closing) {
      const linked = Boolean(entry.statementAllocations?.some((a) => a.id === s.id)),
        want = target?.id === s.id
      if (linked === want) continue
      s.sameDayPayment = sum([s.sameDayPayment ?? 0, want ? amount : -amount]) || undefined
      // Inferred after-close payments were already excluded from this closing
      // balance. Their confirmed settlement must not exclude them twice.
      if (!s.closingDayNextBill || !inferredAfterClose(entry)) s.ledger = sum([s.ledger, want ? -amount : amount])
      if (want) (entry.statementAllocations ??= []).push({ id: s.id, amount: Math.min(remainingBill(s), amount) })
      else entry.statementAllocations = entry.statementAllocations!.filter((a) => a.id !== s.id)
      await repay(s)
    }
    if (!entry.statementAllocations?.length) delete entry.statementAllocations
    if (target) entry.statement = target.id
    else delete entry.statement
  }
  /** Confirm that the issuer posted a charge on the next bill. Its date stays. */
  const postNextCycle = async (entry: Entry, cards: Id[]) => {
    must(canPostNextCycle(entry.kind), 'Only a card charge can move to the next bill.')
    unique(cards, 'Choose each card once.')
    const before = entry.nextCycle ?? []
    for (const card of cards)
      must(
        cardDelta(entry, card) < 0 || (entry === e && entry.split?.some((f) => f.account === card)),
        'Choose a card that this charge was made on.',
      )
    for (const card of new Set([...before, ...cards])) {
      await account(card, ['card'])
      if (before.includes(card) === cards.includes(card)) continue
      const amount =
        (entry.split?.length
          ? -sum(entry.split.filter((f) => f.account === card).map((f) => f.amount))
          : cardDelta(entry, card)) * (cards.includes(card) ? 1 : -1)
      const bills = await cardBills(card),
        s = bills.find((x) => x.start <= entry.day && entry.day <= x.close)
      if (!s) continue
      s.deferred = sum([s.deferred ?? 0, amount]) || undefined
      if (entry !== e) {
        const { placement } = await sourcePlacements(r, card)
        // Source placement still wins over an Activity date override. An
        // inferred closing-day charge was already deferred, so its count
        // only changes if the effective ownership (not the label) changes.
        if (!placement.has(entry.id)) {
          const pinned = explicitChargeBill(entry, card, new Map(bills.map((b) => [b.id, b])))
          const inferred = Boolean(s.closingDayNextBill && entry.day === s.close && inferredAfterClose(entry))
          const countedBefore = pinned ? pinned.close <= s.close : !before.includes(card) && !inferred
          // Moving or un-moving clears the old explicit charge link below.
          const countedAfter = !cards.includes(card) && !inferred
          if (countedBefore !== countedAfter)
            s.ledger = sum([s.ledger, (countedAfter ? 1 : -1) * cardDelta(entry, card)])
        }
      }
      put(s)
    }
    if (entry.statement && entry.linked && entry !== e) await unlinkCharge(entry)
    if (cards.length) entry.nextCycle = [...cards]
    else delete entry.nextCycle
  }
  /** Taking back the latest renewal makes that date due again. An older one leaves
   * the schedule where it is. */
  const rewindRenewal = async (original: Entry, reversal: Entry) => {
    const d = await requireRecurring(original.linked!),
      due = renewalDue(original, d, original.occurrence ? undefined : await r.recorded?.(original.id))
    if (!due) return
    const day = dueDay(due, d.anchorDay)
    d.next = due
    keepDay(d, day)
    d.lastPaid = original.occurrence?.lastPaid
    put(d)
    reversal.occurrence = { due, ...(original.occurrence?.lastPaid ? { lastPaid: original.occurrence.lastPaid } : {}) }
  }
  /** Mark one due date as paid and move the schedule on. A date that is not the
   * pending one was paid out of turn, so the schedule stays where it is. */
  const payDue = async (d: Subscription | Holding, due: Day | undefined): Promise<Entry['occurrence']> => {
    if (!due || d.next !== due) return was?.occurrence ?? (due ? { due, next: dueAfter(d, due) } : undefined)
    const paid = { due, lastPaid: d.lastPaid, next: was?.occurrence?.next ?? dueAfter(d, due) }
    const day = dueDay(due, d.anchorDay)
    d.next = paid.next as Day
    keepDay(d, day)
    d.lastPaid = cmd.day
    // A later date restored before this one counts as soon as the gap closes.
    const restored = await Promise.all(
      (await r.list<Deletion>('deletion')).flatMap((x) => (x.restored ? [r.entry(x.restored)] : [])),
    )
    const later = restored
      .flatMap((x) => (x && !x.voided && x.linked === d.id && x.occurrence ? [{ day: x.day, ...x.occurrence }] : []))
      .sort((a, b) => a.due.localeCompare(b.due))
    for (const x of later)
      if (x.due === d.next) {
        d.next = (x.next ?? dueAfter(d, x.due)) as Day
        d.lastPaid = x.day
      }
    put(d)
    return paid
  }
  const requireRecurring = async (id: Id) => {
    const d = await reading<Subscription | Holding>(id)
    must(d?.type === 'subscription' || d?.type === 'holding', 'The linked schedule is no longer available.')
    return d
  }
  const undoRounding = (s: Statement) => {
    const delta = s.roundingDelta!
    e = recorded('statement-rounding', Math.abs(delta))
    e.day = s.close
    delete e.time
    e.linked = s.id
    e.roundingUndo = true
    add(e, s.card, delta)
    add(e, EQUITY, -delta)
  }
  /** The day the issuer moved the purchase into unbilled principal. */
  const convertedOn = async (p: Plan) =>
    p.converted ??
    (await r.movements(p.emiAccount!, p.cardTerms!.booking, today()))
      .filter((x) => x.kind === 'emi-convert')
      .map((x) => x.day)
      .sort()[0] ??
    p.cardTerms!.booking
  let e: Entry | undefined
  const removeDocs: Id[] = [],
    touched = new Map<Id, Entry>()

  switch (cmd.type) {
    case 'account': {
      const a = clone(cmd.account)
      key(a.id)
      label(a.name)
      must(a.type === 'account' && allKinds.includes(a.kind), 'Choose a valid account type.')
      if (a.institution) label(a.institution)
      if (a.lastFour) must(/^\d{4}$/.test(a.lastFour), 'Enter four digits or leave them blank.')
      if (a.kind === 'card') {
        money(a.limit ?? 0)
        for (const day of [a.cycleDay, a.dueDay])
          if (day !== undefined) must(Number.isInteger(day) && day >= 1 && day <= 31, 'Cycle day must be 1–31.')
      }
      must(
        a.closingDayNextBill === undefined || (a.kind === 'card' && typeof a.closingDayNextBill === 'boolean'),
        'Only a credit card can have a closing-day rule.',
      )
      const prev = await reading<Account>(a.id)
      must(!prev || (prev.type === 'account' && a.kind === prev.kind), 'Account type cannot be changed.')
      must(!prev || cmd.opening === 0, 'Use a balance adjustment for an existing account.')
      a.balance = prev?.balance ?? 0
      if (a.kind === 'person') {
        a.receivable = prev?.receivable ?? Math.max(0, a.balance)
        a.payable = prev?.payable ?? Math.max(0, -a.balance)
      }
      if (a.archived && a.kind === 'person')
        must(!a.receivable && !a.payable, 'Settle both directions of this person’s obligations before archiving.')
      if (a.archived && a.kind === 'card') {
        const open = (await cardBills(a.id)).sort((a, b) => b.close.localeCompare(a.close))[0]
        must(!open || remainingBill(open) === 0, 'Reconcile the latest bill before archiving.')
      }
      if (a.archived) {
        must(a.balance === 0 && cmd.opening === 0, 'Only zero-balance accounts can be archived.')
        must(
          !(await related<Reserve>('reserve', 'account', a.id)).some((x) => x.amount > 0),
          'Release reserved money before archiving this account.',
        )
        must(
          !(await related<Subscription>('subscription', 'account', a.id)).some((x) => x.status === 'active'),
          'Pause, cancel or change the payment account of active subscriptions first.',
        )
        must(
          !(await related<Plan>('plan', 'debt', a.id)).some(
            (x) => x.installments.some((i) => !i.actual && installmentDue(i) > 0) && !x.closed && !x.cancelled,
          ),
          'Resolve active repayment plans before archiving this account.',
        )
        must(
          !(await related<Holding>('holding', 'account', a.id)).some((x) => x.next),
          'Resolve or remove future holding schedules before archiving this account.',
        )
      }
      put(a)
      integer(cmd.opening, LIMIT)
      if (cmd.opening && a.kind === 'person')
        await addObligation({
          type: 'obligation',
          id: 'opening:' + cmd.id,
          person: a.id,
          source: cmd.id,
          day: cmd.day,
          label: cmd.label,
          kind: 'opening',
          original: cmd.opening,
          remaining: cmd.opening,
        })
      if (cmd.opening) {
        e = recorded('opening', Math.abs(cmd.opening))
        add(e, a.id, cmd.opening)
        add(e, EQUITY, -cmd.opening)
      }
      break
    }
    case 'catalog': {
      const c = await catalog()
      if (cmd.categories) {
        must(cmd.categories.length > 0 && cmd.categories.length <= 150, 'Keep between 1 and 150 categories.')
        unique(
          cmd.categories.map((c) => key(c.id)),
          'Category identifiers must be unique.',
        )
        for (const cat of cmd.categories) {
          label(cat.name, 80)
          label(cat.icon, 40)
          must(tinted(cat.tint), 'Choose a valid category color.')
        }
        for (const previous of c.categories)
          must(
            cmd.categories.some((x) => x.id === previous.id),
            'Archive a category to retain its history.',
          )
        c.categories = clone(cmd.categories)
      }
      if (cmd.merchant) c.merchants = [...new Set([...c.merchants, label(cmd.merchant)])].slice(-1000)
      if (cmd.tag) c.tags = [...new Set([...c.tags, label(cmd.tag, 60)])].slice(-150)
      put(c)
      break
    }
    case 'save': {
      const record: Editable = clone(cmd.record)
      const prev = await reading(record.id)
      must(!prev || prev.type === record.type, 'This identifier is already used.')
      if ('name' in record) label(record.name)
      switch (record.type) {
        case 'project':
          validDay(record.start)
          if (record.end) must(validDay(record.end) >= record.start, 'The end date must follow the start date.')
          must(
            ['trip', 'project'].includes(record.kind) &&
              ['open', 'complete'].includes(record.status) &&
              tinted(record.color),
            'Choose a valid project type or status.',
          )
          must(record.people.length <= 30, 'A project can have up to 30 people.')
          unique(record.people, 'Project people must be unique.')
          await Promise.all(record.people.map((p) => account(p, ['person'])))
          if (record.goal !== undefined) money(record.goal, true)
          if (record.notes) label(record.notes, 2000)
          break
        case 'budget':
          validMonth(record.month)
          if (record.category !== 'all') await category(record.category)
          money(record.amount)
          break
        case 'reserve': {
          must(
            !record.loanPlan && !(prev?.type === 'reserve' && prev.loanPlan) && !record.id.startsWith('loan-reserve:'),
            'Loan contributions are released only through their linked payment.',
          )
          const a = await account(record.account, liquidKinds)
          money(record.amount, true)
          const existing = await r.list<Reserve>('reserve')
          const reserved = sum(existing.filter((x) => x.id !== record.id && x.account === a.id).map((x) => x.amount))
          must(
            record.amount === 0 || sum([record.amount, reserved]) <= a.balance,
            'This reserve plus existing reserves exceeds the selected account balance.',
          )
          if (record.goal !== undefined) money(record.goal)
          break
        }
        case 'template':
          await account(record.account, [...liquidKinds, 'card'])
          await category(record.category)
          money(record.amount)
          if (record.merchant) label(record.merchant)
          if (record.note) label(record.note, 2000)
          if (record.tags) {
            must(record.tags.length <= 16, 'Choose up to 16 tags.')
            record.tags.forEach((t) => label(t, 60))
          }
          break
        case 'subscription':
          await account(record.account, [...liquidKinds, 'card'])
          await category(record.category)
          money(record.amount)
          validDay(record.next)
          must(
            ['monthly', 'quarterly', 'yearly'].includes(record.cadence) &&
              ['active', 'paused', 'cancelled'].includes(record.status),
            'Choose a valid subscription cycle or status.',
          )
          must(typeof record.reminder === 'boolean', 'Choose whether to display an app reminder.')
          record.lastPaid = (prev as Subscription | undefined)?.lastPaid
          record.anchorDay =
            prev?.type === 'subscription' && prev.next === record.next ? prev.anchorDay : Number(record.next.slice(-2))
          break
        case 'holding':
          await account(record.account, holdingKinds)
          money(record.invested, true)
          record.lastPaid = prev?.type === 'holding' ? prev.lastPaid : undefined
          if (record.next) validDay(record.next)
          record.anchorDay = !record.next
            ? undefined
            : prev?.type === 'holding' && prev.next === record.next
              ? prev.anchorDay
              : dueDay(record.next)
          if (record.expected !== undefined) money(record.expected, true)
          if (record.cadence)
            must(['once', 'monthly', 'yearly'].includes(record.cadence), 'Choose a valid holding schedule.')
          if (record.note) label(record.note, 2000)
          if (record.entry) must(await r.entry(key(record.entry)), 'The linked posting was not found.')
          break
        default:
          throw new Error('Unknown record type.')
      }
      if (cmd.replaces !== undefined && cmd.replaces !== record.id) {
        const before = await reading(cmd.replaces)
        must(
          record.type === 'budget' && before?.type === 'budget',
          'Only a budget can be moved to another month or category.',
        )
        must(!prev, 'A budget already exists for that month and category. Edit that one, or remove it first.')
        removeDocs.push(before.id)
      }
      put(record)
      break
    }
    case 'statement-import':
    case 'statement-import-reactivate': {
      let previous: StatementImport | undefined, d: StatementImport
      if (cmd.type === 'statement-import') {
        validateStatementImportCommand(cmd)
        d = clone(cmd.staged)
      } else {
        previous = await requireDoc<StatementImport>(cmd.previous, 'statement-import')
        must(
          previous.discarded && !previous.discarded.reusedBy,
          'Only the latest discarded placement can be reactivated. Reopen the exact PDF to check its current placement.',
        )
        d = reactivateStatementImport(previous, cmd)
      }
      await account(d.card, ['card'])
      must(!(await reading(d.id)), 'This PDF has already been saved for review. Open the existing import.')
      const period = d.data.period
      if (period.close) {
        const staged = (await related<StatementImport>('statement-import', 'card', d.card)).filter((i) => !i.discarded)
        must(
          !staged.some((i) => i.data.period.close === period.close),
          'An import for this card and closing date already exists. Review it or discard it if unposted.',
        )
        must(
          !staged.some((i) => sameImportPeriod(i.data.period, period)),
          'An overlapping PDF is already saved for this card. Review it or discard it if unposted.',
        )
        const reviewed = activeStatementReviews(
          await related<StatementReconciliation>('statement-reconciliation', 'card', d.card),
          staged,
        )
        must(
          !reviewed.some((r) => sameImportPeriod(period, r.cycle)),
          'A reviewed source already covers this card cycle. Open it instead of staging a duplicate.',
        )
      }
      if (previous) put({ ...previous, discarded: { ...previous.discarded!, reusedBy: d.id } })
      put(d)
      break
    }
    case 'statement-import-discard': {
      validateStatementImportDiscardCommand(cmd)
      const d = await requireDoc<StatementImport>(cmd.importId, 'statement-import')
      must(!d.discarded && d.stagedOn <= cmd.day, 'Choose a currently staged import.')
      const review = await reading<StatementReconciliation>(reviewId(d.id))
      if (review) {
        const last = await r.recorded?.(review.operation)
        // Clearing a recorded manual link preserves its exact provenance.
        // Retain the more specific explanation for a detached source-created bill.
        const detachedProof = Boolean(review.provenLinks?.length && !review.bill && !review.decisions.length)
        const recordedProvenance =
          detachedProof && (await reviewCreatedBill(r, d.id, await related<Statement>('statement', 'card', d.card)))
        must(
          cmd.day >= review.updatedOn && canDiscardStatementReview(review, last),
          recordedProvenance
            ? 'A confirmed review that recorded a bill cannot be discarded.'
            : 'A confirmed review with row decisions, postings or a bill link cannot be discarded.',
        )
        // A source-created bill can still exist after detaching it and
        // re-confirming dates. Don't retire that source, even if the bill was
        // later withdrawn. Read only this card's recorded bill identities.
        must(
          !(await reviewCreatedBill(r, d.id, await related<Statement>('statement', 'card', d.card))),
          'A confirmed review that recorded a bill cannot be discarded.',
        )
      }
      put({ ...d, discarded: { day: cmd.day, operation: cmd.id } })
      break
    }
    case 'remove-budget': {
      must(!cmd.receipt, 'A budget has no receipt.')
      const budget = await reading(cmd.budget)
      must(budget?.type === 'budget', 'That budget is no longer here.')
      return { docs: [], removeDocs: [budget.id] }
    }
    case 'purchase': {
      const use = cmd.redemption ? await redeem(cmd.redemption.card, cmd.redemption.points, 'checkout') : undefined
      const gross = cmd.funding.length ? await funding(cmd.funding, [...liquidKinds, 'card', 'loan']) : 0
      must(
        use
          ? cmd.checkout !== undefined && money(cmd.checkout) === sum([gross, use.value])
          : gross > 0 && cmd.checkout === undefined,
        'Funding must equal checkout minus the exact reward discount; only a fully redeemed checkout can have no funding.',
      )
      await category(cmd.category)
      await project(cmd.project)
      must(cmd.shares.length <= 30, 'A purchase can have up to 30 friends.')
      unique(
        cmd.shares.map((s) => s.person),
        'Choose each person only once.',
      )
      await Promise.all(cmd.shares.map((s) => account(s.person, ['person'])))
      let occurrence: Entry['occurrence']
      const friends = sum(cmd.shares.map((s) => money(s.amount)))
      must(friends <= gross, 'Friend shares exceed the full purchase amount.')
      if (cmd.subscription) {
        const s = await requireDoc<Subscription>(cmd.subscription, 'subscription')
        must(
          cmd.pastRenewal || (s.status === 'active' && s.next === cmd.subscriptionDue),
          'That subscription occurrence is no longer pending.',
        )
        occurrence = await payDue(s, cmd.subscriptionDue)
      }
      if (cmd.holding) {
        const h = await requireDoc<Holding>(cmd.holding, 'holding')
        await account(h.account, ['insurance'])
        must(
          cmd.pastRenewal || (h.next && h.next === cmd.holdingDue),
          'This insurance premium occurrence is no longer pending.',
        )
        occurrence = await payDue(h, cmd.holdingDue)
      }
      e = recorded('purchase', gross, gross - friends)
      e.spend = e.own
      e.category = cmd.category
      e.project = cmd.project
      e.linked = cmd.subscription ?? cmd.holding
      e.shares = cmd.shares
      if (occurrence) e.occurrence = occurrence
      pay(e, cmd.funding)
      add(e, SPEND, e.own)
      if (cmd.nextCycle?.length) await postNextCycle(e, cmd.nextCycle)
      if (use) {
        e.rewardUse = use
        await rewardEntry(use, 'checkout', e)
      }
      for (const s of cmd.shares) add(e, s.person, s.amount)
      const q: Claim = {
        type: 'claim',
        id: cmd.id,
        total: gross,
        own: e.own,
        ownRefunded: 0,
        refunded: 0,
        cashback: 0,
        project: cmd.project,
        category: cmd.category,
        shares: cmd.shares.map((s) => ({ ...s, refunded: 0, settled: 0 })),
        funding: cmd.funding,
        plans: [],
        ...(use ? { rewardUse: use } : {}),
      }
      put(q)
      for (const s of q.shares) await addObligation(makeShare(q, s, cmd.day, cmd.label))
      break
    }
    case 'income': {
      must(!cmd.statementCredit, 'Only a confirmed issuer credit can be applied to a statement.')
      await account(cmd.account, liquidKinds)
      const n = money(cmd.amount)
      e = recorded('income', n)
      e.income = n
      add(e, cmd.account, n)
      add(e, INCOME, -n)
      break
    }
    case 'refund':
    case 'cashback': {
      await account(cmd.account, [...liquidKinds, 'card'])
      const n = money(cmd.amount)
      const q = cmd.purchase ? await requireDoc<Claim>(cmd.purchase, 'claim') : undefined
      e = recorded(cmd.type, n)
      e.linked = q?.id
      add(e, cmd.account, n)
      if (cmd.type === 'refund') {
        must(!cmd.statementCredit || was, 'This application is only for confirmed cashback or reward credits.')
        must(q && !q.reversed, 'A refund must link to an active original purchase.')
        const original = await r.entry(q.id)
        must(original && cmd.day >= original.day, 'A refund cannot precede the original purchase.')
        must(n <= q.total - q.refunded, 'This refund exceeds the unrefunded purchase amount.')
        const weights = [
          { id: '@own', weight: q.own - q.ownRefunded },
          ...q.shares.map((s) => ({ id: s.person, weight: s.amount - s.refunded })),
        ]
        let splits = allocate(n, weights)
        if (cmd.allocation) {
          const parts = cmd.allocation.shares
          unique(
            parts.map((s) => s.person),
            'Choose each refund owner only once.',
          )
          splits = new Map([
            ['@own', money(cmd.allocation.own, true)],
            ...parts.map((s) => [s.person, money(s.amount, true)] as [Id, number]),
          ])
          must(sum(splits.values()) === n, 'Refund ownership amounts must add up to the actual credit.')
          for (const [person, part] of splits)
            must(
              weights.some((w) => w.id === person && part <= w.weight),
              'A refund exceeds this owner’s remaining allocation.',
            )
        }
        e.own = splits.get('@own') ?? 0
        q.ownRefunded = sum([q.ownRefunded, e.own])
        q.refunded = sum([q.refunded, n])
        if (cmd.category && cmd.category !== q.category) await category(cmd.category)
        e.project = q.project
        e.category = cmd.category ?? q.category
        e.spend = -e.own
        e.refund = n
        add(e, SPEND, -e.own)
        for (const s of q.shares) {
          const part = splits.get(s.person) ?? 0
          if (part) {
            s.refunded = sum([s.refunded, part])
            add(e, s.person, -part)
            ;(e.shares ??= []).push({ person: s.person, amount: part })
            await refreshShare(q, s)
          }
        }
        put(q)
        await applyStatementCredit(cmd.account, n, cmd.statementCredit, e)
      } else {
        if (q) await creditClaim(q, n, cmd.day)
        e.cashback = n
        add(e, CASHBACK, -n)
        await applyStatementCredit(cmd.account, n, cmd.statementCredit, e)
      }
      break
    }
    case 'transfer': {
      const kinds = [...liquidKinds, ...holdingKinds]
      await Promise.all([account(cmd.from, kinds), account(cmd.to, kinds)])
      must(cmd.from !== cmd.to, 'Choose different source and destination accounts.')
      const n = money(cmd.amount)
      e = recorded('transfer', n)
      add(e, cmd.from, -n)
      add(e, cmd.to, n)
      break
    }
    case 'reconcile':
    case 'adjustment':
    case 'valuation': {
      const a = await account(cmd.account, cmd.type === 'valuation' ? holdingKinds : undefined)
      await issuerOnly(a.id)
      const before = await balanceAt(r, (await catalog()).months, a.id, cmd.day)
      const target = cmd.type === 'reconcile' ? cmd.reported : cmd.amount
      integer(target, LIMIT)
      const absolute = cmd.type === 'reconcile' || cmd.absolute
      if (absolute)
        must(
          a.balance === before,
          'Use an effective date at or after the account’s latest movement before entering an absolute balance.',
        )
      const change = absolute ? sum([target, -before]) : target
      if (absolute)
        put({
          type: 'reconciliation',
          mode: cmd.type === 'valuation' ? 'valuation' : 'reconciliation',
          id: cmd.id,
          account: a.id,
          day: cmd.day,
          reported: target,
          before,
          change,
          entry: change ? cmd.id : undefined,
          note: cmd.note ?? cmd.label,
        })
      if (!change) {
        must(cmd.type === 'reconcile' || absolute, 'Enter the signed change from the recorded balance.')
        break
      }
      integer(change, LIMIT)
      if (a.kind === 'person')
        await addObligation({
          type: 'obligation',
          id: 'adjustment:' + cmd.id,
          person: a.id,
          source: cmd.id,
          day: cmd.day,
          label: cmd.label,
          kind: 'adjustment',
          original: change,
          remaining: change,
        })
      e = recorded(cmd.type === 'valuation' ? 'valuation' : 'adjustment', Math.abs(change))
      add(e, a.id, change)
      add(e, EQUITY, -change)
      break
    }
    case 'statement': {
      const s = clone(cmd.statement)
      key(s.id)
      label(s.name)
      const card = await account(s.card, ['card'])
      must(
        validDay(s.start) <= validDay(s.close) && s.close <= validDay(s.due) && s.close <= today(),
        'Check the actual statement period and due date.',
      )
      money(s.total, true)
      money(s.minimum, true)
      must(s.minimum <= s.total, 'Minimum due cannot exceed total due.')
      must(typeof s.rounding === 'boolean', 'Choose whether issuer rounding is explicitly confirmed.')
      const old = await reading<Statement>(s.id)
      must(
        !old || (old.type === 'statement' && old.card === s.card),
        'A statement cannot move to another card. Withdraw it and add it to the right one.',
      )
      must(!old || live(old), 'This statement was withdrawn. Add a new one.')
      const recordedBills = await cardBills(s.card)
      must(
        s.closingDayNextBill === undefined || typeof s.closingDayNextBill === 'boolean',
        'Choose a valid closing-day rule.',
      )
      s.closingDayNextBill = old
        ? (old.closingDayNextBill ?? false)
        : (s.closingDayNextBill ?? closingRuleOn(card, recordedBills, s.close))
      must(
        !recordedBills.some((x) => x.id !== s.id && s.start <= x.close && x.start <= s.close),
        'This card statement overlaps an existing billing cycle or closing date.',
      )
      const moved = Boolean(old && (old.close !== s.close || old.start !== s.start))
      const span = [s.start, s.close, ...(old ? [old.start, old.close] : [])].sort()
      const near = old && !moved ? [] : await r.movements(s.card, span[0], span.at(-1)!)
      let creditApplied = old?.creditApplied ?? 0,
        minimumApplied = old?.minimumCreditApplied ?? 0,
        released = old?.released ?? []
      const counts = async (entry: Entry) =>
        entry.kind !== 'reversal' && !entry.voided && !(await reading<Reversed>('reversed:' + entry.id))
      const taken: ReleasedLink[] = []
      if (moved)
        for (const entry of near) {
          const link: ReleasedLink = { entry: entry.id }
          // A payment or credit dated before the new close is already inside the bill.
          if (entry.day < s.close && entry.statementCredit?.id === s.id) {
            creditApplied = sum([creditApplied, -direction(entry) * entry.statementCredit.amount])
            minimumApplied = sum([minimumApplied, -direction(entry) * (entry.statementCredit.minimum ?? 0)])
            link.statementCredit = entry.statementCredit
            delete entry.statementCredit
            touched.set(entry.id, entry)
          }
          if (entry.day < s.close && isPayment(entry)) {
            if (entry.statement === s.id) link.statement = true
            link.allocation = entry.statementAllocations?.find((a) => a.id === s.id)?.amount
            unlinkPayment(entry, s.id)
          }
          if (
            (entry.day < s.start || entry.day > s.close) &&
            canPostNextCycle(baseKind(entry)) &&
            entry.statement === s.id
          ) {
            link.statement = true
            await unlinkCharge(entry)
          }
          if ((link.statement || link.allocation !== undefined || link.statementCredit) && (await counts(entry)))
            taken.push(link)
        }
      must(
        creditApplied <= s.total && minimumApplied <= s.minimum,
        'The new amounts are lower than the issuer credits applied to this bill. Remove those credits from the bill first.',
      )
      if (moved) {
        // What an earlier change of dates took off comes back with the right date,
        // unless it was deleted, or linked to a bill again, in the meantime.
        const waiting: ReleasedLink[] = []
        for (const link of released) {
          const id = (await reading<Deletion>('deletion:' + link.entry))?.restored ?? link.entry
          const entry = touched.get(id) ?? near.find((x) => x.id === id) ?? (await r.entry(id))
          if (
            !entry ||
            !(await counts(entry)) ||
            entry.statementCredit ||
            (isPayment(entry) && entry.statementAllocations?.some((a) => a.id === s.id)) ||
            (canPostNextCycle(entry.kind) && entry.statement)
          )
            continue
          const credit = link.statementCredit
          if (
            credit &&
            entry.day >= s.close &&
            sum([creditApplied, credit.amount]) <= s.total &&
            sum([minimumApplied, credit.minimum ?? 0]) <= s.minimum
          ) {
            creditApplied = sum([creditApplied, credit.amount])
            minimumApplied = sum([minimumApplied, credit.minimum ?? 0])
            entry.statementCredit = credit
          } else if (isPayment(entry) && entry.day >= s.close) {
            if (link.statement) entry.statement ??= s.id
            if (link.allocation !== undefined)
              (entry.statementAllocations ??= []).push({ id: s.id, amount: link.allocation })
          } else if (
            canPostNextCycle(entry.kind) &&
            entry.day >= s.start &&
            entry.day <= s.close &&
            !entry.nextCycle?.includes(s.card)
          ) {
            entry.statement = s.id
            await setActualStatement(entry, s.id)
          } else {
            waiting.push({ ...link, entry: id })
            continue
          }
          touched.set(entry.id, entry)
        }
        released = [...waiting, ...taken]
        // A payment recorded after the bill closed keeps its side when the close
        // moves to its own day, also one that the bill had no need of.
        for (const x of near) {
          const entry = touched.get(x.id) ?? x
          if (
            entry.day !== s.close ||
            !isPayment(entry) ||
            entry.statement !== s.id ||
            entry.statementAllocations?.some((a) => a.id === s.id)
          )
            continue
          if ((await counts(entry)) && cardDelta(entry, s.card) > 0)
            (entry.statementAllocations ??= []).push({ id: s.id, amount: Math.min(cardDelta(entry, s.card), s.total) })
          else delete entry.statement
          touched.set(entry.id, entry)
        }
      }
      const totals =
        old && !moved
          ? {
              sameDayPayment: old.sameDayPayment ?? 0,
              sameDayCredit: old.sameDayCredit ?? 0,
              deferred: old.deferred ?? 0,
            }
          : billTotals(
              s,
              near.map((x) => touched.get(x.id) ?? x),
            )
      const balance = await balanceAt(r, (await catalog()).months, s.card, s.close)
      const after = sum((await paymentsTo(s.card, s.close)).filter(([day]) => day > s.close).map(([, n]) => n))
      const bills = new Map<string, Pick<Statement, 'id' | 'card' | 'start' | 'close' | 'withdrawn'>>(
        recordedBills.map((b) => [b.id, b]),
      )
      bills.set(s.id, s)
      const movedCharges = await movedIssuerCharges(r, s.card, bills, s.close, s.close)
      const { placement } = await sourcePlacements(r, s.card)
      const placed = await placedMovements(r, s.card, placement, s.start, s.close)
      const closingEntries = [
        ...new Map([...movedCharges, ...placed, ...near].map((e) => [e.id, touched.get(e.id) ?? e])).values(),
      ]
      const ledger = placedClosingLedger(balance, totals, s, closingEntries, bills, placement)
      const snapshot: Statement = {
        ...s,
        type: 'statement',
        recordedBy: cmd.id,
        ledger,
        paid: statementPaid(s.total, creditApplied, after, totals.sameDayPayment),
        roundingEntry: old?.roundingEntry,
        roundingDelta: old?.roundingDelta,
        sameDayPayment: totals.sameDayPayment || undefined,
        sameDayCredit: totals.sameDayCredit || undefined,
        deferred: totals.deferred || undefined,
        creditApplied: creditApplied || undefined,
        minimumCreditApplied: minimumApplied || undefined,
        released: released.length ? released : undefined,
      }
      if (old?.roundingDelta && old.close !== s.close) {
        // The earlier rounding belonged to the old closing date. Take it back; the
        // bill then shows whether the right date still needs one.
        undoRounding(old)
        if (old.close <= s.close) snapshot.ledger = sum([snapshot.ledger, old.roundingDelta])
        snapshot.roundingEntry = undefined
        snapshot.roundingDelta = undefined
        put(snapshot)
        break
      }
      // Confirm the *net* adjustment against the original unrounded closing
      // debt, never against an amount already rounded by a previous edit.
      const previous = old?.roundingDelta ?? 0,
        unrounded = sum([snapshot.ledger, previous])
      const diff = s.total - Math.max(0, -unrounded)
      const desired = s.rounding && Math.abs(diff) <= 100 && unrounded <= 0 ? diff : 0
      const change = desired - previous
      if (change) {
        e = recorded('statement-rounding', Math.abs(change))
        e.day = s.close
        delete e.time
        e.linked = s.id
        if (!desired) e.roundingUndo = true
        else if (previous) e.roundingRevision = true
        add(e, s.card, -change)
        add(e, EQUITY, change)
      }
      snapshot.ledger = sum([unrounded, -desired])
      snapshot.roundingEntry = desired ? (e?.id ?? old?.roundingEntry) : undefined
      snapshot.roundingDelta = desired || undefined
      put(snapshot)
      break
    }
    case 'statement-withdraw': {
      const s = await requireDoc<Statement>(cmd.statement, 'statement')
      await account(s.card, ['card'])
      must(live(s), 'This statement was already withdrawn.')
      must(cmd.day >= s.close, 'A statement cannot be withdrawn before it closed.')
      // An explicitly placed EMI can predate the recorded cycle when an earlier
      // cycle was never entered. The plan retains its actual issuer date and
      // bill identity; look up only those additional dates on this card.
      const earlier = new Set(
        (await related<Plan>('plan', 'debt', s.card)).flatMap((p) => [...earlierChargeDates(p, s.id, s.start)]),
      )
      const movements = await r.movements(s.card, s.start, today())
      for (const day of earlier) movements.push(...(await r.movements(s.card, day, day)))
      for (const entry of movements) {
        if (entry.statementCredit?.id === s.id) {
          delete entry.statementCredit
          touched.set(entry.id, entry)
        }
        if (isPayment(entry)) unlinkPayment(entry, s.id)
        else if (entry.statement === s.id) await unlinkCharge(entry)
      }
      if (s.roundingDelta) undoRounding(s)
      put({
        type: 'statement',
        id: s.id,
        name: s.name,
        card: s.card,
        start: s.start,
        close: s.close,
        due: s.due,
        total: s.total,
        minimum: s.minimum,
        ledger: s.ledger,
        rounding: false,
        paid: 0,
        closingDayNextBill: s.closingDayNextBill,
        withdrawn: cmd.day,
      })
      break
    }
    case 'bill-link': {
      must(!cmd.receipt, 'Linking a movement to a bill cannot attach a receipt.')
      const entry = touched.get(cmd.entry) ?? (await r.entry(key(cmd.entry)))
      must(
        entry &&
          entry.kind !== 'reversal' &&
          !(await reading<Reversed>('reversed:' + entry.id)) &&
          cmd.day >= entry.day,
        'Choose an active card movement.',
      )
      const previous: BillState = {
        ...(entry.statement ? { statement: entry.statement } : {}),
        ...(entry.statementCredit ? { statementCredit: entry.statementCredit } : {}),
        ...(entry.nextCycle ? { nextCycle: entry.nextCycle } : {}),
      }
      touched.set(entry.id, entry)
      if (cmd.nextCycle !== undefined) {
        must(
          cmd.statement === undefined && cmd.amount === undefined && cmd.minimum === undefined,
          'Move the charge first, then link it to its bill.',
        )
        await postNextCycle(entry, cmd.nextCycle)
      } else if (isPayment(entry)) await linkPayment(entry, cmd.statement)
      else if (canCreditBill(entry.kind)) {
        const card = entry.legs.find((l) => l.delta > 0 && !l.account.startsWith('@'))?.account
        must(card, 'This credit did not reach a card.')
        await account(card, ['card'])
        if (entry.statementCredit) {
          await releaseCredit(entry)
          delete entry.statementCredit
        }
        if (cmd.statement) {
          must(cmd.amount !== undefined, 'Enter the amount your bank took off this bill.')
          await applyStatementCredit(
            card,
            entry.amount,
            { id: cmd.statement, amount: cmd.amount, ...(cmd.minimum ? { minimum: cmd.minimum } : {}) },
            entry,
          )
          await repay(await requireDoc<Statement>(cmd.statement, 'statement'))
        }
      } else {
        must(
          ['emi-bill', 'emi-close'].includes(entry.kind),
          'A purchase follows its date. Move it to the next bill if your bank posted it there.',
        )
        await unlinkCharge(entry)
        if (cmd.statement) {
          const s = await requireDoc<Statement>(cmd.statement, 'statement'),
            card = (await requireDoc<Plan>(entry.linked!, 'plan')).debt
          must(
            live(s) && s.card === card && (await coversCharge(s, entry)),
            'Choose the bill that this charge was printed on.',
          )
          entry.statement = s.id
          await setActualStatement(entry, s.id)
        }
      }
      put({ type: 'bill-link', id: cmd.id, entry: entry.id, day: cmd.day, previous })
      break
    }
    case 'card-closing-preference': {
      const card = await account(cmd.card, ['card'])
      must(cmd.nextBill === undefined || typeof cmd.nextBill === 'boolean', 'Choose a valid closing-day rule.')
      if (cmd.nextBill === undefined) delete card.closingDayNextBill
      else card.closingDayNextBill = cmd.nextBill
      put(card)
      break
    }
    case 'statement-payment-allocation': {
      const entry = clone(await r.entry(key(cmd.entry)))
      must(
        entry &&
          isPayment(entry) &&
          entry.kind !== 'reversal' &&
          !entry.voided &&
          !(await reading<Reversed>('reversed:' + entry.id)) &&
          cmd.day >= entry.day,
        'Choose an active payment to this card.',
      )
      const target = await requireDoc<Statement>(cmd.bill, 'statement')
      must(
        live(target) &&
          paidCard(entry) === target.card &&
          target.close === entry.day &&
          cardDelta(entry, target.card) > 0,
        'Only a proven closing-day repayment can be allocated this way.',
      )
      const snapshot = (): BillState => ({
        ...(entry.statement ? { statement: entry.statement } : {}),
        ...(entry.statementAllocations?.length ? { statementAllocations: clone(entry.statementAllocations) } : {}),
      })
      const previous = snapshot()
      if (cmd.restore) {
        must(cmd.restore === true && cmd.prior, 'This payment allocation has no recorded prior state.')
        const audit = await requireDoc<BillLink>(cmd.prior, 'bill-link')
        must(
          audit.entry === entry.id &&
            audit.after &&
            audit.after.statement === target.id &&
            canonical(audit.after) === canonical(previous),
          'The payment has been allocated again since this import. Recheck the later settlement first.',
        )
        const had = Boolean(entry.statementAllocations?.some((a) => a.id === target.id)),
          want = Boolean(audit.previous.statementAllocations?.some((a) => a.id === target.id))
        if (had !== want) {
          const delta = (want ? 1 : -1) * cardDelta(entry, target.card)
          target.sameDayPayment = sum([target.sameDayPayment ?? 0, delta]) || undefined
          if (!target.closingDayNextBill || !inferredAfterClose(entry)) target.ledger = sum([target.ledger, -delta])
          await repay(target)
        }
        if (audit.previous.statement) entry.statement = audit.previous.statement
        else delete entry.statement
        if (audit.previous.statementAllocations?.length)
          entry.statementAllocations = clone(audit.previous.statementAllocations)
        else delete entry.statementAllocations
      } else {
        must(!cmd.prior, 'A new allocation cannot carry a prior undo record.')
        must(
          remainingBill(target) > 0 &&
            entry.statement !== target.id &&
            !entry.statementAllocations?.some((a) => a.id === target.id),
          'This closing bill no longer needs a new settlement.',
        )
        // Preserve every earlier cumulative allocation. Adding the closing
        // bill adjusts its settlement only; it is not another bank debit.
        const earlier = new Set((await cardBills(target.card)).filter((b) => b.close < target.close).map((b) => b.id))
        must(
          (!entry.statement || earlier.has(entry.statement)) &&
            !entry.statementAllocations?.some((a) => !earlier.has(a.id)),
          'The payment has a different confirmed settlement. Review it before changing this allocation.',
        )
        await linkPayment(entry, target.id)
      }
      touched.set(entry.id, entry)
      put({ type: 'bill-link', id: cmd.id, entry: entry.id, day: cmd.day, previous, after: snapshot() })
      break
    }
    case 'card-payment': {
      oneSide(cmd)
      const n = await funding(cmd.funding, [...liquidKinds, 'person'])
      await account(cmd.card, ['card'])
      e = recorded('card-payment', n)
      e.cardPaymentTo = cmd.card
      add(e, cmd.card, n)
      pay(e, cmd.funding)
      e.statement = cmd.statement
      const q = cmd.purchase ? await requireDoc<Claim>(cmd.purchase, 'claim') : undefined
      for (const f of cmd.funding) {
        const a = await account(f.account)
        if (a.kind !== 'person') continue
        const s = q?.shares.find((s) => s.person === a.id)
        must(
          q && s && q.funding.some((x) => x.account === cmd.card),
          'A friend-funded card payment must link their original card purchase.',
        )
        await settle(a.id, f.amount, true, undefined, q.id, e)
        ;(e.shares ??= []).push({ person: a.id, amount: f.amount })
        e.linked = q.id
        e.project = q.project
      }
      await allocateBill(cmd.card, cmd.statement, n, cmd.day, e, cmd.beforeClose)
      break
    }
    case 'reward-program': {
      await account(cmd.program.card, ['card'])
      const program = validateRewardProgram(clone(cmd.program))
      const old = await reading<RewardProgram>(program.id)
      must(!old || (old.type === 'reward-program' && old.card === program.card), 'Invalid reward program record.')
      put(program)
      break
    }
    case 'reward': {
      await account(cmd.card, ['card'])
      integer(cmd.points, REWARD_LIMIT)
      must(cmd.points !== 0, 'Enter a positive or negative points change.')
      if (cmd.kind !== undefined) {
        must(['earn', 'adjust', 'expire'].includes(cmd.kind), 'Choose a manual reward action.')
        must(
          cmd.kind === 'adjust' || (cmd.kind === 'earn' && cmd.points > 0) || (cmd.kind === 'expire' && cmd.points < 0),
          'Use a positive earn or negative expiry amount.',
        )
      }
      if (cmd.points < 0) checkRewardDebit(await rewardRows(cmd.card), cmd.day, -cmd.points)
      put({
        type: 'reward',
        id: cmd.id,
        card: cmd.card,
        date: cmd.day,
        points: cmd.points,
        note: cmd.label.trim(),
        ...(cmd.kind ? { kind: cmd.kind } : {}),
      })
      break
    }
    case 'reward-credit': {
      const use = await redeem(cmd.card, cmd.points, 'statement-credit')
      must(
        money(cmd.amount) === use.value,
        'Enter the confirmed issuer credit matching the configured conversion rate.',
      )
      e = recorded('reward-credit', use.value)
      e.rewardUse = use
      add(e, cmd.card, use.value)
      add(e, REWARD_CREDIT, -use.value)
      await applyStatementCredit(cmd.card, use.value, cmd.statementCredit, e)
      await rewardEntry(use, 'statement-credit', e)
      break
    }
    case 'cashback-expectation': {
      const q = await requireDoc<Claim>(cmd.purchase, 'claim'),
        original = await r.entry(q.id)
      must(
        original?.kind === 'purchase' && !q.reversed && cmd.day >= original.day,
        'Choose an active purchase for the expectation.',
      )
      if (cmd.rateBps !== undefined) {
        integer(cmd.rateBps, 10000)
        must(cmd.rateBps >= 0, 'Enter a rate from 0–100%.')
      }
      if (cmd.amount !== undefined) {
        money(cmd.amount, true)
        must(cmd.amount <= q.total, 'Expected cashback cannot exceed the net funded purchase.')
      }
      put({
        type: 'cashback-expectation',
        id: 'cashback-expectation:' + q.id,
        purchase: q.id,
        day: cmd.day,
        rateBps: cmd.rateBps,
        amount: cmd.amount,
      })
      break
    }
    case 'link-cashback': {
      must(!cmd.receipt, 'Linking an existing credit cannot attach a different receipt.')
      const q = await requireDoc<Claim>(cmd.purchase, 'claim'),
        credit = await r.entry(key(cmd.credit))
      must(
        credit?.kind === 'cashback' && !credit.voided && !credit.linked && cmd.day >= credit.day,
        'Choose an actual, previously unlinked cashback credit.',
      )
      await creditClaim(q, credit.amount, credit.day)
      put({ type: 'cashback-link', id: cmd.id, purchase: q.id, entry: credit.id, day: cmd.day })
      return { docs: [...docs.values()], entry: { ...credit, linked: q.id } }
    }
    case 'borrow':
    case 'lend':
    case 'settle-in':
    case 'settle-out': {
      const p = await account(cmd.person, ['person'])
      await account(cmd.account, liquidKinds)
      const n = money(cmd.amount)
      const incoming = cmd.type === 'settle-in' || cmd.type === 'borrow'
      e = recorded(cmd.type, n)
      e.person = p.id
      if (cmd.type === 'settle-in' || cmd.type === 'settle-out')
        await settle(p.id, n, incoming, cmd.obligation, cmd.purchase, e)
      else
        await addObligation({
          type: 'obligation',
          id: 'obligation:' + cmd.id,
          person: p.id,
          source: cmd.id,
          day: cmd.day,
          label: cmd.label,
          kind: cmd.type,
          original: incoming ? -n : n,
          remaining: incoming ? -n : n,
        })
      add(e, cmd.account, incoming ? n : -n)
      add(e, p.id, incoming ? -n : n)
      break
    }
    case 'loan-draw': {
      await account(cmd.loan, ['loan'])
      await account(cmd.account, liquidKinds)
      const n = money(cmd.amount)
      e = recorded('loan-draw', n)
      add(e, cmd.loan, -n)
      add(e, cmd.account, n)
      break
    }
    case 'loan-contribution': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan'),
        debt = await account(p.debt, ['loan'])
      must(!p.cardTerms && !p.cancelled && principalLeft(p) > 0, 'Choose a running non-card loan.')
      const a = await account(cmd.account, liquidKinds),
        n = money(cmd.amount),
        id = loanReserveId(p.id, a.id)
      const old = await reading<Reserve>(id)
      const earmarked = sum(
        (await related<Reserve>('reserve', 'account', a.id)).filter((x) => x.loanPlan).map((x) => x.amount),
      )
      must(
        a.balance >= earmarked,
        'Reconcile the receiving account; incoming contributions must remain fully reserved.',
      )
      must(
        !old || (old.type === 'reserve' && old.loanPlan === p.id && old.account === a.id),
        'Invalid loan contribution reserve.',
      )
      const outstanding = await r.list<Reserve>('reserve')
      const assigned = sum(outstanding.filter((x) => x.loanPlan === p.id).map((x) => x.amount))
      must(
        cmd.day >= (old?.lastLoanDay ?? '') && cmd.day >= (p.loanTerms?.asOf ?? p.loanTerms?.effective ?? ''),
        'Record contributions in actual chronological order, after the last loan update.',
      )
      must(
        sum([n, assigned]) <= principalLeft(p),
        'Contributions cannot exceed the principal still available to repay.',
      )
      const debtPlans = new Set((await related<Plan>('plan', 'debt', debt.id)).map((x) => x.id))
      must(
        sum([n, ...outstanding.filter((x) => x.loanPlan && debtPlans.has(x.loanPlan)).map((x) => x.amount)]) <=
          Math.max(0, -debt.balance),
        'Contributions cannot exceed the recorded outstanding loan.',
      )
      put({
        type: 'reserve',
        id,
        loanPlan: p.id,
        name: ('Loan contributions · ' + p.name).slice(0, 100),
        account: a.id,
        amount: sum([old?.amount ?? 0, n]),
        lastLoanDay: cmd.day,
      })
      e = recorded('loan-contribution', n, 0)
      e.linked = p.id
      e.loanReserve = { id, amount: n }
      add(e, a.id, n)
      add(e, EQUITY, -n)
      break
    }
    case 'loan-revise': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan'),
        debt = await account(p.debt, ['loan'])
      must(!p.cardTerms && !p.noCost && principalLeft(p) > 0, 'Choose an active regular loan.')
      must(
        cmd.terms.effective === cmd.day &&
          (!cmd.terms.asOf || cmd.terms.asOf === cmd.day) &&
          (!p.loanTerms || cmd.day >= (p.loanTerms.asOf ?? p.loanTerms.effective)),
        'Rate changes must be recorded chronologically.',
      )
      must(principalLeft(p) <= Math.max(0, -debt.balance), 'Reconcile the loan balance before revising the forecast.')
      put({
        type: 'schedule-revision',
        id: cmd.id,
        plan: p.id,
        day: cmd.day,
        previous: clone(p.installments),
        previousLoanTerms: p.loanTerms,
      })
      reviseLoan(
        p,
        { ...cmd.terms, asOf: cmd.day, anchorDay: loanDueDay(p, cmd.terms.first) },
        principalLeft(p),
        cmd.id,
      )
      put(p)
      break
    }
    case 'plan': {
      const p = clone(cmd.plan)
      const debt = await account(p.debt, ['card', 'loan'])
      await issuerOnly(p.debt)
      must(!p.loanTerms, 'Create the original plan before configuring a loan forecast.')
      must(p.type === 'plan' && !(await reading(p.id)), 'This repayment plan already exists.')
      key(p.id)
      label(p.name)
      await project(p.project)
      if (p.person) await account(p.person, ['person'])
      must(
        p.adopted === undefined && (p.issuerLoan === undefined || (cmd.issuerImport === true && p.cardTerms)),
        'Issuer loan identity must come from a confirmed source.',
      )
      if (p.issuerLoan) label(p.issuerLoan, 240)
      must(p.certainty === 'exact' || p.certainty === 'estimated', 'Label this schedule as exact or estimated.')
      must(typeof p.noCost === 'boolean', 'Choose whether this is a no-cost EMI.')
      must(p.installments.length > 0 && p.installments.length <= 360, 'Choose between 1 and 360 instalments.')
      unique(
        p.installments.map((x) => key(x.id)),
        'Installment identifiers must be unique.',
      )
      let previous = ''
      for (const i of p.installments) {
        must(validDay(i.due) >= previous, 'Put the schedule in date order.')
        previous = i.due
        money(i.principal, true)
        money(i.interest, true)
        money(i.fee, true)
        money(sum([i.principal, i.interest, i.fee]))
        must(
          i.paidPrincipal === 0 && i.paidInterest === 0 && i.paidFee === 0,
          'Record actual payments after saving the schedule.',
        )
      }
      const principal = money(sum(p.installments.map((i) => i.principal)))
      const interest = sum(p.installments.map((i) => i.interest))
      money(p.subsidy, true)
      must(p.cardTerms || !p.noCost || p.subsidy >= interest, 'Enter the interest offset for a no-cost EMI.')
      if (p.cardTerms) {
        const t = p.cardTerms
        validateTerms(t)
        must(debt.kind === 'card' && p.purchase, 'Card statement mode must link the original card purchase.')
        must(
          !p.emiAccount && !p.closed && !p.offsetNet && !p.offsetPosted && !p.converted && !p.cancelled,
          'Do not set posting state on a new quote.',
        )
        must(
          t.booked === principal && t.booking <= p.installments[0].due,
          'The statement schedule principal must equal booked principal.',
        )
        if (t.offer === 'upfront')
          must(
            sum([t.booked, t.offset, t.down]) === t.checkout,
            'The checkout amount must match booked principal, down payment and upfront offset.',
          )
        if (t.offer === 'zero') must(interest === 0, 'True 0% rows cannot contain interest.')
        for (const i of p.installments) {
          money(i.interestGst ?? 0, true)
          money(i.feeGst ?? 0, true)
          must(!i.actual, 'Enter posted rows only after converting.')
        }
      }
      if (p.purchase) {
        const q = await requireDoc<Claim>(p.purchase, 'claim')
        must(!q.reversed, 'This purchase was corrected or deleted. Link the plan to the active purchase instead.')
        const financed = sum(q.funding.filter((x) => x.account === p.debt).map((x) => x.amount))
        const plans = await Promise.all(q.plans.map((id) => requireDoc<Plan>(id, 'plan')))
        const allocated = sum(
          plans.filter((x) => x.debt === p.debt).flatMap((x) => x.installments.map((i) => i.principal)),
        )
        must(sum([principal, allocated]) <= financed, 'That debt source did not fund enough of this purchase.')
        if (p.cardTerms) {
          const t = p.cardTerms
          must(
            q.total === t.checkout - (t.offer === 'upfront' ? t.offset : 0),
            'The linked purchase must record the net checkout price for upfront offers, or the full posted checkout for other offers.',
          )
        }
        q.plans.push(p.id)
        put(q)
        if (!p.project) p.project = q.project
      } else {
        const existing = await r.list<Plan>('plan')
        const assigned = sum(
          existing
            .filter((x) => x.debt === debt.id && !x.cancelled)
            .flatMap((x) => x.installments.map((i) => i.principal - i.paidPrincipal)),
        )
        must(
          sum([principal, assigned]) <= Math.max(0, -debt.balance),
          'Record the debt draw first, or reduce principal already linked to a plan.',
        )
      }
      put(p)
      break
    }
    case 'plan-cancel': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan')
      must(!p.cancelled, 'This plan was already cancelled.')
      must(
        !p.emiAccount &&
          !p.closed &&
          !p.offsetNet &&
          !p.offsetPosted &&
          !p.loanTerms &&
          p.installments.every((i) => !i.actual && !i.paidPrincipal && !i.paidInterest && !i.paidFee),
        'This plan already has real postings, so it cannot be cancelled. Update its remaining schedule instead.',
      )
      must(
        !(await r.list<Reserve>('reserve')).some((x) => x.loanPlan === p.id && x.amount > 0),
        'Use the contributions set aside for this plan before cancelling it.',
      )
      if (p.purchase) {
        const q = await requireDoc<Claim>(p.purchase, 'claim')
        q.plans = q.plans.filter((id) => id !== p.id)
        put(q)
      }
      p.cancelled = cmd.day
      put(p)
      break
    }
    case 'emi-payment': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan')
      must(!p.cancelled, 'This plan was cancelled.')
      must(!p.cardTerms, 'Use actual issuer statement postings and a separate card payment for this plan.')
      const a = await account(p.debt, ['loan', 'card'])
      oneSide(cmd)
      if (cmd.loanActual) {
        const t = p.loanTerms,
          x = cmd.loanActual
        must(
          t && a.kind === 'loan' && !p.cardTerms && !cmd.statement,
          'Configure the loan forecast before recording a lender payment.',
        )
        must(
          cmd.day >= (t.asOf ?? t.effective) && cmd.installment === cmd.id + ':actual',
          'Record payments chronologically with a unique actual row.',
        )
        must(validDay(x.next) > cmd.day, 'Choose the next forecast due date after this actual payment.')
        const principal = money(x.principal, true),
          interest = money(x.interest, true),
          fee = money(x.fee, true),
          reserved = money(x.reserve, true)
        const n = await funding(cmd.funding, liquidKinds)
        must(n === sum([principal, interest, fee]), 'Funding must match actual principal, interest and fees.')
        must(
          principal <= principalLeft(p) && principal <= Math.max(0, -a.balance),
          'Principal exceeds remaining loan balance.',
        )
        must(reserved <= principal, 'Contributions can fund only the recorded principal payment.')
        let reserve: Reserve | undefined
        if (reserved) {
          must(cmd.funding.length === 1, 'Choose the contribution’s bank account as a single funding source.')
          reserve = await requireDoc<Reserve>(loanReserveId(p.id, cmd.funding[0].account), 'reserve')
          must(
            reserve.loanPlan === p.id && reserve.amount >= reserved,
            'Not enough earmarked contributions in this account.',
          )
          must(cmd.day >= (reserve.lastLoanDay ?? ''), 'The actual payment cannot precede its contribution receipt.')
          reserve.amount -= reserved
          reserve.lastLoanDay = cmd.day
          put(reserve)
        }
        put({
          type: 'schedule-revision',
          id: 'loan-revision:' + cmd.id,
          plan: p.id,
          day: cmd.day,
          previous: clone(p.installments),
          previousLoanTerms: t,
        })
        const remaining = principalLeft(p) - principal,
          months = remainingMonths(p, x.next)
        const allReserved = await r.list<Reserve>('reserve')
        must(
          sum(allReserved.filter((x) => x.loanPlan === p.id).map((x) => x.amount)) - reserved <= remaining,
          'Apply earmarked loan contributions before reducing the loan below their remaining balance.',
        )
        p.installments.push({
          id: cmd.installment,
          due: cmd.day,
          principal,
          interest,
          fee,
          paidPrincipal: principal,
          paidInterest: interest,
          paidFee: fee,
        })
        reviseLoan(
          p,
          { ...t, asOf: cmd.day, first: x.next, months, anchorDay: loanDueDay(p, x.next) },
          remaining,
          cmd.id,
        )
        put(p)
        e = recorded('emi-payment', n, n - reserved)
        e.linked = p.id
        e.installment = cmd.installment
        e.project = p.project
        e.cardPaymentTo = a.id
        if (reserve) e.loanReserve = { id: reserve.id, amount: reserved }
        e.spend = sum([interest, fee])
        e.category = 'fees'
        pay(e, cmd.funding)
        add(e, p.debt, principal)
        add(e, SPEND, e.spend)
        break
      }
      must(!p.loanTerms, 'Record lender-confirmed amounts through the loan payment form.')
      const row = p.installments.find((x) => x.id === cmd.installment)
      must(row, 'That installment is not part of this plan.')
      const n = await funding(cmd.funding, [...liquidKinds, 'person'])
      const friends: { person: Id; amount: number }[] = []
      for (const f of cmd.funding) {
        const a = await account(f.account)
        if (a.kind === 'person') {
          friends.push({ person: a.id, amount: f.amount })
        }
      }
      must(n <= installmentDue(row), 'The payment exceeds this installment’s remaining amount.')
      const fee = Math.min(row.fee - row.paidFee, n)
      const interest = Math.min(row.interest - row.paidInterest, n - fee)
      const principal = n - fee - interest
      must(
        principal <= Math.max(0, -a.balance),
        'Principal exceeds the current recorded debt. Check for a payment already recorded.',
      )
      if (a.kind === 'loan') {
        const reserved = sum((await r.list<Reserve>('reserve')).filter((x) => x.loanPlan === p.id).map((x) => x.amount))
        must(
          reserved <= principalLeft(p) - principal,
          'Configure the loan forecast and apply the earmarked contributions before reducing the principal below the reserved amount.',
        )
      }
      row.paidFee = sum([row.paidFee, fee])
      row.paidInterest = sum([row.paidInterest, interest])
      row.paidPrincipal = sum([row.paidPrincipal, principal])
      put(p)
      e = recorded('emi-payment', n, n - sum(friends.map((f) => f.amount)))
      e.linked = p.id
      e.installment = row.id
      e.cardPaymentTo = a.id
      e.project = p.project
      e.shares = friends
      e.statement = cmd.statement
      for (const f of friends) await settle(f.person, f.amount, true, undefined, p.purchase, e)
      e.linked = p.id
      e.spend = fee + interest
      e.category = 'fees'
      pay(e, cmd.funding)
      add(e, p.debt, principal)
      add(e, SPEND, fee + interest)
      if (a.kind === 'card') await allocateBill(a.id, cmd.statement, principal, cmd.day, e, cmd.beforeClose)
      else must(!cmd.statement && !cmd.beforeClose, 'Only card EMIs can link to a card statement.')
      break
    }
    case 'emi-adopt': {
      const p = clone(cmd.plan),
        t = p.cardTerms
      key(p.id)
      label(p.name)
      const source = await requireDoc<StatementImport>(cmd.source, 'statement-import')
      must(
        t && p.type === 'plan' && !source.discarded && source.card === p.debt && !(await reading(p.id)),
        'Confirm this issuer loan against a new plan on the source card.',
      )
      await account(p.debt, ['card'])
      validateTerms(t)
      must(
        (p.certainty === 'estimated' || p.certainty === 'exact') &&
          typeof p.noCost === 'boolean' &&
          !p.purchase &&
          !p.emiAccount &&
          !p.closed &&
          !p.closeBill &&
          !p.converted &&
          !p.cancelled &&
          !p.adopted &&
          !p.loanTerms &&
          !p.offsetNet &&
          !p.offsetPosted &&
          !p.project &&
          !p.person,
        'An opening EMI must be a new schedule without prior postings.',
      )
      money(p.subsidy, true)
      money(t.booked)
      must(
        Number.isSafeInteger(cmd.first) &&
          Number.isSafeInteger(cmd.total) &&
          cmd.first >= 1 &&
          cmd.first <= cmd.total &&
          cmd.total <= 360 &&
          p.installments.length === cmd.total - cmd.first + 1,
        'The opening schedule must cover the confirmed remaining installments only.',
      )
      let last = t.booking
      for (const i of p.installments) {
        must(
          validDay(i.due) >= last && !i.actual && !i.prior && !i.paidPrincipal && !i.paidInterest && !i.paidFee,
          'Choose a dated, unposted opening schedule.',
        )
        last = i.due
        for (const x of [i.principal, i.interest, i.fee, i.interestGst ?? 0, i.feeGst ?? 0]) money(x, true)
      }
      unique(
        p.installments.map((i) => key(i.id)),
        'Installment identifiers must be unique.',
      )
      must(
        sum(p.installments.map((i) => i.principal)) === t.booked && cmd.day >= t.booking,
        'The opening principal must equal the amount still owed before that installment.',
      )
      if (p.issuerLoan) {
        label(p.issuerLoan, 240)
        must(
          !(await related<Plan>('plan', 'debt', p.debt)).some((x) => !x.cancelled && x.issuerLoan === p.issuerLoan),
          'That issuer loan already has a plan.',
        )
      }
      const id = 'emi:' + p.id
      must(!(await reading(id)), 'That issuer principal account already exists.')
      p.emiAccount = id
      p.converted = cmd.day
      p.adopted = { source: source.id, first: cmd.first, total: cmd.total, opening: cmd.id }
      put(p)
      put({
        type: 'account',
        id,
        name: (p.name + ' · unbilled').slice(0, 100),
        kind: 'loan',
        balance: 0,
        institution: 'Card EMI • unbilled principal',
      })
      e = recorded('emi-adopt', t.booked, 0)
      e.linked = p.id
      add(e, id, -t.booked)
      add(e, EQUITY, t.booked)
      break
    }
    case 'emi-tax': {
      const { card } = cmd
      await account(card, ['card'])
      const amount = money(cmd.amount)
      must(
        cmd.issuerImport === true && Boolean(cmd.plan) === Boolean(cmd.installment),
        'Choose an exact earlier billed installment or record the issuer tax by itself.',
      )
      if (cmd.reference !== undefined) label(cmd.reference, 160)
      let plan: Plan | undefined
      if (cmd.plan) {
        plan = await requireDoc<Plan>(cmd.plan, 'plan')
        const row = plan.installments.find((i) => i.id === cmd.installment),
          actual = row?.actual
        must(
          plan.debt === card &&
            !plan.cancelled &&
            actual &&
            !actual.laterTax &&
            !actual.interestGst &&
            actual.interest > 0 &&
            cmd.day >= (actual.issuerDay ?? actual.day) &&
            amount === taxOn(actual.interest, 1800),
          'This tax must match unique, previously billed installment interest that has not already been taxed.',
        )
        actual.laterTax = { entry: cmd.id, day: cmd.day, amount }
        put(plan)
      }
      e = recorded('emi-tax', amount)
      e.linked = plan?.id
      e.installment = cmd.installment
      e.project = plan?.project
      e.spend = amount
      e.category = 'fees'
      add(e, card, -amount)
      add(e, SPEND, amount)
      break
    }
    case 'emi-convert': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan'),
        t = p.cardTerms
      must(
        t && p.purchase && !p.emiAccount && !p.closed && !p.cancelled,
        'This card plan is not eligible for another conversion.',
      )
      await account(p.debt, ['card'])
      const source = await r.entry(p.purchase)
      must(
        source && cmd.day >= source.day && cmd.day >= t.booking,
        'The posted conversion cannot precede the purchase or booking.',
      )
      const id = 'emi:' + p.id,
        preexisting = await reading<Account>(id)
      must(
        !preexisting ||
          (preexisting.type === 'account' &&
            preexisting.kind === 'loan' &&
            preexisting.balance === 0 &&
            preexisting.institution === 'Card EMI • unbilled principal'),
        'The issuer liability account is already in use.',
      )
      p.emiAccount = id
      p.converted = cmd.day
      put(p)
      put({
        type: 'account',
        id,
        name: (p.name + ' · unbilled').slice(0, 100),
        kind: 'loan',
        balance: 0,
        institution: 'Card EMI • unbilled principal',
      })
      e = recorded('emi-convert', t.booked)
      e.linked = p.id
      e.project = p.project
      add(e, p.debt, t.booked)
      add(e, id, -t.booked)
      break
    }
    case 'emi-bill':
    case 'emi-close': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan')
      must(p.cardTerms && p.emiAccount && !p.closed, 'Confirm the issuer conversion before recording billed principal.')
      const actual = clone(cmd.actual),
        unbilled = await account(p.emiAccount, ['loan'])
      const card = await account(p.debt, ['card'])
      must(
        validDay(actual.day) === cmd.day && cmd.day >= p.cardTerms.booking && !actual.laterTax && !actual.issuerDay,
        'Choose the actual issuer posting date and only the amounts billed on this line.',
      )
      const converted = await convertedOn(p)
      must(
        cmd.day >= converted,
        'Your bank converted this purchase on ' +
          dateName(converted, true) +
          ', so an instalment cannot be posted before that date.',
      )
      const bills = await cardBills(card.id)
      const onClose = bills.some((s) => s.close === cmd.day)
      const nominal =
        card.cycleDay !== undefined &&
        !bills.some((s) => s.start <= cmd.day && cmd.day <= s.close) &&
        Number(cmd.day.slice(-2)) === Math.min(card.cycleDay, Number(monthEnd(cmd.day.slice(0, 7)).slice(-2)))
      if (
        cmd.type === 'emi-bill' &&
        !cmd.issuerImport &&
        cmd.day > converted &&
        (onClose || nominal) &&
        closingRuleOn(card, bills, cmd.day)
      ) {
        actual.issuerDay = cmd.day
        actual.day = addDays(cmd.day, -1)
      }
      for (const n of [actual.principal, actual.interest, actual.interestGst, actual.fee, actual.feeGst]) money(n, true)
      integer(actual.adjustment, 100)
      money(billTotal(actual), true)
      const remaining = Math.max(0, -unbilled.balance)
      must(actual.principal <= remaining, 'Billed principal exceeds the remaining unbilled principal.')
      if (actual.remaining !== undefined)
        must(
          money(actual.remaining, true) === remaining - actual.principal,
          'The reported remaining principal does not match this posting.',
        )
      if (actual.statement) {
        const s = await requireDoc<Statement>(actual.statement, 'statement')
        must(
          live(s) && s.card === p.debt && cmd.day >= s.start && cmd.day <= s.close,
          'Choose the issuer statement covering the actual closing date.',
        )
      }
      if (cmd.type === 'emi-close') {
        must(actual.principal === remaining, 'An issuer closure must account for all remaining principal.')
        p.closed = cmd.day
        p.closeBill = actual
      } else {
        const row = p.installments.find((i) => i.id === cmd.installment)
        must(row && !row.actual, 'That installment is already posted or does not exist.')
        const previous = clone(p.installments),
          previousStaleQuote = p.staleQuote ? true : undefined,
          previousIssuerLoan = p.issuerLoan
        if (cmd.issuerLoan !== undefined) {
          must(
            cmd.issuerImport === true && (!p.issuerLoan || p.issuerLoan === cmd.issuerLoan),
            'That installment belongs to a different issuer loan.',
          )
          label(cmd.issuerLoan, 240)
          must(
            !(await related<Plan>('plan', 'debt', p.debt)).some(
              (x) => x.id !== p.id && !x.cancelled && x.issuerLoan === cmd.issuerLoan,
            ),
            'That issuer loan already has a plan.',
          )
          p.issuerLoan = cmd.issuerLoan
        }
        row.actual = actual
        reconcileForecast(p, actual.day, cmd.id)
        if (cmd.issuerImport)
          put({
            type: 'schedule-revision',
            id: 'issuer-schedule:' + cmd.id,
            plan: p.id,
            day: actual.day,
            previous,
            previousStaleQuote,
            after: clone(p.installments),
            afterStaleQuote: p.staleQuote ? true : undefined,
            previousIssuerLoan,
            afterIssuerLoan: p.issuerLoan,
          })
      }
      const cost = financeCost(actual)
      must(billTotal(actual) > 0, 'Enter an actual non-zero billing or closure.')
      put(p)
      e = recorded(cmd.type, billTotal(actual))
      e.linked = p.id
      e.installment = cmd.type === 'emi-bill' ? cmd.installment : undefined
      e.project = p.project
      e.statement = actual.statement
      e.spend = cost
      e.category = 'fees'
      e.day = actual.day
      if (actual.issuerDay) e.issuerDay = actual.issuerDay
      add(e, p.emiAccount, actual.principal)
      add(e, p.debt, -billTotal(actual))
      add(e, SPEND, cost)
      break
    }
    case 'emi-offset': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan')
      must(
        p.cardTerms?.offer === 'cashback' && p.purchase && !p.cancelled,
        'Only a separately posted cashback offer can record this adjustment.',
      )
      await account(cmd.account, [...liquidKinds, 'card'])
      const n = money(cmd.amount),
        delta = cmd.clawback ? -n : n
      const net = sum([p.offsetNet ?? 0, delta])
      must(net >= 0, 'A clawback cannot exceed the cashback actually received.')
      const q = await requireDoc<Claim>(p.purchase, 'claim')
      q.cashback = sum([q.cashback, delta])
      must(q.cashback >= 0 && q.cashback <= q.total, 'This linked cashback exceeds the purchase or posted credit.')
      p.offsetNet = net
      p.offsetPosted = cmd.day
      put(p)
      put(q)
      e = recorded('emi-offset', n)
      e.linked = p.id
      e.cashback = delta
      add(e, cmd.account, delta)
      add(e, CASHBACK, -delta)
      break
    }
    case 'amend': {
      must(!cmd.receipt, 'Attachments cannot be changed from this form.')
      const existing = await r.entry(key(cmd.entry))
      must(existing, 'That entry could not be found.')
      const c = await catalog()
      const { label: oldLabel, note, merchant, tags, time } = existing
      put({
        type: 'amendment',
        id: cmd.id,
        entry: existing.id,
        day: cmd.day,
        previous: { label: oldLabel, note, merchant, tags, time },
      })
      const updated = {
        ...existing,
        ...(cmd.time !== undefined
          ? { time: cmd.time, ...(cmd.time !== existing.time ? { timeFilled: undefined } : {}) }
          : {}),
        label: cmd.label.trim(),
        note: cmd.note?.trim(),
        merchant: cmd.merchant?.trim(),
        tags: [...new Set(cmd.tags ?? [])],
      }
      if (updated.merchant && !c.merchants.includes(updated.merchant)) {
        c.merchants = [...c.merchants, updated.merchant].slice(-1000)
        put(c)
      }
      if (updated.tags.some((t) => !c.tags.includes(t))) {
        c.tags = [...new Set([...c.tags, ...updated.tags])].slice(-150)
        put(c)
      }
      return { docs: [...docs.values()], entry: updated }
    }
    case 'reversal': {
      const original = await r.entry(key(cmd.entry))
      const owned = cmd.statementUndo ? await reading<StatementReconciliation>(reviewId(cmd.statementUndo)) : undefined
      must(
        original &&
          (undoable.has(original.kind) || (cmd.statementUndo && statementEmiUndoKinds.includes(original.kind))),
        'Record a linked issuer or repayment correction instead of reversing this dependent posting.',
      )
      if (cmd.statementUndo) {
        must(owned?.type === 'statement-reconciliation', 'This statement undo has no originating review.')
        const ids = [
          ...owned.origins.map((x) => x.entry),
          ...('relatedEntries' in owned && Array.isArray(owned.relatedEntries) ? owned.relatedEntries : []),
          ...('ownedEntries' in owned && Array.isArray(owned.ownedEntries) ? owned.ownedEntries : []),
        ]
        let owns = ids.includes(original.id)
        for (const id of ids) if (!owns) owns = (await sourceLineage(r, id)) === original.id
        must(owns, 'This statement undo does not own the selected posting.')
      } else must(!cmd.keepQuote, 'A quote can be restored only while undoing a statement import.')
      const marker = 'reversed:' + cmd.entry
      must(!(await reading<Reversed>(marker)), 'This entry has already been reversed.')
      must(cmd.day >= original.day, 'The reversal cannot precede the original.')
      // On its own date, the entry is taken back as if it had never been made.
      const undo = cmd.day === original.day
      must(
        undo || ['purchase', 'transfer', 'income', 'adjustment', 'valuation'].includes(original.kind),
        'This entry can only be taken back on its own date. Delete it instead.',
      )
      e = recorded('reversal', original.amount, original.own)
      e.linked = original.id
      e.reversalKind = original.kind
      if (cmd.how === 'deleted') e.hidden = true
      if (cmd.statementUndo) must(undo, 'A statement reversal must be dated to the original journal posting.')
      if (original.kind === 'emi-tax' && original.linked) {
        const plan = await requireDoc<Plan>(original.linked, 'plan'),
          actual = plan.installments.find((i) => i.id === original.installment)?.actual
        must(actual?.laterTax?.entry === original.id, 'A later installment change depends on this tax.')
        delete actual.laterTax
        put(plan)
      }
      if (original.kind === 'emi-bill') {
        const plan = await requireDoc<Plan>(original.linked!, 'plan')
        const audit = await requireDoc<ScheduleRevision>('issuer-schedule:' + original.id, 'schedule-revision')
        const current = plan.installments.find((i) => i.id === original.installment)?.actual
        const amounts = (rows: Plan['installments']) =>
          rows.map((i) => ({ ...i, actual: i.actual ? { ...i.actual, statement: undefined } : undefined }))
        must(
          !plan.closed &&
            audit.plan === plan.id &&
            current &&
            !current.laterTax &&
            audit.after &&
            canonical(amounts(audit.after)) === canonical(amounts(plan.installments)) &&
            Boolean(audit.afterStaleQuote) === Boolean(plan.staleQuote) &&
            audit.afterIssuerLoan === plan.issuerLoan,
          'A later installment, fee, tax or schedule update depends on this installment. Undo that effect first.',
        )
        const now = new Map(plan.installments.map((i) => [i.id, i.actual?.statement]))
        plan.installments = clone(audit.previous)
        for (const i of plan.installments) if (i.actual) i.actual.statement = now.get(i.id)
        if (audit.previousStaleQuote) plan.staleQuote = true
        else delete plan.staleQuote
        if (audit.previousIssuerLoan) plan.issuerLoan = audit.previousIssuerLoan
        else delete plan.issuerLoan
        put(plan)
      }
      if (original.kind === 'emi-adopt' || original.kind === 'emi-convert') {
        const plan = await requireDoc<Plan>(original.linked!, 'plan')
        must(
          !plan.closed &&
            !plan.cancelled &&
            !plan.offsetNet &&
            !plan.offsetPosted &&
            plan.installments.every((i) => !i.actual && !i.paidPrincipal && !i.paidInterest && !i.paidFee) &&
            Boolean(plan.adopted) === (original.kind === 'emi-adopt') &&
            plan.emiAccount &&
            plan.converted === original.day,
          'A later payment or change depends on this EMI. Undo that effect first.',
        )
        const unbilled = await account(plan.emiAccount, ['loan'])
        must(unbilled.balance === -original.amount, 'The issuer opening balance has later movements.')
        if (cmd.keepQuote)
          must(original.kind === 'emi-convert' && plan.purchase, 'Only an existing conversion quote can be restored.')
        else {
          if (plan.purchase) {
            const claim = await requireDoc<Claim>(plan.purchase, 'claim')
            claim.plans = claim.plans.filter((id) => id !== plan.id)
            put(claim)
          }
          plan.cancelled = cmd.day
        }
        // Closed books keep the zeroed backing account for audit, and a restored
        // pre-existing quote may reuse precisely that account on conversion.
        delete plan.emiAccount
        delete plan.converted
        delete plan.adopted
        put(plan)
      }
      if (original.kind === 'purchase') {
        const q = await requireDoc<Claim>(original.id, 'claim')
        must(
          !q.reversed && !q.refunded && !q.cashback && !q.plans.length && q.shares.every((s) => !s.settled),
          'Other entries depend on this purchase. Delete its refund, cashback or reimbursement, or cancel its EMI quote, then try again.',
        )
        const expectation = await reading<import('./model').CashbackExpectation>('cashback-expectation:' + q.id)
        must(
          expectation?.rateBps === undefined && expectation?.amount === undefined,
          'Clear the purchase’s cashback expectation before reversing its posting.',
        )
        q.reversed = true
        put(q)
        for (const s of q.shares) await refreshShare(q, s)
        if (original.linked) {
          must(undo, 'Take back a renewal or premium on its own date.')
          await rewindRenewal(original, e)
        }
      }
      if (original.kind === 'refund') {
        const q = await requireDoc<Claim>(original.linked!, 'claim')
        q.refunded = sum([q.refunded, -original.amount])
        q.ownRefunded = sum([q.ownRefunded, -original.own])
        for (const part of original.shares ?? []) {
          const share = q.shares.find((s) => s.person === part.person)
          must(share, 'This refund share is unavailable.')
          share.refunded = sum([share.refunded, -part.amount])
        }
        put(q)
        for (const share of q.shares) await refreshShare(q, share)
        e.refund = -original.refund
      }
      if (original.kind === 'cashback') {
        if (original.linked) {
          const q = await requireDoc<Claim>(original.linked, 'claim')
          q.cashback = sum([q.cashback, -original.amount])
          must(q.cashback >= 0, 'Take back the later cashback clawback first.')
          put(q)
        }
        e.cashback = -original.cashback
      }
      if (original.kind === 'lend' || original.kind === 'borrow') {
        const o = await requireDoc<Obligation>('obligation:' + original.id, 'obligation')
        must(o.original === o.remaining, 'Part of this was already repaid. Delete that repayment first.')
        await addObligation({ ...o, remaining: 0 })
        e.person = original.person
      }
      if (['settle-in', 'settle-out', 'card-payment'].includes(original.kind)) {
        must(
          original.allocations?.length || (!original.shares?.length && original.kind === 'card-payment'),
          'This older entry has no record of which debts it settled, so it cannot be taken back.',
        )
        for (const a of original.allocations ?? []) {
          const o = await requireDoc<Obligation>(a.obligation, 'obligation')
          if (o.purchase) {
            const q = await requireDoc<Claim>(o.purchase, 'claim'),
              share = q.shares.find((s) => s.person === o.person)
            must(share && !q.reversed, 'This purchase share is unavailable.')
            share.settled = sum([share.settled, -a.amount])
            must(
              share.settled >= 0 && share.settled <= share.amount,
              'A later repayment depends on this one. Delete that repayment first.',
            )
            put(q)
          }
          await addObligation({ ...o, remaining: sum([o.remaining, a.amount]) })
        }
        if (original.allocations?.length)
          e.allocations = original.allocations.map((a) => ({ obligation: a.obligation, amount: -a.amount }))
        if (original.projectSettlements?.length)
          e.projectSettlements = original.projectSettlements.map((x) => ({ project: x.project, amount: -x.amount }))
        if (original.person) e.person = original.person
      }
      if (original.kind === 'card-payment') e.cardPaymentTo = paidCard(original)
      if (original.kind === 'loan-draw') {
        const loan = original.legs.find((l) => l.delta < 0)!.account,
          debt = await account(loan, ['loan'])
        const planned = sum((await related<Plan>('plan', 'debt', loan)).filter((p) => !p.cardTerms).map(principalLeft))
        must(
          planned <= Math.max(0, -debt.balance - original.amount),
          'A repayment plan covers this loan money. Cancel that plan first.',
        )
      }
      for (const leg of original.legs) {
        if (leg.account.startsWith('@')) continue
        const a = await account(leg.account)
        if (a.kind === 'card' && !undo)
          must(
            !(await cardBills(a.id)).some((s) => s.close >= original.day),
            'This movement belongs to an issuer statement. Take it back on its own date instead, or record the actual linked credit.',
          )
        if (a.kind === 'person' && original.kind === 'adjustment') {
          const o = await requireDoc<Obligation>('adjustment:' + original.id, 'obligation')
          must(o.original === o.remaining, 'Settle or correct the linked person obligation first.')
          await addObligation({ ...o, remaining: 0 })
        }
      }
      if (undo) {
        await releaseFromBills(original)
        if (original.statementAllocations) e.statementAllocations = original.statementAllocations
        if (original.statementCredit) e.statementCredit = original.statementCredit
        if (original.nextCycle) {
          e.nextCycle = original.nextCycle
          for (const card of original.nextCycle) {
            const s = (await cardBills(card)).find((s) => s.start <= original.day && original.day <= s.close)
            if (s) {
              s.deferred = sum([s.deferred ?? 0, -cardDelta(original, card)]) || undefined
              put(s)
            }
          }
        }
      }
      if (original.rewardUse && (original.kind === 'purchase' || original.kind === 'reward-credit')) {
        await account(original.rewardUse.card, ['card'])
        e.rewardUse = original.rewardUse
        await rewardEntry(original.rewardUse, 'return', e)
      }
      e.category = original.category
      e.project = original.project
      e.shares = original.shares
      if (original.issuerDay && undo) e.issuerDay = original.issuerDay
      for (const l of original.legs) add(e, l.account, -l.delta)
      e.income = -original.income
      e.spend = -original.spend
      touched.set(original.id, {
        ...original,
        voided: { by: cmd.id, how: cmd.how ?? 'reversed' },
        ...(cmd.how === 'deleted' ? { hidden: true as const } : {}),
      })
      put({ type: 'reversed', id: marker, by: cmd.id })
      break
    }
    case 'requote': {
      const p = await requireDoc<Plan>(cmd.plan, 'plan')
      must(p.cardTerms && !p.closed && !p.cancelled, 'Choose an active card EMI schedule.')
      must(cmd.installments.length > 0 && cmd.installments.length <= 360, 'Enter updated lender rows.')
      const actual = p.installments.filter((i) => i.actual)
      let previous =
        actual
          .map((i) => i.actual!.day)
          .sort()
          .at(-1) ?? p.cardTerms.booking
      unique(
        [...actual, ...cmd.installments].map((i) => key(i.id)),
        'Schedule row IDs must be unique.',
      )
      for (const i of cmd.installments) {
        must(validDay(i.due) >= previous, 'Updated rows must follow previous actual postings.')
        previous = i.due
        for (const n of [i.principal, i.interest, i.fee, i.interestGst ?? 0, i.feeGst ?? 0]) money(n, true)
        must(
          !i.actual && !i.paidPrincipal && !i.paidFee && !i.paidInterest,
          'Do not edit posted amounts from a forecast.',
        )
      }
      const remaining = p.cardTerms.booked - sum(actual.map((i) => i.actual!.principal))
      must(
        sum(cmd.installments.map((i) => i.principal)) === remaining,
        'Updated unposted principal must equal the full remaining principal.',
      )
      put({ type: 'schedule-revision', id: cmd.id, plan: p.id, day: cmd.day, previous: clone(p.installments) })
      p.installments = [...actual, ...clone(cmd.installments)]
      p.certainty = cmd.certainty
      p.staleQuote = false
      put(p)
      break
    }
    default:
      throw new Error('Unknown posting type.')
  }
  if (!e) {
    must(!cmd.receipt, 'A receipt must be attached to a posting.')
    return {
      docs: [...docs.values()],
      ...(touched.size ? { entries: [...touched.values()] } : {}),
      ...(removeDocs.length ? { removeDocs } : {}),
    }
  }

  const condensed = new Map<Id, number>()
  for (const leg of e.legs) condensed.set(leg.account, sum([condensed.get(leg.account) ?? 0, leg.delta]))
  e.legs = [...condensed].filter(([, n]) => n !== 0).map(([account, delta]) => ({ account, delta }))
  const fullyRedeemed =
    e.amount === 0 &&
    e.legs.length === 0 &&
    Boolean(e.rewardUse) &&
    (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase'))
  must((fullyRedeemed || e.legs.length >= 2) && sum(e.legs.map((l) => l.delta)) === 0, 'The posting does not balance.')
  let cash = 0
  for (const l of e.legs)
    if (!l.account.startsWith('@')) {
      const a = await account(l.account)
      // Taking back an entry that an earlier version accepted here has to stay possible.
      if (a.kind === 'loan' && !['emi-convert', 'emi-bill', 'emi-close', 'emi-adopt', 'reversal'].includes(e.kind))
        await issuerOnly(a.id)
      a.balance = sum([a.balance, l.delta])
      if (liquidKinds.includes(a.kind) && l.delta < 0) {
        const earmarked = sum(
          (await related<Reserve>('reserve', 'account', a.id)).filter((x) => x.loanPlan).map((x) => x.amount),
        )
        must(
          !earmarked || a.balance >= earmarked,
          'This movement would spend earmarked loan contributions. Record the linked loan payment instead.',
        )
      }
      if (a.kind === 'loan' && l.delta > 0) {
        const ids = new Set((await related<Plan>('plan', 'debt', a.id)).map((p) => p.id))
        if (ids.size) {
          const all = await r.list<Reserve>('reserve')
          const current = [
            ...new Map(
              [...all, ...[...docs.values()].filter((d): d is Reserve => d.type === 'reserve')].map((d) => [d.id, d]),
            ).values(),
          ]
          const reserved = sum(current.filter((d) => d.loanPlan && ids.has(d.loanPlan)).map((d) => d.amount))
          must(
            !reserved || reserved <= Math.max(0, -a.balance),
            'This debt change would strand earmarked contributions. Apply them to an actual loan payment first.',
          )
        }
      }
      if (a.kind === 'person')
        must(
          sum([a.receivable ?? 0, -(a.payable ?? 0)]) === a.balance,
          'The person’s open obligations no longer match the ledger.',
        )
      put(a)
      if (liquidKinds.includes(a.kind)) cash = sum([cash, l.delta])
    }
  if (
    !['opening', 'valuation', 'adjustment', 'statement-rounding'].includes(e.kind) &&
    !(e.kind === 'reversal' && ['opening', 'valuation', 'adjustment'].includes(e.reversalKind ?? ''))
  ) {
    // Taking an entry back on its own date is bookkeeping: it removes the cash the
    // original counted. A dated reversal is money that really moved back.
    const source = e.kind === 'reversal' ? touched.get(e.linked!) : undefined
    if (source && source.day === e.day) {
      e.cashIn = 0 - source.cashIn
      e.cashOut = 0 - source.cashOut
    } else {
      e.cashIn = Math.max(0, cash)
      e.cashOut = Math.max(0, -cash)
    }
  }
  const c = await catalog()
  const m = e.day.slice(0, 7)
  const month = clone(await r.month(m)) ?? addRollup(m)
  applyRollup(month, e)
  if (!c.months.includes(m)) {
    c.months.push(m)
    c.months.sort()
    put(c)
  }
  if (e.merchant && !c.merchants.includes(e.merchant)) {
    c.merchants = [...c.merchants, e.merchant].slice(-1000)
    put(c)
  }
  if (e.tags?.some((t) => !c.tags.includes(t))) {
    c.tags = [...new Set([...c.tags, ...e.tags])].slice(-150)
    put(c)
  }
  return {
    docs: [...docs.values()],
    entry: e,
    ...(touched.size ? { entries: [...touched.values(), e] } : {}),
    rollup: month,
  }
}

/** A checked absolute balance is an accounting-date checkpoint, even when the
 * reported amount already matched and there was no adjustment posting. The
 * whole operation's cumulative signed change through each date must be zero. */
/** A nonzero reconciliation continues to be authoritative only while its
 * exact adjustment is active. Deleting/replacing that movement preserves the
 * audit document, not the old checked-balance assertion. A zero-delta check
 * has no posting to delete, and remains authoritative on its own. */
export async function activeAbsoluteCheckpoints(r: Reader, account: Id): Promise<Reconciliation[]> {
  const docs = r.related
    ? await r.related<Reconciliation>('reconciliation', 'account', account)
    : (await r.list<Reconciliation>('reconciliation')).filter((d) => d.account === account)
  const active: Reconciliation[] = []
  for (const d of docs) {
    if (!d.entry) {
      active.push(d)
      continue
    }
    const current = await sourceLineage(r, d.entry)
    if (!current) continue
    const original = await r.entry(d.entry),
      liveEntry = current === d.entry ? original : await r.entry(current)
    if (
      original &&
      liveEntry &&
      original.day === liveEntry.day &&
      canonical(original.legs) === canonical(liveEntry.legs)
    )
      active.push(d)
  }
  return active
}
export async function blockingAbsoluteCheckpoints(
  r: Reader,
  effects: Iterable<{ day: Day; legs: readonly Leg[] }>,
): Promise<string[]> {
  const byAccount = new Map<Id, Map<Day, Paise>>()
  for (const e of effects)
    for (const l of e.legs)
      if (l.delta && !l.account.startsWith('@')) {
        const changes = byAccount.get(l.account) ?? new Map<Day, Paise>()
        changes.set(e.day, sum([changes.get(e.day) ?? 0, l.delta]))
        byAccount.set(l.account, changes)
      }
  const blocked = new Set<string>()
  for (const [account, changes] of byAccount) {
    const deltas = [...changes].filter(([, n]) => n).sort(([a], [b]) => a.localeCompare(b))
    if (!deltas.length) continue
    const checks = await activeAbsoluteCheckpoints(r, account)
    let next = 0,
      net = 0
    for (const checkpoint of checks.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
      while (next < deltas.length && deltas[next][0] <= checkpoint.day) {
        net = sum([net, deltas[next][1]])
        next++
      }
      if (!net) continue
      const a = await r.document<Account>(account)
      blocked.add(
        (a?.name ?? 'An affected account') +
          ' has a later balance checkpoint on ' +
          checkpoint.day +
          (checkpoint.note ? ' (' + checkpoint.note.slice(0, 100) + ')' : '') +
          '.',
      )
    }
  }
  return [...blocked].sort()
}
/** Before publishing the atomic statement effect, compare exact journal legs
 * against their pre-operation state, not transient reversals or labels. */
export async function assertStatementCheckpoints(r: Reader, patch: Patch): Promise<void> {
  const changes: { day: Day; legs: Leg[] }[] = []
  for (const e of patch.entries ?? (patch.entry ? [patch.entry] : [])) {
    const prior = await r.entry(e.id)
    if (prior && prior.day === e.day && canonical(prior.legs) === canonical(e.legs)) continue
    if (prior) changes.push({ day: prior.day, legs: prior.legs.map((l) => ({ ...l, delta: -l.delta })) })
    changes.push({ day: e.day, legs: e.legs })
  }
  const blocked = await blockingAbsoluteCheckpoints(r, changes)
  must(!blocked.length, blocked.join(' '))
}

/** Recognize later dependencies before simulating any destructive change. The
 * normal writer also checks the same underlying claims in each inverse step. */
export async function statementExternalDependents(
  r: Reader,
  entries: Iterable<Entry>,
  excluded: ReadonlySet<Id>,
  _options?: { from?: Day; cards?: ReadonlySet<Id>; ignoreBill?: Id },
): Promise<string[]> {
  const result = new Set<string>(),
    effects = [...entries],
    ownedSettlements = new Map<Id, Paise>()
  for (const e of effects)
    for (const a of e.allocations ?? [])
      if (a.amount > 0) ownedSettlements.set(a.obligation, sum([ownedSettlements.get(a.obligation) ?? 0, a.amount]))
  const removingPlans = new Set(
    effects.flatMap((e) => ((e.kind === 'emi-convert' || e.kind === 'emi-adopt') && e.linked ? [e.linked] : [])),
  )
  for (const e of effects) {
    if (e.kind === 'purchase') {
      const q = await r.document<Claim>(e.id)
      const related = <T extends Document>(kind: T['type'], field: string) =>
        r.related
          ? r.related<T>(kind, field, e.id)
          : r
              .list<T>(kind)
              .then((rows) => rows.filter((d) => (d as unknown as Record<string, unknown>)[field] === e.id))
      // Some cashback is linked after posting; a category alone is not proof.
      if (q?.refunded || q?.cashback || q?.shares.some((p) => p.settled)) {
        const links = await related<import('./model').CashbackLink>('cashback-link', 'purchase')
        const linked = new Set(links.map((l) => l.entry))
        const owned = effects.filter((m) => m.linked === e.id || linked.has(m.id))
        const refund = sum(owned.filter((m) => m.kind === 'refund').map((m) => m.amount))
        const cashback = sum(owned.filter((m) => m.kind === 'cashback').map((m) => m.amount))
        // A friend can settle a share directly by repaying the card. Only
        // exact amounts against this share's obligation cover a dependency.
        const externalShare = q.shares.some((p) => p.settled > (ownedSettlements.get(shareId(q.id, p.person)) ?? 0))
        if (q.refunded > refund || q.cashback > cashback || externalShare)
          result.add(e.label + ' has a refund, cashback or reimbursement linked later.')
      }
      if (q?.plans.some((id) => !excluded.has(id) && !removingPlans.has(id)))
        result.add(e.label + ' has a repayment plan linked later.')
    }
  }
  // Journal-level checkpoint protection is evaluated once against the complete net patch.
  return [...result].sort()
}
