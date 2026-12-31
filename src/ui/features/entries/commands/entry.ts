import { asks, hasFormRowCount } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import { checkEditorSubmission, entryField, refundShareField } from '../field-contract'
import type {
  Account,
  BillPaymentChoice,
  Command,
  Entry,
  Claim,
  SimpleCommand,
  Statement,
  Subscription,
  Holding,
} from '../../../../domain/core/model'
import { must, parseMoney, sum } from '../../../../domain/core/math'
import { renewalDue } from '../../../../domain/ledger/renewals'
import { live } from '../../../../domain/statements/statements'
import type { FormBase } from './meta'
import { entryMeta } from './meta'
import type { formMeta } from './meta'
import {
  value,
  values,
  optional,
  amount,
  readFunding,
  readStatementCredit,
  readReceipt,
  readLinkedPurchase,
  openBills,
  nextBillCards,
} from './read'
import type { EntryMode } from '../../../shared/core/types'

const inPrintedBill = 'in-printed-bill:'
type ClosingBill = Pick<Statement, 'id' | 'close'>
export const printedBillOption = (bill: ClosingBill) => inPrintedBill + JSON.stringify([bill.close, bill.id])
export const linkedBillOption = (bill: string, closed?: ClosingBill) =>
  closed ? 'link-on-close:' + JSON.stringify([closed.close, closed.id, bill]) : bill

export function paymentBillOptions(statements: Statement[], card: string, day: string) {
  const eligible = statements.filter((bill) => live(bill) && bill.card === card && bill.close <= day)
  const closed = eligible.find((bill) => bill.close === day)
  return { options: eligible.map((bill) => ({ bill, value: linkedBillOption(bill.id, closed) })), closed }
}

/** Tie the selected intent to the same statement (or absence) that the form showed. */
export const billChoice = (f: SubmittedForm, card: string, day: string, statements: Statement[]): BillPaymentChoice => {
  const choice = optional(f, entryField.statement)
  const { options, closed } = paymentBillOptions(statements, card, day)
  const expectedClosingBill = closed?.id ?? null
  if (choice?.startsWith(inPrintedBill)) {
    must(closed && choice === printedBillOption(closed), 'The closing bill changed. Choose again under Link statement.')
    return { beforeClose: true, expectedClosingBill }
  }
  const selected = options.find((option) => option.value === choice)
  // Neither a generic prefill nor an older link confirms how to treat a newly encountered close.
  must(
    !choice || selected,
    closed
      ? 'Confirm when the payment happened relative to the closing bill. Choose again under Link statement.'
      : 'That bill is not available on this date. Choose again under Link statement.',
  )
  must(!closed || selected, 'A bill closed on this date. Under Link statement, choose how this payment relates to it.')
  return { statement: selected?.bill.id, expectedClosingBill }
}

type PostingMeta = ReturnType<typeof formMeta> & { receipt?: string }
interface PurchaseChoices {
  accounts: Account[]
  statements: Statement[]
  correct: boolean
  sub?: Subscription
  insurance?: Holding
  renewed?: string
  dup?: Entry
  useReward: boolean
  discount?: number
  rewardCard: string
  rewardPoints: string
}
interface CreditChoices {
  accounts: Account[]
  statements: Statement[]
  purchase?: string
  claim?: Claim
  refundReady: boolean
  manualRefund: boolean
}

function purchaseCommand(f: SubmittedForm, m: PostingMeta, choices: PurchaseChoices): Command {
  const { sub, insurance, renewed, dup, useReward, discount, rewardCard, rewardPoints } = choices
  const gross = amount(f, entryField.amount),
    net = useReward ? gross - (discount ?? NaN) : gross
  must(
    Number.isSafeInteger(net) && net >= 0,
    'Enter valid points and checkout amount; discount cannot exceed checkout.',
  )
  // Points that cover everything leave no payment rows on the form.
  const funding = asks(f, entryField.fundCount, !(useReward && net === 0)) ? readFunding(f, net) : []
  must(
    sum(funding.map((x) => x.amount)) === net,
    useReward
      ? 'Split funding amounts must add up to the net expense.'
      : 'Split funding amounts must add up to the full expense.',
  )
  const people = values(f, entryField.sharePerson)
  const portions = values(f, entryField.shareValue)
  must(
    hasFormRowCount(f, entryField.shareCount, people.length) && people.length === portions.length,
    'Each friend must have a matching share amount. Review the shared costs before saving.',
  )
  const shares = people.map((person, index) => {
    must(person, 'Choose the friend for each shared amount.')
    return { person, amount: parseMoney(portions[index]) }
  })
  // A corrected renewal pays the date it paid before, unless a later one was recorded since.
  const schedule = sub ?? insurance
  const again = renewed && dup && schedule && !(sub && sub.status !== 'active') ? renewalDue(dup, schedule) : undefined,
    due = renewed ? (again ?? dup?.occurrence?.due) : schedule?.next
  const sources = funding.map((x) => x.account)
  const nextBill = choices.correct ? dup?.nextCycle : undefined
  const nextCycle = asks(f, entryField.nextCycle, nextBillCards(choices, sources, m.day, nextBill).length)
    ? values(f, entryField.nextCycle).filter((card) => sources.includes(card))
    : []
  return {
    ...m,
    type: 'purchase',
    funding,
    ...(useReward ? { checkout: gross, redemption: { card: rewardCard, points: Number(rewardPoints) } } : {}),
    category: value(f, entryField.category),
    project: optional(f, entryField.project),
    shares,
    ...(sub
      ? { subscription: sub.id, subscriptionDue: due }
      : insurance
        ? { holding: insurance.id, holdingDue: due }
        : {}),
    ...(renewed && schedule && !again ? { pastRenewal: true as const } : {}),
    ...(nextCycle.length ? { nextCycle } : {}),
  }
}

function creditCommand(
  f: SubmittedForm,
  m: PostingMeta,
  mode: 'income' | 'refund' | 'cashback',
  choices: CreditChoices,
): Command {
  const { claim, refundReady, manualRefund } = choices
  // Income draws no purchase boxes. A purchase that the editor was opened from still goes with it.
  const purchase = readLinkedPurchase(f, choices.purchase, mode === 'income' ? false : undefined)
  if (mode === 'refund')
    must(claim && refundReady && claim.id === purchase, 'Read the original purchase before recording this refund.')
  const account = value(f, entryField.account)
  const billed =
    mode === 'cashback' &&
    choices.accounts.some((a) => a.kind === 'card' && a.id === account) &&
    openBills(choices.statements, account).length > 0
  return {
    ...m,
    type: mode,
    account,
    amount: amount(f, entryField.amount),
    purchase,
    statementCredit: readStatementCredit(f, billed),
    category: asks(f, entryField.refundCategory, mode === 'refund')
      ? optional(f, entryField.refundCategory)
      : undefined,
    allocation:
      mode === 'refund' && manualRefund
        ? {
            own: amount(f, entryField.ownRefund),
            shares: (claim?.shares ?? []).map((share) => ({
              person: share.person,
              amount: amount(f, refundShareField(share.person)),
            })),
          }
        : undefined,
  }
}

function transferCommand(f: SubmittedForm, m: PostingMeta): Command {
  return {
    ...m,
    type: 'transfer',
    from: value(f, entryField.from),
    to: value(f, entryField.to),
    amount: amount(f, entryField.amount),
  }
}

function balanceCommand(f: SubmittedForm, m: PostingMeta, mode: 'valuation' | 'adjustment'): Command {
  return {
    ...m,
    type: mode,
    account: value(f, entryField.account),
    amount: amount(f, entryField.amount),
    absolute: mode === 'valuation',
  }
}

function cardPaymentCommand(f: SubmittedForm, m: PostingMeta, statements: Statement[], purchase?: string): Command {
  const linked = readLinkedPurchase(f, purchase)
  return {
    ...m,
    type: 'card-payment',
    card: value(f, entryField.card),
    funding: readFunding(f),
    ...billChoice(f, value(f, entryField.card), m.day, statements),
    purchase: linked,
  }
}

function personCommand(
  f: SubmittedForm,
  m: PostingMeta,
  mode: 'lend' | 'borrow' | 'settle-in' | 'settle-out',
  choices: { purchase?: string; obligation?: string; settlement?: unknown },
): Command {
  // Settling one balance asks for no purchase.
  const linked = mode.startsWith('settle')
    ? readLinkedPurchase(f, choices.purchase, choices.settlement ? false : undefined)
    : undefined
  return {
    ...m,
    type: mode,
    account: value(f, entryField.account),
    person: value(f, entryField.person),
    amount: amount(f, entryField.amount),
    obligation: choices.obligation,
    purchase: linked,
  }
}

function loanDrawCommand(f: SubmittedForm, m: PostingMeta): Command {
  return {
    ...m,
    type: 'loan-draw',
    loan: value(f, entryField.loan),
    account: value(f, entryField.account),
    amount: amount(f, entryField.amount),
  }
}

function changeCommand(m: PostingMeta, mode: 'amend' | 'reversal', purchase?: string): Command {
  must(purchase, 'Choose an entry first.')
  return { ...m, type: mode, entry: purchase }
}

function correction(command: Command, base: ReturnType<typeof formMeta>, original?: Entry): Command {
  must(original, 'Choose the original posting.')
  must(!command.receipt, 'Original receipts remain in history; attach new evidence after correction.')
  const replacement = { ...command, id: base.id + ':corrected', receipt: undefined } as SimpleCommand
  return { ...base, type: 'correct', entry: original.id, replacement, reason: 'User corrected posting' }
}
export async function entryCommand(
  f: SubmittedForm,
  base: FormBase,
  choices: PurchaseChoices &
    CreditChoices & {
      mode: EntryMode
      obligation?: string
      automaticLabel: boolean
    },
) {
  const mode = choices.mode
  const shareKeys =
    mode === 'refund' && choices.manualRefund
      ? (choices.claim?.shares ?? []).map((share) => refundShareField(share.person))
      : []
  checkEditorSubmission(f, 'entry', mode, shareKeys)
  const meta = entryMeta(f, base, mode, choices.automaticLabel)
  const attachment = asks(f, entryField.receipt, !choices.correct && mode !== 'amend' && mode !== 'reversal')
    ? await readReceipt(f, base.operation)
    : undefined
  const m = { ...meta, receipt: attachment?.id }
  let command: Command
  switch (mode) {
    case 'purchase':
      command = purchaseCommand(f, m, choices)
      break
    case 'income':
    case 'refund':
    case 'cashback':
      command = creditCommand(f, m, mode, choices)
      break
    case 'transfer':
      command = transferCommand(f, m)
      break
    case 'valuation':
    case 'adjustment':
      command = balanceCommand(f, m, mode)
      break
    case 'card-payment':
      command = cardPaymentCommand(f, m, choices.statements, choices.purchase)
      break
    case 'lend':
    case 'borrow':
    case 'settle-in':
    case 'settle-out':
      command = personCommand(f, m, mode, choices)
      break
    case 'loan-draw':
      command = loanDrawCommand(f, m)
      break
    case 'amend':
    case 'reversal':
      command = changeCommand(m, mode, choices.purchase)
      break

    default:
      throw new Error('Choose an entry type.')
  }
  return { command: choices.correct ? correction(command, meta, choices.dup) : command, attachment }
}
