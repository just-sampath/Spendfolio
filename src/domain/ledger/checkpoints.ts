import type { Account, Claim, Document, Entry, Id, Patch, Reader, Day, Leg, Reconciliation, Paise } from '../core/model'
import { canonical, must, sum } from '../core/math'
import { sourceLineage } from '../statements/statement-attribution'
import { shareId } from './obligations'

/** A checked absolute balance is an accounting-date checkpoint, even when the
 * reported amount already matched and there was no adjustment posting. The
 * whole operation's cumulative signed change through each date must be zero. */
/** A nonzero reconciliation continues to be authoritative only while its
 * exact adjustment is active. Deleting/replacing that movement preserves the
 * audit document, not the old checked-balance assertion. A zero-delta check
 * has no posting to delete, and remains authoritative on its own. */
export async function activeAbsoluteCheckpoints(r: Reader, account: Id): Promise<Reconciliation[]> {
  const docs = r.related
    ? await r.related<Reconciliation>('reconciliation', 'account', account)
    : (await r.list<Reconciliation>('reconciliation')).filter((d) => d.account === account)
  const active: Reconciliation[] = []
  for (const d of docs) {
    if (!d.entry) {
      active.push(d)
      continue
    }
    const current = await sourceLineage(r, d.entry)
    if (!current) continue
    const original = await r.entry(d.entry),
      liveEntry = current === d.entry ? original : await r.entry(current)
    if (
      original &&
      liveEntry &&
      original.day === liveEntry.day &&
      canonical(original.legs) === canonical(liveEntry.legs)
    )
      active.push(d)
  }
  return active
}
export async function blockingAbsoluteCheckpoints(
  r: Reader,
  effects: Iterable<{ day: Day; legs: readonly Leg[] }>,
): Promise<string[]> {
  const byAccount = new Map<Id, Map<Day, Paise>>()
  for (const e of effects)
    for (const l of e.legs)
      if (l.delta && !l.account.startsWith('@')) {
        const changes = byAccount.get(l.account) ?? new Map<Day, Paise>()
        changes.set(e.day, sum([changes.get(e.day) ?? 0, l.delta]))
        byAccount.set(l.account, changes)
      }
  const blocked = new Set<string>()
  for (const [account, changes] of byAccount) {
    const deltas = [...changes].filter(([, n]) => n).sort(([a], [b]) => a.localeCompare(b))
    if (!deltas.length) continue
    const checks = await activeAbsoluteCheckpoints(r, account)
    let next = 0,
      net = 0
    for (const checkpoint of checks.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
      while (next < deltas.length && deltas[next][0] <= checkpoint.day) {
        net = sum([net, deltas[next][1]])
        next++
      }
      if (!net) continue
      const a = await r.document<Account>(account)
      blocked.add(
        (a?.name ?? 'An affected account') +
          ' has a later balance checkpoint on ' +
          checkpoint.day +
          (checkpoint.note ? ' (' + checkpoint.note.slice(0, 100) + ')' : '') +
          '.',
      )
    }
  }
  return [...blocked].sort()
}
/** Before publishing the atomic statement effect, compare exact journal legs
 * against their pre-operation state, not transient reversals or labels. */
export async function assertStatementCheckpoints(r: Reader, patch: Patch): Promise<void> {
  const changes: { day: Day; legs: Leg[] }[] = []
  for (const e of patch.entries ?? (patch.entry ? [patch.entry] : [])) {
    const prior = await r.entry(e.id)
    if (prior && prior.day === e.day && canonical(prior.legs) === canonical(e.legs)) continue
    if (prior) changes.push({ day: prior.day, legs: prior.legs.map((l) => ({ ...l, delta: -l.delta })) })
    changes.push({ day: e.day, legs: e.legs })
  }
  const blocked = await blockingAbsoluteCheckpoints(r, changes)
  must(!blocked.length, blocked.join(' '))
}

/** Recognize later dependencies before simulating any destructive change. The
 * normal writer also checks the same underlying claims in each inverse step. */
export async function statementExternalDependents(
  r: Reader,
  entries: Iterable<Entry>,
  excluded: ReadonlySet<Id>,
  _options?: { from?: Day; cards?: ReadonlySet<Id>; ignoreBill?: Id },
): Promise<string[]> {
  const result = new Set<string>(),
    effects = [...entries],
    ownedSettlements = new Map<Id, Paise>()
  for (const e of effects)
    for (const a of e.allocations ?? [])
      if (a.amount > 0) ownedSettlements.set(a.obligation, sum([ownedSettlements.get(a.obligation) ?? 0, a.amount]))
  const removingPlans = new Set(
    effects.flatMap((e) => ((e.kind === 'emi-convert' || e.kind === 'emi-adopt') && e.linked ? [e.linked] : [])),
  )
  for (const e of effects) {
    if (e.kind === 'purchase') {
      const q = await r.document<Claim>(e.id)
      const related = <T extends Document>(kind: T['type'], field: string) =>
        r.related
          ? r.related<T>(kind, field, e.id)
          : r
              .list<T>(kind)
              .then((rows) => rows.filter((d) => (d as unknown as Record<string, unknown>)[field] === e.id))
      // Some cashback is linked after posting; a category alone is not proof.
      if (q?.refunded || q?.cashback || q?.shares.some((p) => p.settled)) {
        const links = await related<import('../core/model').CashbackLink>('cashback-link', 'purchase')
        const linked = new Set(links.map((l) => l.entry))
        const owned = effects.filter((m) => m.linked === e.id || linked.has(m.id))
        const refund = sum(owned.filter((m) => m.kind === 'refund').map((m) => m.amount))
        const cashback = sum(owned.filter((m) => m.kind === 'cashback').map((m) => m.amount))
        // A friend can settle a share directly by repaying the card. Only
        // exact amounts against this share's obligation cover a dependency.
        const externalShare = q.shares.some((p) => p.settled > (ownedSettlements.get(shareId(q.id, p.person)) ?? 0))
        if (q.refunded > refund || q.cashback > cashback || externalShare)
          result.add(e.label + ' has a refund, cashback or reimbursement linked later.')
      }
      if (q?.plans.some((id) => !excluded.has(id) && !removingPlans.has(id)))
        result.add(e.label + ' has a repayment plan linked later.')
    }
  }
  // Journal-level checkpoint protection is evaluated once against the complete net patch.
  return [...result].sort()
}
