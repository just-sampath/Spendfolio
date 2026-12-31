import type { Claim, Entry, Id, Obligation } from '../core/model'
import { must, sum } from '../core/math'
import { exposureChange, openShare, shareId } from './obligations'
import type { Write } from './write'

export const addObligation = async (write: Write, o: Obligation) => {
  const old = await write.reading<Obligation>(o.id)
  const a = await write.account(o.person, ['person'])
  exposureChange(a, old?.remaining ?? 0, o.remaining)
  write.put(a)
  write.put(o)
}
export const refreshShare = async (write: Write, q: Claim, s: Claim['shares'][number]) => {
  const id = shareId(q.id, s.person)
  const old = await write.reading<Obligation>(id)
  must(old, 'This purchase share must be entered in the obligations index before settlement.')
  await addObligation(write, { ...old, remaining: q.reversed ? 0 : openShare(s) })
}
export const sameDebts = async (
  write: Write,
  allocations: NonNullable<Entry['allocations']>,
  person: Id,
  amount: number,
) => {
  const applied = new Map<Id, number>()
  for (const a of allocations) {
    const o = await write.reading<Obligation>(a.obligation)
    if (o?.person !== person) continue
    const q = o.purchase ? await write.reading<Claim>(o.purchase) : undefined,
      share = q?.shares.find((s) => s.person === person)
    // A refund may have come after the share was settled, so only the share limits it.
    const fits = q
      ? !q.reversed && share && share.settled + a.amount >= 0 && share.settled + a.amount <= share.amount
      : Math.sign(o.remaining) === Math.sign(a.amount) && Math.abs(o.remaining) >= Math.abs(a.amount)
    if (!fits) return undefined
    applied.set(o.id, Math.abs(a.amount))
  }
  return applied.size && sum(applied.values()) === amount ? applied : undefined
}
export const settle = async (
  write: Write,
  person: Id,
  amount: number,
  incoming: boolean,
  reference?: Id,
  purchase?: Id,
  entry?: Entry,
) => {
  let candidates: Obligation[]
  // Without a chosen debt, the oldest is settled first. A restored settlement
  // returns to the debts it had settled, unless something else has settled them.
  const exact = write.was?.allocations && (await sameDebts(write, write.was.allocations, person, amount))
  if (exact)
    candidates = await Promise.all([...exact.keys()].map((id) => write.requireDoc<Obligation>(id, 'obligation')))
  else if (purchase) {
    const id = shareId(purchase, person)
    must(!reference || reference === id, 'The selected obligation does not belong to this purchase share.')
    candidates = [await write.requireDoc<Obligation>(id, 'obligation')]
  } else if (reference) candidates = [await write.requireDoc<Obligation>(reference, 'obligation')]
  else candidates = await write.related<Obligation>('obligation', 'person', person)
  if (!exact)
    candidates = candidates
      .filter(
        (o) => o.day <= write.command.day && o.person === person && (incoming ? o.remaining > 0 : o.remaining < 0),
      )
      .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
  must(
    exact || sum(candidates.map((o) => Math.abs(o.remaining))) >= amount,
    'This settlement exceeds the outstanding balance or share in that direction.',
  )
  let left = amount
  for (const o of candidates) {
    if (!left) break
    const applied = exact?.get(o.id) ?? Math.min(left, Math.abs(o.remaining))
    left -= applied
    if (o.purchase) {
      const q = await write.requireDoc<Claim>(o.purchase, 'claim')
      const s = q.shares.find((s) => s.person === person)
      must(s && !q.reversed, 'This purchase share is unavailable.')
      s.settled = sum([s.settled, incoming ? applied : -applied])
      write.put(q)
      if (entry && q.project) {
        const rows = (entry.projectSettlements ??= [])
        const existing = rows.find((x) => x.project === q.project)
        if (existing) existing.amount = sum([existing.amount, incoming ? applied : -applied])
        else rows.push({ project: q.project, amount: incoming ? applied : -applied })
      }
      if (entry && (exact ? write.was!.linked === q.id : candidates.length === 1) && entry.kind !== 'emi-payment') {
        entry.project = q.project
        entry.linked = q.id
      }
    }
    await addObligation(write, { ...o, remaining: o.remaining + (incoming ? -applied : applied) })
    if (entry) (entry.allocations ??= []).push({ obligation: o.id, amount: incoming ? applied : -applied })
  }
}
export const creditClaim = async (write: Write, q: Claim, n: number, day: string) => {
  const purchase = await write.reader.entry(q.id)
  must(
    purchase && purchase.kind === 'purchase' && day >= purchase.day && !q.reversed && n <= q.total - q.cashback,
    'Linked cashback must follow an active purchase and cannot exceed its remaining paid amount.',
  )
  q.cashback = sum([q.cashback, n])
  write.put(q)
}
