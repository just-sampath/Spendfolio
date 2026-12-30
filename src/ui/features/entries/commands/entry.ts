import type { Command, Entry, Claim, SimpleCommand, Statement, Subscription, Holding } from '../../../../domain/model'
import { must, parseMoney, sum } from '../../../../domain/math'
import { occurrencePaid, renewalDue } from '../../../../domain/ledger/renewals'
import type { FormBase } from './meta'
import { formMeta } from './meta'
import { value, optional, amount, readFunding, readStatementCredit, readReceipt } from './read'
import type { Ledger } from '../../../../data/repository'

export const inPrintedBill = 'in-printed-bill'
/** Only its owner knows which side of the close a closing-day payment fell on. */
export const billChoice = (f: FormData, card: string, day: string, statements: Statement[]) => {
  const choice = optional(f, 'statement'),
    closed = statements.find((s) => s.card === card && s.close === day)
  if (choice === inPrintedBill) return closed ? { beforeClose: true as const } : {}
  if (closed && !choice)
    throw new Error(
      closed.name +
        ' closed on this date. Under Link statement, choose that bill if you paid after it closed, or “Already in the bill that closed that day”.',
    )
  return { statement: choice }
}

type PostingMeta = ReturnType<typeof formMeta> & { receipt?: string }
interface PurchaseChoices {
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
  purchase?: string
  claim?: Claim
  refundReady: boolean
  manualRefund: boolean
}

async function purchaseCommand(
  f: FormData,
  m: PostingMeta,
  reader: Pick<Ledger, 'recorded'>,
  choices: PurchaseChoices,
): Promise<Command> {
  const { sub, insurance, renewed, dup, useReward, discount, rewardCard, rewardPoints } = choices
  const gross = amount(f, 'amount'),
    net = useReward ? gross - (discount ?? NaN) : gross
  must(
    Number.isSafeInteger(net) && net >= 0,
    'Enter valid points and checkout amount; discount cannot exceed checkout.',
  )
  const funding = net === 0 ? [] : readFunding(f, net)
  must(
    sum(funding.map((x) => x.amount)) === net,
    useReward
      ? 'Split funding amounts must add up to the net expense.'
      : 'Split funding amounts must add up to the full expense.',
  )
  const portions = f.getAll('share-value')
  // A corrected renewal pays the date it paid before, unless a later one was recorded since.
  const schedule = sub ?? insurance,
    before = renewed && dup && !dup.occurrence ? await reader.recorded(dup.id) : undefined
  const again =
      renewed && dup && schedule && !(sub && sub.status !== 'active') ? renewalDue(dup, schedule, before) : undefined,
    due = renewed ? (again ?? (dup && occurrencePaid(dup, before)?.due)) : schedule?.next
  const nextCycle = f
    .getAll('next-cycle')
    .map(String)
    .filter((card) => funding.some((x) => x.account === card))
  return {
    ...m,
    type: 'purchase',
    funding,
    ...(useReward ? { checkout: gross, redemption: { card: rewardCard, points: Number(rewardPoints) } } : {}),
    category: value(f, 'category'),
    project: optional(f, 'project'),
    shares: f.getAll('share-person').map((x, i) => ({ person: String(x), amount: parseMoney(String(portions[i])) })),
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
  f: FormData,
  m: PostingMeta,
  mode: 'income' | 'refund' | 'cashback',
  choices: CreditChoices,
): Command {
  const { claim, refundReady, manualRefund } = choices
  const purchase = choices.purchase ?? optional(f, 'purchase-id') ?? optional(f, 'purchase')
  if (mode === 'refund')
    must(claim && refundReady && claim.id === purchase, 'Read the original purchase before recording this refund.')
  return {
    ...m,
    type: mode,
    account: value(f, 'account'),
    amount: amount(f, 'amount'),
    purchase,
    statementCredit: mode === 'cashback' ? readStatementCredit(f) : undefined,
    category: optional(f, 'refund-category'),
    allocation:
      mode === 'refund' && manualRefund
        ? {
            own: amount(f, 'own-refund'),
            shares: (claim?.shares ?? []).map((share) => ({
              person: share.person,
              amount: amount(f, 'refund-' + share.person),
            })),
          }
        : undefined,
  }
}

function transferCommand(f: FormData, m: PostingMeta): Command {
  return {
    ...m,
    type: 'transfer',
    from: value(f, 'from'),
    to: value(f, 'to'),
    amount: amount(f, 'amount'),
  }
}

function balanceCommand(f: FormData, m: PostingMeta, mode: 'valuation' | 'adjustment'): Command {
  return {
    ...m,
    type: mode,
    account: value(f, 'account'),
    amount: amount(f, 'amount'),
    absolute: mode === 'valuation',
  }
}

function cardPaymentCommand(f: FormData, m: PostingMeta, statements: Statement[], purchase?: string): Command {
  return {
    ...m,
    type: 'card-payment',
    card: value(f, 'card'),
    funding: readFunding(f),
    ...billChoice(f, value(f, 'card'), m.day, statements),
    purchase: purchase ?? optional(f, 'purchase-id') ?? optional(f, 'purchase'),
  }
}

function personCommand(
  f: FormData,
  m: PostingMeta,
  mode: 'lend' | 'borrow' | 'settle-in' | 'settle-out',
  choices: { purchase?: string; obligation?: string },
): Command {
  return {
    ...m,
    type: mode,
    account: value(f, 'account'),
    person: value(f, 'person'),
    amount: amount(f, 'amount'),
    obligation: choices.obligation,
    purchase: mode.startsWith('settle')
      ? (choices.purchase ?? optional(f, 'purchase-id') ?? optional(f, 'purchase'))
      : undefined,
  }
}

function loanDrawCommand(f: FormData, m: PostingMeta): Command {
  return {
    ...m,
    type: 'loan-draw',
    loan: value(f, 'loan'),
    account: value(f, 'account'),
    amount: amount(f, 'amount'),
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
  f: FormData,
  base: FormBase,
  reader: Pick<Ledger, 'recorded'>,
  choices: PurchaseChoices &
    CreditChoices & { mode: string; obligation?: string; statements: Statement[]; correct: boolean },
) {
  const mode = choices.mode
  const meta = formMeta(f, base, mode !== 'amend')
  const attachment = await readReceipt(f, base.operation)
  const m = { ...meta, receipt: attachment?.id }
  let command: Command
  switch (mode) {
    case 'purchase':
      command = await purchaseCommand(f, m, reader, choices)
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
