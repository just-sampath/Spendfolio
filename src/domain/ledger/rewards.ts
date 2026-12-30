import type { RewardProgram } from '../model'
import { integer, money, must } from '../math'
import { checkRewardDebit, REWARD_LIMIT, validateRewardProgram } from '../rewards'
import type { CommandOf, Write, Planned } from './write'
import { REWARD_CREDIT, clone, add } from './write'
import { rewardRows, redeem, rewardEntry } from './reward-points'
import { applyStatementCredit } from './bill-links'

export async function planRewardProgram(write: Write, command: CommandOf<'reward-program'>): Planned {
  await write.account(command.program.card, ['card'])
  const program = validateRewardProgram(clone(command.program))
  const old = await write.reading<RewardProgram>(program.id)
  must(!old || (old.type === 'reward-program' && old.card === program.card), 'Invalid reward program record.')
  write.put(program)
}

export async function planReward(write: Write, command: CommandOf<'reward'>): Planned {
  await write.account(command.card, ['card'])
  integer(command.points, REWARD_LIMIT)
  must(command.points !== 0, 'Enter a positive or negative points change.')
  if (command.kind !== undefined) {
    must(['earn', 'adjust', 'expire'].includes(command.kind), 'Choose a manual reward action.')
    must(
      command.kind === 'adjust' ||
        (command.kind === 'earn' && command.points > 0) ||
        (command.kind === 'expire' && command.points < 0),
      'Use a positive earn or negative expiry amount.',
    )
  }
  if (command.points < 0) checkRewardDebit(await rewardRows(write, command.card), command.day, -command.points)
  write.put({
    type: 'reward',
    id: command.id,
    card: command.card,
    date: command.day,
    points: command.points,
    note: command.label.trim(),
    ...(command.kind ? { kind: command.kind } : {}),
  })
}

export async function planRewardCredit(write: Write, command: CommandOf<'reward-credit'>): Planned {
  const use = await redeem(write, command.card, command.points, 'statement-credit')
  must(
    money(command.amount) === use.value,
    'Enter the confirmed issuer credit matching the configured conversion rate.',
  )
  const e = write.record('reward-credit', use.value)
  e.rewardUse = use
  add(e, command.card, use.value)
  add(e, REWARD_CREDIT, -use.value)
  await applyStatementCredit(write, command.card, use.value, command.statementCredit, e)
  await rewardEntry(write, use, 'statement-credit', e)
}
