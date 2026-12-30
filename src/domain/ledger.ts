import type { Command, Entry, Patch, Reader } from './model'
import { key, label, must, today, validDay, validTime } from './math'
import { planAccount, planCatalog, planSavedRecord, planRemoveBudget, planAmend } from './ledger/records'
import type { CommandOf, Write, Planned } from './ledger/write'
import { startWrite, finishWrite } from './ledger/write'
import {
  planEmiAdopt,
  planEmiTax,
  planEmiConvert,
  planIssuerCharge,
  planEmiOffset,
  planRequote,
} from './ledger/issuer-emi'
import { planStatementImport, planStatementImportDiscard } from './ledger/statement-imports'
import {
  planPurchase,
  planIncome,
  planRefundOrCashback,
  planTransfer,
  planBalanceChange,
  planCashbackExpectation,
  planLinkCashback,
} from './ledger/everyday'
import {
  planStatement,
  planStatementWithdraw,
  planBillLink,
  planCardClosingPreference,
  planStatementPaymentAllocation,
  planCardPayment,
} from './ledger/bills'
import { planRewardProgram, planReward, planRewardCredit } from './ledger/rewards'
import { planPersonMovement } from './ledger/people'
import { planLoanDraw, planLoanContribution, planLoanRevise } from './ledger/loans'
import { planRepaymentPlan, planPlanCancel, planEmiPayment } from './ledger/repayments'
import { planReversal } from './ledger/reversal'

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
type PlannedType = Exclude<
  Command['type'],
  | 'batch'
  | 'correct'
  | 'delete'
  | 'restore'
  | 'receipt-add'
  | 'receipt-remove'
  | 'statement-review'
  | 'statement-session'
  | 'statement-preferences'
>
/** Every command that writes to the journal has one planner. A missing one does not compile. */
const planners: { [Type in PlannedType]: (write: Write, command: CommandOf<Type>) => Planned } = {
  account: planAccount,
  catalog: planCatalog,
  save: planSavedRecord,
  'statement-import': planStatementImport,
  'statement-import-reactivate': planStatementImport,
  'statement-import-discard': planStatementImportDiscard,
  'remove-budget': planRemoveBudget,
  purchase: planPurchase,
  income: planIncome,
  refund: planRefundOrCashback,
  cashback: planRefundOrCashback,
  transfer: planTransfer,
  reconcile: planBalanceChange,
  adjustment: planBalanceChange,
  valuation: planBalanceChange,
  statement: planStatement,
  'statement-withdraw': planStatementWithdraw,
  'bill-link': planBillLink,
  'card-closing-preference': planCardClosingPreference,
  'statement-payment-allocation': planStatementPaymentAllocation,
  'card-payment': planCardPayment,
  'reward-program': planRewardProgram,
  reward: planReward,
  'reward-credit': planRewardCredit,
  'cashback-expectation': planCashbackExpectation,
  'link-cashback': planLinkCashback,
  borrow: planPersonMovement,
  lend: planPersonMovement,
  'settle-in': planPersonMovement,
  'settle-out': planPersonMovement,
  'loan-draw': planLoanDraw,
  'loan-contribution': planLoanContribution,
  'loan-revise': planLoanRevise,
  plan: planRepaymentPlan,
  'plan-cancel': planPlanCancel,
  'emi-payment': planEmiPayment,
  'emi-adopt': planEmiAdopt,
  'emi-tax': planEmiTax,
  'emi-convert': planEmiConvert,
  'emi-bill': planIssuerCharge,
  'emi-close': planIssuerCharge,
  'emi-offset': planEmiOffset,
  amend: planAmend,
  reversal: planReversal,
  requote: planRequote,
}

/** `was` is the deleted entry that this command brings back. Whatever was settled
 * about it after it was recorded comes back as it stood, not as a new entry would. */
export async function planWrite(reader: Reader, command: Command, was?: Entry): Promise<Patch> {
  key(command.id)
  validDay(command.day)
  label(command.label)
  if (command.time !== undefined) validTime(command.time)
  must(
    command.timeFilled === undefined || (command.timeFilled === true && command.time !== undefined),
    'A filled time must still be valid.',
  )
  must(command.issuerImport === undefined || command.issuerImport === true, 'Issuer date provenance is invalid.')
  if (command.manual && (manualActual.has(command.type) || (command.type === 'account' && command.opening !== 0)))
    must(command.time !== undefined, 'Enter the local transaction time.')
  must(
    command.day <= today(),
    'Future actual postings are not allowed. Record future commitments in a schedule or subscription instead.',
  )
  if (command.note) label(command.note, 2000)
  if (command.merchant) label(command.merchant)
  if (command.receipt) key(command.receipt)
  if (command.tags) {
    must(command.tags.length <= 16, 'Choose up to 16 tags.')
    command.tags.forEach((t) => label(t, 60))
  }
  const plan = (planners as Partial<Record<Command['type'], (write: Write, command: never) => Planned>>)[command.type]
  if (!plan || !Object.hasOwn(planners, command.type)) throw new Error('Unknown posting type.')
  const write = startWrite(reader, command, was)
  return (await plan(write, command as never)) ?? finishWrite(write)
}
