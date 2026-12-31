import { holdingKinds, liquidKinds } from '../core/model'
import type { Claim, Entry, Id, Subscription, Holding } from '../core/model'
import { allocate, integer, key, LIMIT, money, must, sum } from '../core/math'
import { makeShare } from './obligations'
import { balanceAtOrAfterLastMovement } from './rollup'
import { payDue } from './renewals'
import type { CommandOf, Write, Planned } from './write'
import { EQUITY, SPEND, INCOME, CASHBACK, unique, add, pay } from './write'
import { addObligation, refreshShare, creditClaim } from './debts'
import { redeem, rewardEntry } from './reward-points'
import { applyStatementCredit, postNextCycle } from './bill-links'

export async function planPurchase(write: Write, command: CommandOf<'purchase'>): Planned {
  const use = command.redemption
    ? await redeem(write, command.redemption.card, command.redemption.points, 'checkout')
    : undefined
  const gross = command.funding.length ? await write.funding(command.funding, [...liquidKinds, 'card', 'loan']) : 0
  must(
    use
      ? command.checkout !== undefined && money(command.checkout) === sum([gross, use.value])
      : gross > 0 && command.checkout === undefined,
    'Funding must equal checkout minus the exact reward discount; only a fully redeemed checkout can have no funding.',
  )
  await write.category(command.category)
  await write.project(command.project)
  must(command.shares.length <= 30, 'A purchase can have up to 30 friends.')
  unique(
    command.shares.map((s) => s.person),
    'Choose each person only once.',
  )
  await Promise.all(command.shares.map((s) => write.account(s.person, ['person'])))
  let occurrence: Entry['occurrence']
  const friends = sum(command.shares.map((s) => money(s.amount)))
  must(friends <= gross, 'Friend shares exceed the full purchase amount.')
  if (command.subscription) {
    const s = await write.requireDoc<Subscription>(command.subscription, 'subscription')
    must(
      command.pastRenewal || (s.status === 'active' && s.next === command.subscriptionDue),
      'That subscription occurrence is no longer pending.',
    )
    occurrence = await payDue(write, s, command.subscriptionDue)
  }
  if (command.holding) {
    const h = await write.requireDoc<Holding>(command.holding, 'holding')
    await write.account(h.account, ['insurance'])
    must(
      command.pastRenewal || (h.next && h.next === command.holdingDue),
      'This insurance premium occurrence is no longer pending.',
    )
    occurrence = await payDue(write, h, command.holdingDue)
  }
  const e = write.record('purchase', gross, gross - friends)
  e.spend = e.own
  e.category = command.category
  e.project = command.project
  e.linked = command.subscription ?? command.holding
  e.shares = command.shares
  if (occurrence) e.occurrence = occurrence
  pay(e, command.funding)
  add(e, SPEND, e.own)
  if (command.nextCycle?.length) await postNextCycle(write, e, command.nextCycle)
  if (use) {
    e.rewardUse = use
    await rewardEntry(write, use, 'checkout', e)
  }
  for (const s of command.shares) add(e, s.person, s.amount)
  const q: Claim = {
    type: 'claim',
    id: command.id,
    total: gross,
    own: e.own,
    ownRefunded: 0,
    refunded: 0,
    cashback: 0,
    project: command.project,
    category: command.category,
    shares: command.shares.map((s) => ({ ...s, refunded: 0, settled: 0 })),
    funding: command.funding,
    plans: [],
    ...(use ? { rewardUse: use } : {}),
  }
  write.put(q)
  for (const s of q.shares) await addObligation(write, makeShare(q, s, command.day, command.label))
}

export async function planIncome(write: Write, command: CommandOf<'income'>): Planned {
  must(!command.statementCredit, 'Only a confirmed issuer credit can be applied to a statement.')
  await write.account(command.account, liquidKinds)
  const n = money(command.amount)
  const e = write.record('income', n)
  e.income = n
  add(e, command.account, n)
  add(e, INCOME, -n)
}

export async function planRefundOrCashback(write: Write, command: CommandOf<'refund' | 'cashback'>): Planned {
  await write.account(command.account, [...liquidKinds, 'card'])
  const n = money(command.amount)
  const q = command.purchase ? await write.requireDoc<Claim>(command.purchase, 'claim') : undefined
  const e = write.record(command.type, n)
  e.linked = q?.id
  add(e, command.account, n)
  if (command.type === 'refund') {
    must(!command.statementCredit || write.was, 'This application is only for confirmed cashback or reward credits.')
    must(q && !q.reversed, 'A refund must link to an active original purchase.')
    const original = await write.reader.entry(q.id)
    must(original && command.day >= original.day, 'A refund cannot precede the original purchase.')
    must(n <= q.total - q.refunded, 'This refund exceeds the unrefunded purchase amount.')
    const weights = [
      { id: '@own', weight: q.own - q.ownRefunded },
      ...q.shares.map((s) => ({ id: s.person, weight: s.amount - s.refunded })),
    ]
    let splits = allocate(n, weights)
    if (command.allocation) {
      const parts = command.allocation.shares
      unique(
        parts.map((s) => s.person),
        'Choose each refund owner only once.',
      )
      splits = new Map([
        ['@own', money(command.allocation.own, true)],
        ...parts.map((s) => [s.person, money(s.amount, true)] as [Id, number]),
      ])
      must(sum(splits.values()) === n, 'Refund ownership amounts must add up to the actual credit.')
      for (const [person, part] of splits)
        must(
          weights.some((w) => w.id === person && part <= w.weight),
          'A refund exceeds this owner’s remaining allocation.',
        )
    }
    e.own = splits.get('@own') ?? 0
    q.ownRefunded = sum([q.ownRefunded, e.own])
    q.refunded = sum([q.refunded, n])
    if (command.category && command.category !== q.category) await write.category(command.category)
    e.project = q.project
    e.category = command.category ?? q.category
    e.spend = -e.own
    e.refund = n
    add(e, SPEND, -e.own)
    for (const s of q.shares) {
      const part = splits.get(s.person) ?? 0
      if (part) {
        s.refunded = sum([s.refunded, part])
        add(e, s.person, -part)
        ;(e.shares ??= []).push({ person: s.person, amount: part })
        await refreshShare(write, q, s)
      }
    }
    write.put(q)
    await applyStatementCredit(write, command.account, n, command.statementCredit, e)
  } else {
    if (q) await creditClaim(write, q, n, command.day)
    e.cashback = n
    add(e, CASHBACK, -n)
    await applyStatementCredit(write, command.account, n, command.statementCredit, e)
  }
}

export async function planTransfer(write: Write, command: CommandOf<'transfer'>): Planned {
  const kinds = [...liquidKinds, ...holdingKinds]
  await Promise.all([write.account(command.from, kinds), write.account(command.to, kinds)])
  must(command.from !== command.to, 'Choose different source and destination accounts.')
  const n = money(command.amount)
  const e = write.record('transfer', n)
  add(e, command.from, -n)
  add(e, command.to, n)
}

export async function planBalanceChange(
  write: Write,
  command: CommandOf<'reconcile' | 'adjustment' | 'valuation'>,
): Planned {
  const account = await write.account(command.account, command.type === 'valuation' ? holdingKinds : undefined)
  await write.issuerOnly(account.id)
  const target = command.type === 'reconcile' ? command.reported : command.amount
  integer(target, LIMIT)
  const absolute = command.type === 'reconcile' || command.absolute
  let change = target
  if (absolute) {
    const before = await balanceAtOrAfterLastMovement(
      write.reader,
      (await write.catalog()).months,
      account.id,
      command.day,
    )
    must(
      before === account.balance,
      'Use an effective date at or after the account’s latest movement before entering an absolute balance.',
    )
    change = sum([target, -before])
    write.put({
      type: 'reconciliation',
      mode: command.type === 'valuation' ? 'valuation' : 'reconciliation',
      id: command.id,
      account: account.id,
      day: command.day,
      reported: target,
      before,
      change,
      entry: change ? command.id : undefined,
      note: command.note ?? command.label,
    })
  }
  if (!change) {
    must(absolute, 'Enter the signed change from the recorded balance.')
    return
  }
  integer(change, LIMIT)
  if (account.kind === 'person')
    await addObligation(write, {
      type: 'obligation',
      id: 'adjustment:' + command.id,
      person: account.id,
      source: command.id,
      day: command.day,
      label: command.label,
      kind: 'adjustment',
      original: change,
      remaining: change,
    })
  const e = write.record(command.type === 'valuation' ? 'valuation' : 'adjustment', Math.abs(change))
  add(e, account.id, change)
  add(e, EQUITY, -change)
}

export async function planCashbackExpectation(write: Write, command: CommandOf<'cashback-expectation'>): Planned {
  const q = await write.requireDoc<Claim>(command.purchase, 'claim'),
    original = await write.reader.entry(q.id)
  must(
    original?.kind === 'purchase' && !q.reversed && command.day >= original.day,
    'Choose an active purchase for the expectation.',
  )
  if (command.rateBps !== undefined) {
    integer(command.rateBps, 10000)
    must(command.rateBps >= 0, 'Enter a rate from 0–100%.')
  }
  if (command.amount !== undefined) {
    money(command.amount, true)
    must(command.amount <= q.total, 'Expected cashback cannot exceed the net funded purchase.')
  }
  write.put({
    type: 'cashback-expectation',
    id: 'cashback-expectation:' + q.id,
    purchase: q.id,
    day: command.day,
    rateBps: command.rateBps,
    amount: command.amount,
  })
}

export async function planLinkCashback(write: Write, command: CommandOf<'link-cashback'>): Planned {
  must(!command.receipt, 'Linking an existing credit cannot attach a different receipt.')
  const q = await write.requireDoc<Claim>(command.purchase, 'claim'),
    credit = await write.reader.entry(key(command.credit))
  must(
    credit?.kind === 'cashback' && !credit.voided && !credit.linked && command.day >= credit.day,
    'Choose an actual, previously unlinked cashback credit.',
  )
  await creditClaim(write, q, credit.amount, credit.day)
  write.put({ type: 'cashback-link', id: command.id, purchase: q.id, entry: credit.id, day: command.day })
  return { docs: [...write.docs.values()], entry: { ...credit, linked: q.id } }
}
