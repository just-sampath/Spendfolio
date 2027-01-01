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
/** The name in the middle of a line. */
export const entryNameInline = (kind: Entry['kind']) =>
  entryNames[kind].toLowerCase().replace(/\b(emi|gst)\b/g, (word) => word.toUpperCase())
export const cadenceNames: Record<Subscription['cadence'] | NonNullable<Holding['cadence']>, string> = {
  once: 'Once',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
}
export const obligationNames: Record<Obligation['kind'], string> = {
  share: 'Shared cost',
  lend: 'Lent',
  borrow: 'Borrowed',
  opening: 'Opening balance',
  adjustment: 'Adjustment',
}
export const rewardNames: Record<Rewards['kind'], string> = {
  earn: 'Earned',
  adjust: 'Adjusted',
  expire: 'Expired',
  checkout: 'Used at checkout',
  'statement-credit': 'Statement credit',
  return: 'Returned',
}
export const voidedNames = { corrected: 'Corrected', reversed: 'Reversed', deleted: 'Deleted' }
