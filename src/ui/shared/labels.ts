import type { Account, Entry } from '../../domain/model'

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
/** How an entry was taken out of the totals, including by an earlier version. */
export const voidedAs = (e: Entry, marks: ReadonlyMap<string, 'corrected' | 'reversed'>) =>
  e.voided?.how ?? marks.get(e.id)
export const voidedNames = { corrected: 'Corrected', reversed: 'Reversed', deleted: 'Deleted' }
