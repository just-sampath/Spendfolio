import type { ReviewFlag } from '../../../domain/statement-reconciliation-work'
import { dateName, fmt } from '../../../domain/math'
import type { EmiPart, ReviewAction, ReviewPosting } from '../../../domain/statement-reconciliation'
import type { StatementSessionCommand } from '../../../domain/statement-session'
import type { StatementImportRow } from '../../../domain/statement-import'
import { staleReview } from '../../../data/repository'
import { errorText } from '../../shared/errors'

export const statusNames = {
  staged: 'Staged only',
  'in-review': 'In review',
  'needs-attention': 'Needs attention',
  reconciled: 'Reconciled',
}
export const rowNames = {
  open: 'Unreviewed',
  deferred: 'Deferred',
  skipped: 'Skipped',
  linked: 'Linked',
  posted: 'Posted',
  'movement-changed': 'Link needs review',
}
export const flags: Record<ReviewFlag, string> = {
  'source-gaps': 'The PDF still has extraction gaps or source warnings.',
  'source-unverified': 'The printed figures cannot be independently checked for this layout.',
  'source-difference': 'The extracted statement totals disagree with the printed figures.',
  'source-summary-only': 'The summary has extra charges without independently mapped transaction lines.',
  'cycle-overlap': 'The confirmed dates overlap another bill.',
  'row-date-outside-cycle': 'One or more source rows are dated outside the confirmed cycle.',
  'unresolved-rows': 'Some source rows are not linked to active movements.',
  'unmatched-ledger': 'Some card movements in this cycle are not in the reviewed source.',
  'later-opening': 'This card’s opening balance is dated after this cycle began, so it may already include these rows.',
  'prior-balance-difference': 'The opening ledger balance differs from the previous balance printed by the issuer.',
  'closing-difference': 'The live closing balance differs from the printed total due.',
  'bill-unlinked': 'No bill is attached to this review.',
  'bill-changed': 'The attached bill was withdrawn or its printed amounts or dates have changed.',
  'bill-rounding-unconfirmed': 'The saved bill has an issuer adjustment that has not been confirmed in this review.',
  'bill-conflict': 'A bill exists for these dates but its printed amount, minimum or due date differs.',
}
export const entryType: Record<ReviewPosting['kind'], string> = {
  purchase: 'Purchase',
  fees: 'Standalone fee or interest',
  payment: 'Card payment',
  refund: 'Purchase refund',
  cashback: 'Separate cashback',
  'reward-credit': 'Reward points redeemed to card',
  emi: 'Billed EMI',
  'emi-tax': 'GST on earlier EMI interest',
}
export const names: Record<EmiPart, string> = {
  principal: 'Principal',
  interest: 'Interest',
  interestGst: 'GST on interest',
  fee: 'Fees',
  feeGst: 'GST on fees',
  adjustment: 'Issuer rounding',
}
export const format = (n?: number) => (n === undefined ? 'Not available' : fmt(n))
export const signed = (n: number) => (n > 0 ? '+' + fmt(n) : fmt(n))
export const day = (x?: string) => (x ? dateName(x, true) : 'Not read')
export const number = (id: string) => id.slice(4)
export const charge = (row: StatementImportRow) => row.direction === 'charge'
export const blocked = (error: unknown) => errorText(error) === staleReview

export type Save = (a: ReviewAction, notice: string) => Promise<boolean>
export type Session = (a: StatementSessionCommand['action'], notice: string) => Promise<boolean>
