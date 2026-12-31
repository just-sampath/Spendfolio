import { integer, must, sum } from '../../domain/core/math'
import { liquidKinds } from '../../domain/core/model'
import { direction } from '../../domain/statements/statements'
import { makeShare } from '../../domain/ledger/obligations'
import { need, fail, eq, plus } from './integrity-book'
import type { Entry, Obligation, Id } from '../../domain/core/model'
import type { Book, Legs } from './integrity-book'

export function expectPersonBalance(book: Book, e: Entry, { real }: Legs) {
  const { expectedObligations } = book
  const id = (e.kind === 'opening' ? 'opening:' : 'adjustment:') + e.id
  expectedObligations.set(id, {
    type: 'obligation',
    id,
    person: real[0].account,
    source: e.id,
    day: e.day,
    label: e.label,
    kind: e.kind === 'opening' ? 'opening' : 'adjustment',
    original: real[0].delta,
    remaining: real[0].delta,
  })
}

export function checkPersonMovement(book: Book, e: Entry, legs: Legs) {
  const { expectedObligations, kindOf } = book
  const { real, virtual, pos, neg } = legs
  need(
    !virtual.length &&
      real.length === 2 &&
      pos.length === 1 &&
      neg.length === 1 &&
      pos[0].delta === e.amount &&
      neg[0].delta === -e.amount,
    'Invalid person settlement.',
  )
  const person = real.find((l) => kindOf(l) === 'person')
  need(
    person && person.account === e.person && real.some((l) => liquidKinds.includes(kindOf(l))),
    'Invalid person account link.',
  )
  const incoming = e.kind === 'borrow' || e.kind === 'settle-in'
  need(person!.delta === (incoming ? -e.amount : e.amount), 'Person movement has the wrong direction.')
  if (e.kind === 'borrow' || e.kind === 'lend') {
    const id = 'obligation:' + e.id
    expectedObligations.set(id, {
      type: 'obligation',
      id,
      person: person!.account,
      source: e.id,
      day: e.day,
      label: e.label,
      kind: e.kind,
      original: person!.delta,
      remaining: person!.delta,
    })
  }
}

export function checkAllocations(book: Book, e: Entry, { real }: Legs) {
  const { obligations, allocated, claim, kindOf } = book
  const personDeltas = new Map(real.filter((l) => kindOf(l) === 'person').map((l) => [l.account, l.delta]))
  if (e.allocations?.length) {
    const allocatedPeople = new Map<Id, number>(),
      projects = new Map<Id, number>()
    for (const a of e.allocations) {
      integer(a.amount)
      need(a.amount !== 0, 'Zero obligation settlement.')
      const o = obligations.get(a.obligation)
      must(o && o.day <= e.day, fail('Invalid obligation settlement link.'))
      need(
        o.kind === 'share' || Math.sign(a.amount) * direction(e) === Math.sign(o.original),
        'A standalone obligation was settled in the wrong direction.',
      )
      plus(allocated, a.obligation, a.amount)
      plus(allocatedPeople, o.person, -a.amount)
      if (o.purchase) {
        const s = claim(o.purchase)
        plus(s.settled, o.person, a.amount)
        if (s.q.project) plus(projects, s.q.project, a.amount)
      }
    }
    need(
      eq(Object.fromEntries(allocatedPeople), Object.fromEntries(personDeltas)),
      'Obligation allocations do not equal the actual money movement.',
    )
    if (e.projectSettlements || projects.size)
      need(
        eq(
          Object.fromEntries(projects),
          Object.fromEntries((e.projectSettlements ?? []).map((x) => [x.project, x.amount])),
        ),
        'Project recovery does not agree with its separate claims.',
      )
  } else if (['settle-in', 'settle-out', 'emi-payment', 'card-payment'].includes(e.kind) && personDeltas.size) {
    need(false, 'A person settlement is missing its ownership allocation.')
  }
}

/** Claims, separate obligations and account balances against the journal. */
export function checkDebts(book: Book) {
  const { accounts, claims, obligations, expectedObligations, allocated, loanReversals, totals } = book
  const obligationsByPerson = new Map<Id, Obligation[]>()
  for (const s of claims.values()) {
    const q = s.q
    need(
      !q.reversed || (!q.refunded && !q.cashback && !q.plans.length && q.shares.every((s) => !s.settled)),
      'A reversal cannot erase a dependent purchase or settled share.',
    )
    need(
      Boolean(s.purchase) &&
        s.refund === q.refunded &&
        s.ownRefund === q.ownRefunded &&
        s.cashback === q.cashback &&
        Boolean(q.reversed) === s.reversed,
      'Claim totals differ from the source journal.',
    )
    for (const share of q.shares) {
      need(
        (s.shareRefund.get(share.person) ?? 0) === share.refunded &&
          (s.settled.get(share.person) ?? 0) === share.settled,
        'Claim refund or settlement history differs from ownership.',
      )
      const o = makeShare(q, share, s.purchase!.day, s.purchase!.label)
      expectedObligations.set(o.id, o)
    }
  }
  for (const o of expectedObligations.values()) {
    if (o.kind !== 'share') {
      const applied = allocated.get(o.id) ?? 0
      need(
        !applied || (Math.sign(applied) === Math.sign(o.original) && Math.abs(applied) <= Math.abs(o.original)),
        'A standalone obligation was overpaid or crossed into the opposite direction.',
      )
      o.remaining = loanReversals.has(o.id) ? 0 : sum([o.original, -applied])
    }
    const stored = obligations.get(o.id)
    need(
      stored &&
        stored.person === o.person &&
        stored.source === o.source &&
        stored.kind === o.kind &&
        stored.original === o.original &&
        stored.remaining === o.remaining,
      'Separate obligation does not agree with its movements.',
    )
    ;(
      obligationsByPerson.get(o.person) ?? (obligationsByPerson.set(o.person, []), obligationsByPerson.get(o.person)!)
    ).push(o)
  }
  for (const a of accounts.values()) {
    need(a.balance === (totals.get(a.id) ?? 0), 'Account balance differs from the source journal.')
    if (a.kind !== 'person') continue
    const rows = obligationsByPerson.get(a.id) ?? []
    const recv = sum(rows.map((o) => Math.max(0, o.remaining))),
      pay = sum(rows.map((o) => Math.max(0, -o.remaining)))
    need(a.receivable === recv && a.payable === pay, 'Person gross totals differ from obligations.')
  }
  for (const o of obligations.values()) need(expectedObligations.has(o.id), 'An obligation has no source movement.')
}
