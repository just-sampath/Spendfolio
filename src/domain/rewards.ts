import type { CashbackExpectation, Paise, RewardProgram, RewardRate, Rewards } from './model'
import { integer, money, must, label, sum } from './math'

export const REWARD_LIMIT = 10_000_000
export function validPoints(points: number, allowZero = false) {
  integer(points, REWARD_LIMIT)
  must(allowZero ? points >= 0 : points > 0, 'Enter a positive whole number of points.')
  return points
}
export function validRate(rate: RewardRate): RewardRate {
  must(rate && typeof rate === 'object', 'Enter a configured reward conversion rate.')
  validPoints(rate.points)
  money(rate.value)
  return { points: rate.points, value: rate.value }
}
export function rewardValue(rate: RewardRate, points: number): number {
  validRate(rate)
  validPoints(points)
  const numerator = BigInt(points) * BigInt(rate.value),
    denominator = BigInt(rate.points)
  must(
    numerator % denominator === 0n,
    'This conversion is not a whole paise. Enter a rate or points amount matching the confirmed issuer value.',
  )
  return money(Number(numerator / denominator))
}
/** Cashback a purchase should earn at a rate in basis points, to the nearest
 * paisa with halves rounded up. It is a note only and never moves money. */
export const expectedCashback = (amount: Paise, rateBps: number): Paise =>
  Number((BigInt(amount) * BigInt(rateBps) + 5000n) / 10000n)
/** Clearing an expectation keeps its audit record; a supplied zero is still an expectation. */
export const hasCashbackExpectation = (expectation: CashbackExpectation | undefined): boolean =>
  expectation?.amount !== undefined || expectation?.rateBps !== undefined
export function validateRewardProgram(p: RewardProgram): RewardProgram {
  label(p.name)
  must(p.type === 'reward-program' && p.id === 'reward-program:' + p.card, 'Invalid reward program identity.')
  if (p.checkout) validRate(p.checkout)
  if (p.statement) {
    validRate(p.statement)
    validPoints(p.statement.minimumPoints)
  }
  return p
}
/** Debit is allowed only if the balance at its local posting date, and each later day, can cover it.
 * Old untyped history may contain negative adjustments; it is not silently rewritten. */
export function checkRewardDebit(rows: Rewards[], day: string, points: number) {
  validPoints(points)
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.date, sum([totals.get(row.date) ?? 0, row.points]))
  totals.set(day, sum([totals.get(day) ?? 0, -points]))
  let balance = 0
  for (const [date, change] of [...totals].sort(([a], [b]) => a.localeCompare(b))) {
    balance = sum([balance, change])
    if (date >= day)
      must(balance >= 0, 'Not enough reward points at this date; a later redemption would also overdraw the balance.')
  }
}

export const safeValue = (rate: RewardRate | undefined, points: string | number) => {
  try {
    return rate && Number(points) > 0 ? rewardValue(rate, Number(points)) : undefined
  } catch {
    return undefined
  }
}
