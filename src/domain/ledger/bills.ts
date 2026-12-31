import { earlierChargeDates } from '../statements/statement-attribution'
import { liquidKinds } from '../core/model'
import type {
  Claim,
  Entry,
  Statement,
  Plan,
  Reversed,
  Deletion,
  ReleasedLink,
  BillState,
  BillLink,
} from '../core/model'
import { canonical, key, label, LAST_DAY, money, must, sum, today, validDay, remainingBill } from '../core/math'
import {
  baseKind,
  billTotals,
  canCreditBill,
  canPostNextCycle,
  cardDelta,
  direction,
  isPayment,
  live,
  paidCard,
  statementPaid,
} from '../statements/statements'
import {
  closingRuleOn,
  placedClosingLedger,
  placedMovements,
  movedIssuerCharges,
  sourcePlacements,
} from '../statements/statement-attribution'
import { balanceAt } from './rollup'
import type { CommandOf, Write, Planned } from './write'
import { EQUITY, clone, add, pay } from './write'
import { settle } from './debts'
import {
  applyStatementCredit,
  paymentsTo,
  cardBills,
  releaseCredit,
  repay,
  oneSide,
  allocateBill,
  unlinkPayment,
  setActualStatement,
  unlinkCharge,
  coversCharge,
  linkPayment,
  changeClosingDaySettlement,
  postNextCycle,
  undoRounding,
} from './bill-links'

export async function planStatement(write: Write, command: CommandOf<'statement'>): Planned {
  const s = clone(command.statement)
  key(s.id)
  label(s.name)
  const card = await write.account(s.card, ['card'])
  must(
    validDay(s.start) <= validDay(s.close) && s.close <= validDay(s.due) && s.close <= today(),
    'Check the actual statement period and due date.',
  )
  money(s.total, true)
  money(s.minimum, true)
  must(s.minimum <= s.total, 'Minimum due cannot exceed total due.')
  must(typeof s.rounding === 'boolean', 'Choose whether issuer rounding is explicitly confirmed.')
  const old = await write.reading<Statement>(s.id)
  must(
    !old || (old.type === 'statement' && old.card === s.card),
    'A statement cannot move to another card. Withdraw it and add it to the right one.',
  )
  must(!old || live(old), 'This statement was withdrawn. Add a new one.')
  const recordedBills = await cardBills(write, s.card)
  must(
    s.closingDayNextBill === undefined || typeof s.closingDayNextBill === 'boolean',
    'Choose a valid closing-day rule.',
  )
  s.closingDayNextBill = old
    ? (old.closingDayNextBill ?? false)
    : (s.closingDayNextBill ?? closingRuleOn(card, recordedBills, s.close))
  must(
    !recordedBills.some((x) => x.id !== s.id && s.start <= x.close && x.start <= s.close),
    'This card statement overlaps an existing billing cycle or closing date.',
  )
  const moved = Boolean(old && (old.close !== s.close || old.start !== s.start))
  const span = [s.start, s.close, ...(old ? [old.start, old.close] : [])].sort()
  const near = old && !moved ? [] : await write.reader.movements(s.card, span[0], span.at(-1)!)
  let creditApplied = old?.creditApplied ?? 0,
    minimumApplied = old?.minimumCreditApplied ?? 0,
    released = old?.released ?? []
  const counts = async (entry: Entry) =>
    entry.kind !== 'reversal' && !entry.voided && !(await write.reading<Reversed>('reversed:' + entry.id))
  const current = async (id: string) =>
    write.touched.get(id) ?? near.find((x) => x.id === id) ?? (await write.reader.entry(id))
  /** The posting that cancels an entry which was deleted and can still be restored. */
  const cancelling = async (entry: Entry) => {
    const deletion = await write.reading<Deletion>('deletion:' + entry.id)
    return deletion && !deletion.restored ? current(deletion.reversal) : undefined
  }
  const taken: ReleasedLink[] = []
  if (moved)
    for (const entry of near) {
      const link: ReleasedLink = { entry: entry.id }
      // A payment or credit dated before the new close is already inside the bill.
      if (entry.day < s.close && entry.statementCredit?.id === s.id) {
        creditApplied = sum([creditApplied, -direction(entry) * entry.statementCredit.amount])
        minimumApplied = sum([minimumApplied, -direction(entry) * (entry.statementCredit.minimum ?? 0)])
        link.statementCredit = entry.statementCredit
        delete entry.statementCredit
        write.touched.set(entry.id, entry)
      }
      if (entry.day < s.close && isPayment(entry)) {
        if (entry.statement === s.id) link.statement = true
        link.allocation = entry.statementAllocations?.find((a) => a.id === s.id)?.amount
        unlinkPayment(write, entry, s.id)
      }
      if (
        (entry.day < s.start || entry.day > s.close) &&
        canPostNextCycle(baseKind(entry)) &&
        entry.statement === s.id
      ) {
        link.statement = true
        await unlinkCharge(write, entry)
      }
      if (
        (link.statement || link.allocation !== undefined || link.statementCredit) &&
        ((await counts(entry)) || (await cancelling(entry)))
      )
        taken.push(link)
    }
  must(
    creditApplied <= s.total && minimumApplied <= s.minimum,
    'The new amounts are lower than the issuer credits applied to this bill. Remove those credits from the bill first.',
  )
  if (moved) {
    // What an earlier change of dates took off comes back with the right date,
    // unless it was linked to a bill again in the meantime. A deleted entry gets its
    // link back together with the posting that cancels it, so the bill counts neither.
    const waiting: ReleasedLink[] = []
    for (const link of released) {
      let id = link.entry
      for (let next: string | undefined = id; next; next = (await write.reading<Deletion>('deletion:' + id))?.restored)
        id = next
      const entry = await current(id),
        cancelled = entry && (await cancelling(entry))
      if (
        !entry ||
        !(cancelled || (await counts(entry))) ||
        entry.statementCredit ||
        (isPayment(entry) && entry.statementAllocations?.some((a) => a.id === s.id)) ||
        (canPostNextCycle(entry.kind) && entry.statement)
      )
        continue
      const credit = link.statementCredit
      if (
        credit &&
        entry.day >= s.close &&
        (cancelled ||
          (sum([creditApplied, credit.amount]) <= s.total && sum([minimumApplied, credit.minimum ?? 0]) <= s.minimum))
      ) {
        entry.statementCredit = credit
        if (cancelled) cancelled.statementCredit = credit
        else {
          creditApplied = sum([creditApplied, credit.amount])
          minimumApplied = sum([minimumApplied, credit.minimum ?? 0])
        }
      } else if (isPayment(entry) && entry.day >= s.close) {
        if (link.statement) entry.statement ??= s.id
        if (link.allocation !== undefined) {
          const allocation = { id: s.id, amount: link.allocation }
          for (const posting of cancelled ? [entry, cancelled] : [entry])
            posting.statementAllocations = [...(posting.statementAllocations ?? []), allocation]
        }
      } else if (
        canPostNextCycle(entry.kind) &&
        entry.day >= s.start &&
        entry.day <= s.close &&
        !entry.nextCycle?.includes(s.card)
      ) {
        entry.statement = s.id
        await setActualStatement(write, entry, s.id)
      } else {
        waiting.push({ ...link, entry: id })
        continue
      }
      write.touched.set(entry.id, entry)
      if (cancelled) write.touched.set(cancelled.id, cancelled)
    }
    released = [...waiting, ...taken]
    // A payment recorded after the bill closed keeps its side when the close
    // moves to its own day, also one that the bill had no need of.
    for (const x of near) {
      const entry = write.touched.get(x.id) ?? x
      if (
        entry.day !== s.close ||
        !isPayment(entry) ||
        entry.statement !== s.id ||
        entry.statementAllocations?.some((a) => a.id === s.id)
      )
        continue
      const cancelled = await cancelling(entry)
      if ((cancelled || (await counts(entry))) && cardDelta(entry, s.card) > 0) {
        const allocation = { id: s.id, amount: Math.min(cardDelta(entry, s.card), s.total) }
        for (const posting of cancelled ? [entry, cancelled] : [entry]) {
          posting.statementAllocations = [...(posting.statementAllocations ?? []), allocation]
          write.touched.set(posting.id, posting)
        }
      } else delete entry.statement
      write.touched.set(entry.id, entry)
    }
  }
  const totals =
    old && !moved
      ? {
          sameDayPayment: old.sameDayPayment ?? 0,
          sameDayCredit: old.sameDayCredit ?? 0,
          deferred: old.deferred ?? 0,
        }
      : billTotals(
          s,
          near.map((x) => write.touched.get(x.id) ?? x),
        )
  const balance = await balanceAt(write.reader, (await write.catalog()).months, s.card, s.close)
  const after = sum((await paymentsTo(write, s.card, s.close)).filter(([day]) => day > s.close).map(([, n]) => n))
  const bills = new Map<string, Pick<Statement, 'id' | 'card' | 'start' | 'close' | 'withdrawn'>>(
    recordedBills.map((b) => [b.id, b]),
  )
  bills.set(s.id, s)
  const movedCharges = await movedIssuerCharges(write.reader, s.card, bills, s.close, s.close)
  const { placement } = await sourcePlacements(write.reader, s.card)
  const placed = await placedMovements(write.reader, s.card, placement, s.start, s.close)
  const closingEntries = [
    ...new Map([...movedCharges, ...placed, ...near].map((e) => [e.id, write.touched.get(e.id) ?? e])).values(),
  ]
  const closingPayments: Statement['closingPayments'] = [],
    closingCharges: Statement['closingCharges'] = []
  const ledger = placedClosingLedger(balance, totals, s, closingEntries, bills, placement, (entry, count) => {
    if (
      entry.day === s.close &&
      entry.kind !== 'reversal' &&
      !entry.voided &&
      isPayment(entry) &&
      cardDelta(entry, s.card) > 0
    )
      closingPayments.push({ entry: entry.id, counted: count === 1 })
    if (
      entry.day >= s.start &&
      entry.day <= s.close &&
      !entry.voided &&
      canPostNextCycle(entry.kind) &&
      cardDelta(entry, s.card) < 0
    )
      closingCharges.push({ entry: entry.id, counted: count === 1 })
  })
  for (const members of [closingPayments, closingCharges])
    members.sort((a, b) => (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0))
  const snapshot: Statement = {
    ...s,
    type: 'statement',
    recordedBy: command.id,
    ledger,
    closingPayments,
    closingCharges,
    paid: statementPaid(s.total, creditApplied, after, totals.sameDayPayment),
    roundingEntry: old?.roundingEntry,
    roundingDelta: old?.roundingDelta,
    sameDayPayment: totals.sameDayPayment || undefined,
    sameDayCredit: totals.sameDayCredit || undefined,
    deferred: totals.deferred || undefined,
    creditApplied: creditApplied || undefined,
    minimumCreditApplied: minimumApplied || undefined,
    released: released.length ? released : undefined,
  }
  if (old?.roundingDelta && old.close !== s.close) {
    // The earlier rounding belonged to the old closing date. Take it back; the
    // bill then shows whether the right date still needs one.
    undoRounding(write, old)
    if (old.close <= s.close) snapshot.ledger = sum([snapshot.ledger, old.roundingDelta])
    snapshot.roundingEntry = undefined
    snapshot.roundingDelta = undefined
    write.put(snapshot)
    return
  }
  // Confirm the *net* adjustment against the original unrounded closing
  // debt, never against an amount already rounded by a previous edit.
  const previous = old?.roundingDelta ?? 0,
    unrounded = sum([snapshot.ledger, previous])
  const diff = s.total - Math.max(0, -unrounded)
  const desired = s.rounding && Math.abs(diff) <= 100 && unrounded <= 0 ? diff : 0
  const change = desired - previous
  if (change) {
    const e = write.record('statement-rounding', Math.abs(change))
    e.day = s.close
    delete e.time
    e.linked = s.id
    if (!desired) e.roundingUndo = true
    else if (previous) e.roundingRevision = true
    add(e, s.card, -change)
    add(e, EQUITY, change)
  }
  snapshot.ledger = sum([unrounded, -desired])
  snapshot.roundingEntry = desired ? (write.entry?.id ?? old?.roundingEntry) : undefined
  snapshot.roundingDelta = desired || undefined
  write.put(snapshot)
}

export async function planStatementWithdraw(write: Write, command: CommandOf<'statement-withdraw'>): Planned {
  const s = await write.requireDoc<Statement>(command.statement, 'statement')
  await write.account(s.card, ['card'])
  must(live(s), 'This statement was already withdrawn.')
  must(command.day >= s.close, 'A statement cannot be withdrawn before it closed.')
  // An explicitly placed EMI can predate the recorded cycle when an earlier
  // cycle was never entered. The plan retains its actual issuer date and
  // bill identity; look up only those additional dates on this card.
  const earlier = new Set(
    (await write.related<Plan>('plan', 'debt', s.card)).flatMap((p) => [...earlierChargeDates(p, s.id, s.start)]),
  )
  const movements = await write.reader.movements(s.card, s.start, LAST_DAY)
  for (const day of earlier) movements.push(...(await write.reader.movements(s.card, day, day)))
  for (const entry of movements) {
    if (entry.statementCredit?.id === s.id) {
      delete entry.statementCredit
      write.touched.set(entry.id, entry)
    }
    if (isPayment(entry)) unlinkPayment(write, entry, s.id)
    else if (entry.statement === s.id) await unlinkCharge(write, entry)
  }
  if (s.roundingDelta) undoRounding(write, s)
  write.put({
    type: 'statement',
    id: s.id,
    name: s.name,
    card: s.card,
    start: s.start,
    close: s.close,
    due: s.due,
    total: s.total,
    minimum: s.minimum,
    ledger: s.ledger,
    closingPayments: s.closingPayments,
    closingCharges: s.closingCharges,
    recordedBy: s.recordedBy,
    rounding: false,
    paid: 0,
    closingDayNextBill: s.closingDayNextBill,
    withdrawn: command.day,
  })
}

export async function planBillLink(write: Write, command: CommandOf<'bill-link'>): Planned {
  must(!command.receipt, 'Linking a movement to a bill cannot attach a receipt.')
  const entry = write.touched.get(command.entry) ?? (await write.reader.entry(key(command.entry)))
  must(
    entry &&
      entry.kind !== 'reversal' &&
      !(await write.reading<Reversed>('reversed:' + entry.id)) &&
      command.day >= entry.day,
    'Choose an active card movement.',
  )
  const previous: BillState = {
    ...(entry.statement ? { statement: entry.statement } : {}),
    ...(entry.statementCredit ? { statementCredit: entry.statementCredit } : {}),
    ...(entry.nextCycle ? { nextCycle: entry.nextCycle } : {}),
  }
  write.touched.set(entry.id, entry)
  if (command.nextCycle !== undefined) {
    must(
      command.statement === undefined && command.amount === undefined && command.minimum === undefined,
      'Move the charge first, then link it to its bill.',
    )
    await postNextCycle(write, entry, command.nextCycle)
  } else if (isPayment(entry)) await linkPayment(write, entry, command.statement)
  else if (canCreditBill(entry.kind)) {
    const card = entry.legs.find((l) => l.delta > 0 && !l.account.startsWith('@'))?.account
    must(card, 'This credit did not reach a card.')
    await write.account(card, ['card'])
    if (entry.statementCredit) {
      await releaseCredit(write, entry)
      delete entry.statementCredit
    }
    if (command.statement) {
      must(command.amount !== undefined, 'Enter the amount your bank took off this bill.')
      await applyStatementCredit(
        write,
        card,
        entry.amount,
        { id: command.statement, amount: command.amount, ...(command.minimum ? { minimum: command.minimum } : {}) },
        entry,
      )
      await repay(write, await write.requireDoc<Statement>(command.statement, 'statement'))
    }
  } else {
    must(
      ['emi-bill', 'emi-close'].includes(entry.kind),
      'A purchase follows its date. Move it to the next bill if your bank posted it there.',
    )
    await unlinkCharge(write, entry)
    if (command.statement) {
      const s = await write.requireDoc<Statement>(command.statement, 'statement'),
        card = (await write.requireDoc<Plan>(entry.linked!, 'plan')).debt
      must(
        live(s) && s.card === card && (await coversCharge(write, s, entry)),
        'Choose the bill that this charge was printed on.',
      )
      entry.statement = s.id
      await setActualStatement(write, entry, s.id)
    }
  }
  write.put({ type: 'bill-link', id: command.id, entry: entry.id, day: command.day, previous })
}

export async function planCardClosingPreference(write: Write, command: CommandOf<'card-closing-preference'>): Planned {
  const card = await write.account(command.card, ['card'])
  must(command.nextBill === undefined || typeof command.nextBill === 'boolean', 'Choose a valid closing-day rule.')
  if (command.nextBill === undefined) delete card.closingDayNextBill
  else card.closingDayNextBill = command.nextBill
  write.put(card)
}

export async function planStatementPaymentAllocation(
  write: Write,
  command: CommandOf<'statement-payment-allocation'>,
): Planned {
  const entry = clone(await write.reader.entry(key(command.entry)))
  must(
    entry &&
      isPayment(entry) &&
      entry.kind !== 'reversal' &&
      !entry.voided &&
      !(await write.reading<Reversed>('reversed:' + entry.id)) &&
      command.day >= entry.day,
    'Choose an active payment to this card.',
  )
  const target = await write.requireDoc<Statement>(command.bill, 'statement')
  must(
    live(target) && paidCard(entry) === target.card && target.close === entry.day && cardDelta(entry, target.card) > 0,
    'Only a proven closing-day repayment can be allocated this way.',
  )
  const snapshot = (): BillState => ({
    ...(entry.statement ? { statement: entry.statement } : {}),
    ...(entry.statementAllocations?.length ? { statementAllocations: clone(entry.statementAllocations) } : {}),
  })
  const previous = snapshot()
  if (command.restore) {
    must(command.restore === true && command.prior, 'This payment allocation has no recorded prior state.')
    const audit = await write.requireDoc<BillLink>(command.prior, 'bill-link')
    must(
      audit.entry === entry.id &&
        audit.after &&
        audit.after.statement === target.id &&
        canonical(audit.after) === canonical(previous),
      'The payment has been allocated again since this import. Recheck the later settlement first.',
    )
    const had = Boolean(entry.statementAllocations?.some((a) => a.id === target.id)),
      want = Boolean(audit.previous.statementAllocations?.some((a) => a.id === target.id))
    if (had !== want) {
      const delta = (want ? 1 : -1) * cardDelta(entry, target.card)
      // This audited allocation was made against printed evidence. Clear may
      // already have released that link; Undo still reverses only settlement.
      changeClosingDaySettlement(target, entry, delta, 'preserve')
      await repay(write, target)
    }
    if (audit.previous.statement) entry.statement = audit.previous.statement
    else delete entry.statement
    if (audit.previous.statementAllocations?.length)
      entry.statementAllocations = clone(audit.previous.statementAllocations)
    else delete entry.statementAllocations
  } else {
    must(!command.prior, 'A new allocation cannot carry a prior undo record.')
    must(
      remainingBill(target) > 0 &&
        entry.statement !== target.id &&
        !entry.statementAllocations?.some((a) => a.id === target.id),
      'This closing bill no longer needs a new settlement.',
    )
    // Preserve every earlier cumulative allocation. Adding the closing
    // bill adjusts its settlement only; it is not another bank debit.
    const earlier = new Set(
      (await cardBills(write, target.card)).filter((b) => b.close < target.close).map((b) => b.id),
    )
    must(
      (!entry.statement || earlier.has(entry.statement)) &&
        !entry.statementAllocations?.some((a) => !earlier.has(a.id)),
      'The payment has a different confirmed settlement. Review it before changing this allocation.',
    )
    await linkPayment(write, entry, target.id, 'printed')
  }
  write.touched.set(entry.id, entry)
  write.put({ type: 'bill-link', id: command.id, entry: entry.id, day: command.day, previous, after: snapshot() })
}

export async function planCardPayment(write: Write, command: CommandOf<'card-payment'>): Planned {
  oneSide(write, command)
  const n = await write.funding(command.funding, [...liquidKinds, 'person'])
  await write.account(command.card, ['card'])
  const e = write.record('card-payment', n)
  e.cardPaymentTo = command.card
  add(e, command.card, n)
  pay(e, command.funding)
  e.statement = command.statement
  const q = command.purchase ? await write.requireDoc<Claim>(command.purchase, 'claim') : undefined
  for (const f of command.funding) {
    const a = await write.account(f.account)
    if (a.kind !== 'person') continue
    const s = q?.shares.find((s) => s.person === a.id)
    must(
      q && s && q.funding.some((x) => x.account === command.card),
      'A friend-funded card payment must link their original card purchase.',
    )
    await settle(write, a.id, f.amount, true, undefined, q.id, e)
    ;(e.shares ??= []).push({ person: a.id, amount: f.amount })
    e.linked = q.id
    e.project = q.project
  }
  await allocateBill(write, command.card, command.statement, n, command.day, e, command.beforeClose)
}
