import { entryField } from '../field-contract'
import { ticked } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import type { Command, RewardProgram, Statement } from '../../../../domain/core/model'
import { must, parseMoney, validTime } from '../../../../domain/core/math'
import type { FormBase } from './meta'
import { submittedDate } from './meta'
import { value, amount, optionalAmount, readStatementCredit, number, readLinkedCredit, openBills } from './read'

/** What a command carries when its form draws no date, time or description. */
const undated = (base: FormBase) => ({ id: base.operation, day: base.day, label: base.label, time: undefined })

export function rewardProgramCommand(
  f: SubmittedForm,
  base: FormBase,
  card: string,
  checkout: boolean,
  statement: boolean,
): Command {
  const meta = undated(base)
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
export function rewardCreditCommand(f: SubmittedForm, base: FormBase, statements: Statement[]): Command {
  const card = value(f, entryField.card)
  const points = value(f, entryField.points)
  must(card && points, 'Choose the card and enter the actual points redeemed.')
  must(ticked(f, entryField.confirmed), 'Confirm that the issuer has posted this credit.')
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
    statementCredit: readStatementCredit(f, openBills(statements, card).length > 0),
  }
}
export function expectedCashbackCommand(f: SubmittedForm, base: FormBase, purchase: string): Command {
  const meta = undated(base)
  return {
    ...meta,
    type: 'cashback-expectation',
    purchase,
    rateBps: value(f, entryField.rate) ? parseMoney(value(f, entryField.rate)) : undefined,
    amount: optionalAmount(f, entryField.expected),
  }
}
export function linkCashbackCommand(f: SubmittedForm, base: FormBase, purchase: string): Command {
  const credit = readLinkedCredit(f)
  must(credit, 'Choose an existing cashback credit.')
  const meta = undated(base)
  return {
    ...meta,
    type: 'link-cashback',
    purchase,
    credit,
  }
}
