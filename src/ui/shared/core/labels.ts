import type { Account, Entry, Holding, Obligation, Rewards, Subscription } from '../../../domain/core/model'

export const accountLabels: Record<Account['kind'], string> = {
  bank: 'Bank account',
  wallet: 'Wallet',
  cash: 'Cash',
  card: 'Credit card',
  loan: 'Loan',
  person: 'Person',
  investment: 'Investment',
  fd: 'Fixed deposit',
  insurance: 'Insurance',
}
export const entryNames: Record<Entry['kind'], string> = {
  purchase: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  opening: 'Opening balance',
  adjustment: 'Adjustment',
  refund: 'Refund',
  cashback: 'Cashback',
  'reward-credit': 'Reward statement credit',
  'card-payment': 'Card payment',
  lend: 'Lent',
  borrow: 'Borrowed',
  'settle-in': 'Reimbursement',
  'settle-out': 'Repaid',
  'loan-draw': 'Loan draw',
  'loan-contribution': 'Loan contribution',
  'emi-payment': 'EMI payment',
  valuation: 'Valuation',
  reversal: 'Reversal',
  'emi-convert': 'EMI conversion',
  'emi-bill': 'EMI statement charge',
  'emi-offset': 'EMI cashback adjustment',
  'emi-close': 'EMI closure',
  'emi-adopt': 'Opening EMI debt',
  'emi-tax': 'Delayed EMI interest GST',
  'statement-rounding': 'Issuer rounding adjustment',
}
export const obligationLabels: Record<Obligation['kind'], string> = {
  share: 'Shared cost',
  lend: 'Money lent',
  borrow: 'Money borrowed',
  opening: 'Opening balance',
  adjustment: 'Balance adjustment',
}
export const rewardLabels: Record<Rewards['kind'], string> = {
  earn: 'Points earned',
  adjust: 'Points adjusted',
  expire: 'Points expired',
  checkout: 'Used at checkout',
  'statement-credit': 'Redeemed to statement',
  return: 'Points returned',
}
export const cadenceLabels: Record<NonNullable<Holding['cadence']> | Subscription['cadence'], string> = {
  once: 'One-time',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
}
export const subscriptionStatusLabels: Record<Subscription['status'], string> = {
  active: 'Pending',
  paused: 'Paused',
  cancelled: 'Cancelled',
}
export const voidedNames = { corrected: 'Corrected', reversed: 'Reversed', deleted: 'Deleted' }
