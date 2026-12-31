import type { EventKind, SimpleCommand } from '../core/model'

const standaloneKinds = [
  'purchase',
  'transfer',
  'income',
  'adjustment',
  'valuation',
] as const satisfies readonly SimpleCommand['type'][]
/** Entries that depend on no other record. Only these can be corrected, entered in
 * a batch, or reversed on a later date. */
export const isStandalone = (kind: EventKind): kind is (typeof standaloneKinds)[number] =>
  (standaloneKinds as readonly EventKind[]).includes(kind)
/** Postings that can be taken back as if they had never been entered. */
export const undoable = new Set<EventKind>([
  ...standaloneKinds,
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
