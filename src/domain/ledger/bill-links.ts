import type { BillPaymentChoice, Entry, Id, Statement, Plan, StatementCredit, Day } from '../core/model'
import { money, must, sum, remainingBill, remainingMinimum } from '../core/math'
import { canPostNextCycle, cardDelta, isPayment, live, paidCard, statementPaid } from '../statements/statements'
import { inferredAfterClose, sourcePlacements } from '../statements/statement-attribution'
import { EQUITY, unique, add } from './write'
import type { Write } from './write'

export const applyStatementCredit = async (
  write: Write,
  card: Id,
  n: number,
  credit: StatementCredit | undefined,
  entry: Entry,
) => {
  if (!credit) return
  await write.account(card, ['card'])
  const s = await write.requireDoc<Statement>(credit.id, 'statement')
  must(live(s) && s.card === card && s.close <= entry.day, 'Choose an already-closed statement for the credited card.')
  const applied = money(credit.amount),
    minimum = money(credit.minimum ?? 0, true)
  // Payments make room for a credit that this bill already had.
  must(
    applied <= n && applied <= (write.was ? s.total - (s.creditApplied ?? 0) : remainingBill(s)),
    'Issuer-confirmed credit cannot exceed the actual credit or the outstanding bill.',
  )
  must(
    minimum <= applied && minimum <= (write.was ? s.minimum - (s.minimumCreditApplied ?? 0) : remainingMinimum(s)),
    'Issuer-confirmed minimum-due credit cannot exceed the applied credit or outstanding minimum.',
  )
  s.creditApplied = sum([s.creditApplied ?? 0, applied])
  if (minimum) s.minimumCreditApplied = sum([s.minimumCreditApplied ?? 0, minimum])
  if (s.close === entry.day) s.sameDayCredit = sum([s.sameDayCredit ?? 0, n])
  entry.statementCredit = { id: s.id, amount: applied, ...(minimum ? { minimum } : {}) }
  if (write.was) await repay(write, s)
  else write.put(s)
}
/** Payments to a card by date, for working out what each bill has received. */
export const paymentsTo = async (write: Write, card: Id, from: Day) =>
  (
    await Promise.all(
      (await write.catalog()).months.filter((m) => m >= from.slice(0, 7)).map((m) => write.reader.month(m)),
    )
  ).flatMap((x) => Object.entries(x?.cardPayments?.[card] ?? {}))
export const cardBills = async (write: Write, card: Id) =>
  (await write.related<Statement>('statement', 'card', card)).filter(live)
/** Take a payment or credit back out of every bill that counted it. */
export const releaseFromBills = async (write: Write, original: Entry) => {
  if (isPayment(original)) {
    const card = paidCard(original)
    const bills = card ? (await cardBills(write, card)).filter((s) => s.close <= original.day) : []
    if (card && bills.length) {
      const rows = await paymentsTo(write, card, bills.map((s) => s.close).sort()[0])
      const amount = cardDelta(original, card)
      for (const s of bills) {
        const linked = s.close === original.day && original.statementAllocations?.some((a) => a.id === s.id)
        if (s.close === original.day && !linked) continue
        if (linked) s.sameDayPayment = sum([s.sameDayPayment ?? 0, -amount]) || undefined
        const after = sum([
          ...rows.filter(([day]) => day > s.close).map(([, n]) => n),
          s.close < original.day ? -amount : 0,
        ])
        s.paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
        write.put(s)
      }
    }
  }
  if (original.statementCredit) await releaseCredit(write, original)
}
export const releaseCredit = async (write: Write, original: Entry) => {
  const credit = original.statementCredit!,
    s = await write.requireDoc<Statement>(credit.id, 'statement')
  s.creditApplied = sum([s.creditApplied ?? 0, -credit.amount]) || undefined
  s.minimumCreditApplied = sum([s.minimumCreditApplied ?? 0, -(credit.minimum ?? 0)]) || undefined
  if (s.close === original.day) s.sameDayCredit = sum([s.sameDayCredit ?? 0, -original.amount]) || undefined
  await repay(write, s)
}
export const repay = async (write: Write, s: Statement) => {
  const after = sum((await paymentsTo(write, s.card, s.close)).filter(([day]) => day > s.close).map(([, n]) => n))
  s.paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
  write.put(s)
}
export const oneSide = (write: Write, cmd: BillPaymentChoice) =>
  must(
    cmd.beforeClose === undefined || (cmd.beforeClose === true && (!cmd.statement || Boolean(write.was))),
    'A before-close payment cannot also be applied explicitly to the closing bill.',
  )
export const allocateBill = async (
  write: Write,
  card: Id,
  command: BillPaymentChoice & { day: Day },
  amount: number,
  e: Entry,
) => {
  const { statement: id, day, beforeClose, expectedClosingBill } = command
  const bills = await cardBills(write, card)
  if (expectedClosingBill !== undefined && !write.was) {
    const closing = bills.find((s) => s.close === day)
    must(
      (closing?.id ?? null) === expectedClosingBill,
      'The closing bill changed. Review Link statement before saving.',
    )
    must(!beforeClose || closing, 'Choose the closing bill that already includes this payment.')
    must(!closing || beforeClose || id, 'Confirm which side of the closing bill this payment belongs to.')
  }
  if (id)
    must(
      bills.some((s) => s.id === id && s.close <= day),
      'Choose a statement for this card which has already closed.',
    )
  // A payment on the closing day counts towards that bill unless it was already
  // in the printed total. A selected older bill is not confirmation that the
  // payment happened after a different bill's close.
  if (!amount) {
    delete e.statement
    return
  }
  const eligible = bills
    .filter(
      (s) =>
        s.close < day ||
        (s.close === day &&
          (write.was
            ? write.was.statementAllocations?.some((a) => a.id === s.id)
            : !beforeClose && (!id || id === s.id))),
    )
    .sort((a, b) => b.close.localeCompare(a.close))
  e.statement = write.was ? id : (id ?? eligible[0]?.id)
  const earlier = eligible.length ? await paymentsTo(write, card, eligible.at(-1)!.close) : []
  for (const s of eligible) {
    const applied = Math.min(remainingBill(s), amount)
    // Only its owner can say on which side of the close a closing-day payment fell.
    if (write.was && s.close === day && !write.was.statementAllocations?.some((a) => a.id === s.id)) continue
    if (s.close === day) s.sameDayPayment = sum([s.sameDayPayment ?? 0, amount])
    const after = sum([...earlier.filter(([on]) => on > s.close).map(([, n]) => n), s.close < day ? amount : 0])
    const paid = statementPaid(s.total, s.creditApplied ?? 0, after, s.sameDayPayment ?? 0)
    if (paid === s.paid && s.close !== day) continue
    s.paid = paid
    write.put(s)
    if (!write.was) (e.statementAllocations ??= []).push({ id: s.id, amount: applied })
  }
  if (write.was?.statementAllocations) e.statementAllocations = write.was.statementAllocations
}
export const unlinkPayment = (write: Write, entry: Entry, id: Id) => {
  const kept = entry.statementAllocations?.filter((a) => a.id !== id)
  if (entry.statement !== id && kept?.length === entry.statementAllocations?.length) return
  if (entry.statement === id) delete entry.statement
  if (kept?.length) entry.statementAllocations = kept
  else delete entry.statementAllocations
  write.touched.set(entry.id, entry)
}
export const setActualStatement = async (write: Write, entry: Entry, id: Id | undefined) => {
  const p = await write.requireDoc<Plan>(entry.linked!, 'plan')
  const actual =
    entry.kind === 'emi-close' ? p.closeBill : p.installments.find((i) => i.id === entry.installment)?.actual
  if (actual) {
    if (id) actual.statement = id
    else delete actual.statement
  }
  write.put(p)
}
export const unlinkCharge = async (write: Write, entry: Entry) => {
  if (!entry.statement) return
  delete entry.statement
  write.touched.set(entry.id, entry)
  await setActualStatement(write, entry, undefined)
}
/** The bill printed for this charge: its own cycle, or the next when moved there. */
export const coversCharge = async (write: Write, s: Statement, entry: Entry) => {
  if (!entry.nextCycle?.includes(s.card)) return entry.day >= s.start && entry.day <= s.close
  const next = (await cardBills(write, s.card))
    .filter((x) => x.start > entry.day)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  return next?.id === s.id
}
/** Change only an active movement whose saved contribution is known. Later
 * postings, corrections and restores never become members of the old close. */
function changeSavedClosingSide(
  statement: Statement,
  saved: Statement['closingPayments'][number] | undefined,
  entry: Entry,
  counted: boolean,
) {
  if (!saved || saved.counted === counted) return
  saved.counted = counted
  statement.ledger = sum([statement.ledger, (counted ? 1 : -1) * cardDelta(entry, statement.card)])
}

/** Settlement changes what was paid, not where a verified PDF printed the payment. */
export function changeClosingDaySettlement(
  statement: Statement,
  entry: Entry,
  delta: number,
  closingSide: 'preserve' | 'by-date',
) {
  statement.sameDayPayment = sum([statement.sameDayPayment ?? 0, delta]) || undefined
  if (closingSide === 'preserve' || (statement.closingDayNextBill && inferredAfterClose(entry))) return
  // Only a payment present at the recording can change that historical
  // snapshot. Its current allocation may disagree with its saved side after
  // source evidence was linked or cleared independently.
  changeSavedClosingSide(
    statement,
    statement.closingPayments.find((payment) => payment.entry === entry.id),
    entry,
    delta < 0,
  )
}
export const linkPayment = async (write: Write, entry: Entry, id: Id | undefined, evidence?: 'printed') => {
  const card = paidCard(entry)
  must(card, 'This payment did not reach a card.')
  await write.account(card, ['card'])
  const target = id ? await write.requireDoc<Statement>(id, 'statement') : undefined
  if (target) {
    must(live(target) && target.card === card, 'Choose a bill of the card that this payment reached.')
    must(
      entry.day >= target.close,
      'This payment was made before that bill closed, so the bill’s total already includes it.',
    )
  }
  // Later payments count by date alone. Only a closing-day payment needs its
  // side of the close confirmed.
  const closing = (await cardBills(write, card)).filter((s) => s.close === entry.day)
  must(target || closing.length, 'This payment came after the bill closed, so it counts towards the bill by its date.')
  const amount = cardDelta(entry, card)
  must(amount > 0, 'This repayment did not reduce the card principal.')
  const changed = closing.filter(
    (statement) =>
      Boolean(entry.statementAllocations?.some((allocation) => allocation.id === statement.id)) !==
      (target?.id === statement.id),
  )
  const printed =
    evidence === 'printed' ||
    (changed.length > 0 && (await sourcePlacements(write.reader, card)).placement.has(entry.id))
  for (const statement of changed) {
    const want = target?.id === statement.id
    changeClosingDaySettlement(statement, entry, want ? amount : -amount, printed ? 'preserve' : 'by-date')
    if (want)
      (entry.statementAllocations ??= []).push({ id: statement.id, amount: Math.min(remainingBill(statement), amount) })
    else entry.statementAllocations = entry.statementAllocations!.filter((allocation) => allocation.id !== statement.id)
    await repay(write, statement)
  }
  if (!entry.statementAllocations?.length) delete entry.statementAllocations
  if (target) entry.statement = target.id
  else delete entry.statement
}
/** Confirm that the issuer posted a charge on the next bill. Its date stays. */
export const postNextCycle = async (write: Write, entry: Entry, cards: Id[]) => {
  must(canPostNextCycle(entry.kind), 'Only a card charge can move to the next bill.')
  unique(cards, 'Choose each card once.')
  const before = entry.nextCycle ?? []
  for (const card of cards)
    must(
      cardDelta(entry, card) < 0 || (entry === write.entry && entry.split?.some((f) => f.account === card)),
      'Choose a card that this charge was made on.',
    )
  for (const card of new Set([...before, ...cards])) {
    await write.account(card, ['card'])
    if (before.includes(card) === cards.includes(card)) continue
    const amount =
      (entry.split?.length
        ? -sum(entry.split.filter((f) => f.account === card).map((f) => f.amount))
        : cardDelta(entry, card)) * (cards.includes(card) ? 1 : -1)
    const bills = await cardBills(write, card),
      s = bills.find((x) => x.start <= entry.day && entry.day <= x.close)
    if (!s) continue
    s.deferred = sum([s.deferred ?? 0, amount]) || undefined
    const saved = s.closingCharges.find((charge) => charge.entry === entry.id)
    if (entry !== write.entry && saved) {
      const { placement } = await sourcePlacements(write.reader, card)
      // The source may have assigned this charge to another cycle after the
      // snapshot was recorded. Do not recalculate the saved contribution from
      // current ownership, and never override active printed evidence.
      if (!placement.has(entry.id)) {
        const inferred = Boolean(s.closingDayNextBill && entry.day === s.close && inferredAfterClose(entry))
        // Moving or un-moving clears the old explicit charge link below.
        const counted = !cards.includes(card) && !inferred
        changeSavedClosingSide(s, saved, entry, counted)
      }
    }
    write.put(s)
  }
  if (entry.statement && entry.linked && entry !== write.entry) await unlinkCharge(write, entry)
  if (cards.length) entry.nextCycle = [...cards]
  else delete entry.nextCycle
}
export const undoRounding = (write: Write, s: Statement) => {
  const delta = s.roundingDelta!
  const e = write.record('statement-rounding', Math.abs(delta))
  e.day = s.close
  delete e.time
  e.linked = s.id
  e.roundingUndo = true
  add(e, s.card, delta)
  add(e, EQUITY, -delta)
}
