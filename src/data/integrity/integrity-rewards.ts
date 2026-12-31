import { key, money, sum } from '../../domain/core/math'
import { baseKind } from '../../domain/statements/statements'
import { need, eq } from './integrity-book'
import type { Document, Entry, Id, Command, RewardRate, RewardUse } from '../../domain/core/model'
import type { Book, Legs } from './integrity-book'

export const rateCheck = (r: RewardRate) => {
  need(r && Number.isSafeInteger(r.points) && r.points > 0 && r.points <= 10_000_000, 'Invalid reward conversion rate.')
  money(r.value)
}
export const rewardValueCheck = (u: RewardUse) => {
  rateCheck(u.rate)
  need(Number.isSafeInteger(u.points) && u.points > 0 && u.points <= 10_000_000, 'Invalid reward redemption quantity.')
  money(u.value)
  need(
    BigInt(u.points) * BigInt(u.rate.value) === BigInt(u.value) * BigInt(u.rate.points),
    'Reward value differs from its exact conversion rate.',
  )
  if (u.minimumPoints !== undefined)
    need(
      Number.isSafeInteger(u.minimumPoints) && u.minimumPoints > 0 && u.minimumPoints <= u.points,
      'Reward redemption does not satisfy its minimum threshold.',
    )
  key(u.card)
}

export function checkEntryRewardUse(book: Book, e: Entry) {
  const { rewardRows, checkedRewards, acct } = book
  if (e.rewardUse) {
    rewardValueCheck(e.rewardUse)
    acct(e.rewardUse.card, ['card'])
    const u = e.rewardUse
    need(['purchase', 'reward-credit'].includes(baseKind(e)), 'Unexpected linked reward redemption.')
    const row = rewardRows.get('reward:' + e.id)
    const kind = e.kind === 'purchase' ? 'checkout' : e.kind === 'reward-credit' ? 'statement-credit' : 'return'
    need(
      row &&
        row.entry === e.id &&
        row.kind === kind &&
        row.card === u.card &&
        row.date === e.day &&
        row.points === (kind === 'return' ? u.points : -u.points) &&
        eq(row.rate, u.rate) &&
        row.value === u.value &&
        row.minimumPoints === u.minimumPoints,
      'Reward transaction does not agree with its points movement.',
    )
    checkedRewards.add('reward:' + e.id)
  }
}

export function checkRewardCredit(book: Book, e: Entry, legs: Legs) {
  const { kindOf } = book
  const { real, virtual, pos } = legs
  const u = e.rewardUse
  need(
    u &&
      u.minimumPoints !== undefined &&
      u.value === e.amount &&
      e.own === e.amount &&
      pos.length === 1 &&
      real.length === 1 &&
      pos[0].account === u.card &&
      pos[0].delta === e.amount &&
      kindOf(pos[0]) === 'card' &&
      virtual.length === 1 &&
      virtual[0].account === '@reward-credit' &&
      !e.spend &&
      !e.income &&
      !e.cashback,
    'Invalid issuer points credit posting.',
  )
}

export function noteRewardCommand(book: Book, c: Command, revision: number) {
  const {
    claims,
    rewardRows,
    checkedRewards,
    linkAudits,
    linkedCreditOps,
    programHistory,
    latestPrograms,
    latestExpectations,
    sourceMeta,
  } = book
  if (c.type === 'link-cashback') {
    const a = linkAudits.get(c.credit),
      event = sourceMeta.get(c.credit)
    need(
      a &&
        a.id === c.id &&
        a.purchase === c.purchase &&
        a.day === c.day &&
        event?.kind === 'cashback' &&
        event.linked === c.purchase &&
        event.day <= c.day &&
        claims.get(c.purchase)?.purchase &&
        claims.get(c.purchase)!.purchase!.day <= event.day,
      'Cashback association differs from its audit command.',
    )
    linkedCreditOps.add(c.credit)
  }
  if (c.type === 'reward-program') {
    const program = c.program,
      prev = latestPrograms.get(program.id),
      history = programHistory.get(program.card) ?? []
    history.push({ revision, record: program })
    programHistory.set(program.card, history)
    if (!prev || prev.revision < revision) latestPrograms.set(program.id, { revision, record: program })
  }
  if (c.type === 'cashback-expectation') {
    const id = 'cashback-expectation:' + c.purchase,
      prev = latestExpectations.get(id)
    if (!prev || prev.revision < revision)
      latestExpectations.set(id, {
        revision,
        record: {
          type: 'cashback-expectation',
          id,
          purchase: c.purchase,
          day: c.day,
          rateBps: c.rateBps,
          amount: c.amount,
        },
      })
  }
  if (c.type === 'reward') {
    const row = rewardRows.get(c.id)
    need(
      row &&
        row.card === c.card &&
        row.date === c.day &&
        row.points === c.points &&
        row.note === c.label.trim() &&
        row.kind === c.kind,
      'Manual rewards differ from the command history.',
    )
    checkedRewards.add(c.id)
  }
}

export function checkCashbackLinks(book: Book) {
  const { linkAudits, linkedCreditOps, sourceMeta } = book
  for (const [id, a] of linkAudits) {
    need(
      linkedCreditOps.has(id) && sourceMeta.get(id)?.linked === a.purchase,
      'Cashback association is missing its operation.',
    )
  }
}

export function checkRewardRecord(book: Book, d: Document) {
  const { claims, latestPrograms, latestExpectations } = book
  if (d.type === 'reward-program')
    need(eq(latestPrograms.get(d.id)?.record, d), 'Reward program differs from its latest settings command.')
  if (d.type === 'cashback-expectation')
    need(
      eq(latestExpectations.get(d.id)?.record, d) &&
        claims.get(d.purchase)?.purchase &&
        d.day >= claims.get(d.purchase)!.purchase!.day &&
        (!claims.get(d.purchase)!.q.reversed || (d.rateBps === undefined && d.amount === undefined)),
      'Anticipated cashback differs from its latest command or active purchase.',
    )
}

/** Settings and expectations, then every redemption and points balance against them. */
export function checkRewardHistory(book: Book, cameBack: Map<Id, Id>) {
  const { docs, programHistory, redemptionHistory, latestPrograms, latestExpectations } = book
  for (const id of latestPrograms.keys())
    need(docs.get(id)?.type === 'reward-program', 'Missing reward program settings record.')
  for (const id of latestExpectations.keys())
    need(docs.get(id)?.type === 'cashback-expectation', 'Missing anticipated cashback record.')
  for (const history of programHistory.values()) history.sort((a, b) => a.revision - b.revision)
  for (const redemption of redemptionHistory) checkRedemptionRate(book, redemption, cameBack)
  checkPointsBalances(book)
}

function checkRedemptionRate(book: Book, redemption: Book['redemptionHistory'][number], cameBack: Map<Id, Id>) {
  const { programHistory, sourceMeta } = book
  // A restored purchase keeps the rate its points were first spent at.
  const first = cameBack.get(redemption.id)
  if (first) {
    need(eq(redemption.use, sourceMeta.get(first)?.rewardUse), 'A restored purchase spent its points at another rate.')
    return
  }
  const history = programHistory.get(redemption.use.card) ?? []
  let lo = 0,
    hi = history.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (history[mid].revision < redemption.revision) lo = mid + 1
    else hi = mid
  }
  const p = history[lo - 1]?.record,
    r = redemption.kind === 'checkout' ? p?.checkout : p?.statement
  need(
    r &&
      r.points === redemption.use.rate.points &&
      r.value === redemption.use.rate.value &&
      (redemption.kind === 'checkout' || p?.statement?.minimumPoints === redemption.use.minimumPoints),
    'Historic redemption rate or threshold differs from the active reward program.',
  )
}

function checkPointsBalances(book: Book) {
  const { rewardRows, checkedRewards } = book
  const rewardHistory = new Map<Id, Map<string, { points: number; debit: boolean }>>()
  for (const d of rewardRows.values()) {
    need(checkedRewards.has(d.id), 'Points movement is missing its source operation.')
    const byDay = rewardHistory.get(d.card) ?? new Map<string, { points: number; debit: boolean }>(),
      row = byDay.get(d.date) ?? { points: 0, debit: false }
    row.points = sum([row.points, d.points])
    row.debit ||= d.points < 0
    byDay.set(d.date, row)
    rewardHistory.set(d.card, byDay)
  }
  for (const days of rewardHistory.values()) {
    let balance = 0,
      checked = false
    for (const [, row] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
      balance = sum([balance, row.points])
      checked ||= row.debit
      need(!checked || balance >= 0, 'Points history overdraws its reward balance.')
    }
  }
}
