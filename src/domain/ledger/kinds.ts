import type { EventKind } from '../model'

/** Postings that can be taken back as if they had never been entered. */
export const undoable = new Set<EventKind>([
  'purchase',
  'transfer',
  'income',
  'adjustment',
  'valuation',
  'card-payment',
  'refund',
  'cashback',
  'lend',
  'borrow',
  'settle-in',
  'settle-out',
  'loan-draw',
])
export const statementEmiUndoKinds: EventKind[] = ['emi-adopt', 'emi-convert', 'emi-bill', 'emi-tax', 'reward-credit']
