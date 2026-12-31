import { entryField } from '../field-contract'
import type { Command, RewardProgram } from '../../../../domain/model'
import { must, parseMoney, validTime } from '../../../../domain/math'
import type { FormBase } from './meta'
import { submittedDate } from './meta'
import { value, optional, amount, optionalAmount, readStatementCredit, number, readLinkedCredit } from './read'

export function rewardProgramCommand(
  f: FormData,
  base: FormBase,
  card: string,
  checkout: boolean,
  statement: boolean,
): Command {
  const meta = {
    id: base.operation,
    day: value(f, entryField.day) || base.day,
    label: base.label,
    time: optional(f, entryField.time),
  }
  const program: RewardProgram = {
    type: 'reward-program',
    id: 'reward-program:' + card,
    card,
    name: value(f, entryField.programName),
    checkout: checkout
      ? { points: number(f, entryField.checkoutPoints), value: amount(f, entryField.checkoutValue) }
      : undefined,
    statement: statement
      ? {
          points: number(f, entryField.statementPoints),
          value: amount(f, entryField.statementValue),
          minimumPoints: number(f, entryField.minimumPoints),
        }
      : undefined,
  }
  return { ...meta, type: 'reward-program', program }
}
export function rewardCreditCommand(f: FormData, base: FormBase): Command {
  const card = value(f, entryField.card)
  const points = value(f, entryField.points)
  must(card && points, 'Choose the card and enter the actual points redeemed.')
  const meta = {
    id: base.operation,
    day: submittedDate(f),
    label: base.label,
    time: validTime(value(f, entryField.time)),
  }
  return {
    ...meta,
    label: value(f, entryField.title),
    type: 'reward-credit',
    manual: true,
    card,
    points: Number(points),
    amount: amount(f, entryField.actualCredit),
    statementCredit: readStatementCredit(f),
  }
}
export function expectedCashbackCommand(f: FormData, base: FormBase, purchase: string): Command {
  const meta = {
    id: base.operation,
    day: value(f, entryField.day) || base.day,
    label: base.label,
    time: optional(f, entryField.time),
  }
  return {
    ...meta,
    type: 'cashback-expectation',
    purchase,
    rateBps: value(f, entryField.rate) ? parseMoney(value(f, entryField.rate)) : undefined,
    amount: optionalAmount(f, entryField.expected),
  }
}
export function linkCashbackCommand(f: FormData, base: FormBase, purchase: string): Command {
  const credit = readLinkedCredit(f)
  must(credit, 'Choose an existing cashback credit.')
  const meta = {
    id: base.operation,
    day: value(f, entryField.day) || base.day,
    label: base.label,
    time: optional(f, entryField.time),
  }
  return {
    ...meta,
    type: 'link-cashback',
    purchase,
    credit,
  }
}
