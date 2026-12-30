import type { Command, RewardProgram } from '../../../../domain/model'
import { parseMoney } from '../../../../domain/math'
import type { FormBase } from './meta'
import { value, optional, amount, optionalAmount, readStatementCredit } from './read'

export function rewardProgramCommand(
  f: FormData,
  base: FormBase,
  card: string,
  checkout: boolean,
  statement: boolean,
): Command {
  const meta = { id: base.operation, day: value(f, 'day') || base.day, label: base.label, time: optional(f, 'time') }
  const program: RewardProgram = {
    type: 'reward-program',
    id: 'reward-program:' + card,
    card,
    name: value(f, 'program-name'),
    checkout: checkout
      ? { points: Number(value(f, 'checkout-points')), value: amount(f, 'checkout-value') }
      : undefined,
    statement: statement
      ? {
          points: Number(value(f, 'statement-points')),
          value: amount(f, 'statement-value'),
          minimumPoints: Number(value(f, 'minimum-points')),
        }
      : undefined,
  }
  return { ...meta, type: 'reward-program', program }
}
export function rewardCreditCommand(f: FormData, base: FormBase, card: string, points: string): Command {
  const meta = { id: base.operation, day: value(f, 'day') || base.day, label: base.label, time: optional(f, 'time') }
  return {
    ...meta,
    label: value(f, 'title'),
    type: 'reward-credit',
    manual: true,
    card,
    points: Number(points),
    amount: amount(f, 'actual-credit'),
    statementCredit: readStatementCredit(f),
  }
}
export function expectedCashbackCommand(f: FormData, base: FormBase, purchase: string): Command {
  const meta = { id: base.operation, day: value(f, 'day') || base.day, label: base.label, time: optional(f, 'time') }
  return {
    ...meta,
    type: 'cashback-expectation',
    purchase,
    rateBps: value(f, 'rate') ? parseMoney(value(f, 'rate')) : undefined,
    amount: optionalAmount(f, 'expected'),
  }
}
export function linkCashbackCommand(f: FormData, base: FormBase, purchase: string): Command {
  const meta = { id: base.operation, day: value(f, 'day') || base.day, label: base.label, time: optional(f, 'time') }
  return {
    ...meta,
    type: 'link-cashback',
    purchase,
    credit: value(f, 'credit-reference') || value(f, 'credit'),
  }
}
