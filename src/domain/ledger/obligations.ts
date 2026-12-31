import type { Account, Claim, Id, Obligation, Share } from '../core/model'
import { integer, sum } from '../core/math'
export const shareId = (purchase: Id, person: Id) => 'share:' + purchase.length + ':' + purchase + ':' + person
export const openShare = (s: Share) => sum([s.amount, -s.refunded, -s.settled])
export const makeShare = (q: Claim, s: Share, day: string, description: string): Obligation => ({
  type: 'obligation',
  id: shareId(q.id, s.person),
  person: s.person,
  source: q.id,
  day,
  label: description,
  kind: 'share',
  original: s.amount,
  remaining: q.reversed ? 0 : openShare(s),
  purchase: q.id,
})
export function exposureChange(a: Account, old: number, next: number) {
  const recv = a.receivable ?? Math.max(0, a.balance),
    pay = a.payable ?? Math.max(0, -a.balance)
  a.receivable = sum([recv, -Math.max(0, old), Math.max(0, next)])
  a.payable = sum([pay, -Math.max(0, -old), Math.max(0, -next)])
  integer(a.receivable)
  integer(a.payable)
  if (a.receivable < 0 || a.payable < 0) throw new Error('The separate person balances need a ledger integrity check.')
}
