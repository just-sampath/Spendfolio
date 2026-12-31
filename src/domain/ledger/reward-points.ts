import type { Entry, Id, RewardUse, RewardProgram, Rewards } from '../core/model'
import { must } from '../core/math'
import { checkRewardDebit, rewardValue, validPoints, validRate } from '../cards/rewards'
import type { Write } from './write'

export const rewardRows = async (write: Write, card: Id) => write.related<Rewards>('reward', 'card', card)
export const redeem = async (
  write: Write,
  card: Id,
  points: number,
  mechanism: 'checkout' | 'statement-credit',
): Promise<RewardUse> => {
  await write.account(card, ['card'])
  validPoints(points)
  // Points already spent keep the rate they were spent at.
  if (write.was?.rewardUse) {
    checkRewardDebit(await rewardRows(write, card), write.command.day, points)
    return write.was.rewardUse
  }
  const program = await write.requireDoc<RewardProgram>('reward-program:' + card, 'reward-program')
  const configured = mechanism === 'checkout' ? program.checkout : program.statement
  must(configured, 'Enable this redemption mechanism and enter its conversion rate first.')
  const rate = validRate(configured),
    value = rewardValue(rate, points)
  const minimumPoints = mechanism === 'statement-credit' ? program.statement!.minimumPoints : undefined
  if (minimumPoints !== undefined)
    must(points >= minimumPoints, 'The issuer redemption threshold has not been reached.')
  checkRewardDebit(await rewardRows(write, card), write.command.day, points)
  return { card, points, rate, value, ...(minimumPoints !== undefined ? { minimumPoints } : {}) }
}
export const rewardEntry = async (
  write: Write,
  use: RewardUse,
  kind: 'checkout' | 'statement-credit' | 'return',
  entry: Entry,
) => {
  const id = 'reward:' + entry.id
  must(!(await write.reading<Rewards>(id)), 'This reward posting already exists.')
  write.put({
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
