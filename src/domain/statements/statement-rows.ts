import type { Day, Entry, Id } from '../core/model'
import type { StatementImportRow } from './statement-import'
import type { ReviewKind } from './statement-reconciliation'
import { cardDelta, paidCard } from './statements'

export const signedRow = (row: StatementImportRow) => (row.direction === 'credit' ? row.amount : -row.amount)
export function movementKind(e: Entry, card: Id): ReviewKind | undefined {
  switch (e.kind) {
    case 'purchase':
      return e.category === 'fees' ? 'fees' : 'purchase'
    case 'card-payment':
      return 'payment'
    // Older direct EMIs combine the card credit and separate finance costs.
    // Only a positive movement to this actual repayment account is evidence.
    case 'emi-payment':
      return paidCard(e) === card && cardDelta(e, card) > 0 ? 'payment' : undefined
    case 'refund':
      return 'refund'
    case 'cashback':
      return 'cashback'
    case 'reward-credit':
      return 'reward-credit'
    case 'emi-bill':
    case 'emi-close':
      return 'emi'
    case 'emi-tax':
      return 'emi-tax'
    case 'emi-convert':
      return 'emi-conversion'
    case 'emi-offset':
      return 'emi-offset'
  }
}
export const dayDistance = (a: Day, b: Day) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000

export const isRewardCreditText = (text: string) =>
  /\b(?:reward\s+(?:points|redemption)|points\s+(?:redemption|redeemed)|redeemed\s+(?:reward\s+)?points)\b/i.test(text)
