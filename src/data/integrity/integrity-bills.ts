import { canonical, key, money, must, sum } from '../../domain/core/math'
import {
  baseKind,
  canCreditBill,
  canPostNextCycle,
  cardDelta,
  direction,
  isPayment,
  live,
  paidCard,
  statementPaid,
} from '../../domain/statements/statements'
import { need, fail, eq, sortedDay, plus } from './integrity-book'
import type { Document, Entry, Statement, Id, Command } from '../../domain/core/model'
import type { Operation } from '../core/repository'
import type { Book, Legs, SourceMeta } from './integrity-book'

export const normalizedCredit = (c: Entry['statementCredit']) =>
  c ? { id: c.id, amount: c.amount, ...(c.minimum ? { minimum: c.minimum } : {}) } : undefined
export const statementCreditCheck = (c: NonNullable<Entry['statementCredit']>) => {
  key(c.id)
  money(c.amount)
  money(c.minimum ?? 0, true)
  need((c.minimum ?? 0) <= c.amount, 'Minimum-due credit exceeds the statement credit.')
}

export function checkNextCycle(book: Book, e: Entry, { real }: Legs, histories: Map<Id, Statement[]>) {
  const { deferred, nextCycles, acct } = book
  if (e.nextCycle) {
    need(
      e.nextCycle.length > 0 && new Set(e.nextCycle).size === e.nextCycle.length && canPostNextCycle(baseKind(e)),
      'Invalid next-bill confirmation.',
    )
    for (const card of e.nextCycle) {
      acct(card, ['card'])
      need(
        real.some((l) => l.account === card),
        'A next-bill confirmation names another card.',
      )
      const s = histories.get(card)?.find((s) => s.start <= e.day && e.day <= s.close)
      if (s) plus(deferred, s.id, cardDelta(e, card))
    }
  }
  if (e.kind !== 'reversal') nextCycles.set(e.id, e.nextCycle)
}

export function noteRounding(book: Book, e: Entry, { real }: Legs) {
  const { bills, roundings } = book
  const s = e.linked ? bills.get(e.linked) : undefined
  need(
    Boolean(s) &&
      s!.card === real[0].account &&
      (e.amount <= 100 || e.roundingUndo || e.roundingRevision) &&
      !(e.roundingUndo && e.roundingRevision),
    'Invalid issuer rounding posting.',
  )
  roundings.set(e.id, {
    id: e.id,
    statement: e.linked!,
    day: e.day,
    delta: -cardDelta(e, s!.card),
    adjusted: e.roundingRevision,
    undo: e.roundingUndo,
  })
}

export function checkEntryBills(book: Book, e: Entry, { real }: Legs) {
  const { bills, sameDayPayments, creditAmounts, creditMinimums, sameDayCredits } = book
  if (e.statementCredit) {
    const credit = e.statementCredit,
      sign = direction(e)
    statementCreditCheck(credit)
    const s = bills.get(credit.id)
    need(
      canCreditBill(baseKind(e)) &&
        s &&
        live(s) &&
        real.some((l) => l.account === s.card && l.delta === sign * e.amount) &&
        s.close <= e.day &&
        credit.amount <= e.amount,
      'Invalid issuer-confirmed statement credit.',
    )
    plus(creditAmounts, credit.id, sign * credit.amount)
    plus(creditMinimums, credit.id, sign * (credit.minimum ?? 0))
    if (s!.close === e.day) plus(sameDayCredits, credit.id, sign * e.amount)
  }
  for (const a of e.statementAllocations ?? []) {
    const s = bills.get(a.id)
    need(
      isPayment(e) &&
        Boolean(s) &&
        live(s!) &&
        s!.card === paidCard(e) &&
        s!.close <= e.day &&
        a.amount >= 0 &&
        a.amount <= Math.abs(cardDelta(e, s!.card)),
      'Invalid linked bill payment.',
    )
    if (s!.close === e.day) {
      plus(sameDayPayments, a.id, cardDelta(e, s!.card))
    }
  }
}

export async function checkRoundingEntry(book: Book, d: Document) {
  const { source } = book
  if (d.type === 'statement' && d.roundingEntry) {
    const rounding = await source.entry(d.roundingEntry)
    need(
      rounding?.kind === 'statement-rounding' &&
        rounding.linked === d.id &&
        !rounding.roundingUndo &&
        rounding.day === d.close &&
        rounding.legs.some((l) => l.account === d.card),
      'Issuer rounding ledger entry is missing or points to another charge.',
    )
  }
}

export function checkBillRecords(book: Book, d: Document) {
  const { entryHashes, rolls, sameDayPayments, creditAmounts, creditMinimums, sameDayCredits, deferred } = book
  if (d.type === 'statement')
    for (const x of d.released ?? []) {
      need(
        live(d) && entryHashes.has(x.entry) && (x.allocation === undefined || Number.isSafeInteger(x.allocation)),
        'A bill refers to a payment or credit that is not in the journal.',
      )
      if (x.statementCredit) statementCreditCheck(x.statementCredit)
    }
  if (d.type === 'bill-link') need(entryHashes.has(d.entry) && sortedDay(d.day), 'A bill link has no entry.')
  if (d.type === 'statement' && live(d)) {
    const after = sum(
      [...rolls.values()].flatMap((r) =>
        Object.entries(r.cardPayments?.[d.card] ?? {})
          .filter(([day]) => day > d.close)
          .map(([, v]) => v),
      ),
    )
    const credit = d.creditApplied ?? 0,
      sameDay = sameDayPayments.get(d.id) ?? 0,
      expected = statementPaid(d.total, credit, after, sameDay)
    need(
      credit === (creditAmounts.get(d.id) ?? 0) &&
        (d.minimumCreditApplied ?? 0) === (creditMinimums.get(d.id) ?? 0) &&
        (d.sameDayCredit ?? 0) === (sameDayCredits.get(d.id) ?? 0),
      'Statement credits disagree with their actual issuer postings.',
    )
    need(
      (d.sameDayPayment ?? 0) === sameDay && d.paid === expected && (d.deferred ?? 0) === (deferred.get(d.id) ?? 0),
      'Statement repayments disagree with the source journal.',
    )
  }
}

export function noteStatementRecording(book: Book, c: Command, revision: number) {
  const { statementRecordings } = book
  if (c.type === 'statement' && (statementRecordings.get(c.statement.id)?.revision ?? 0) < revision)
    statementRecordings.set(c.statement.id, { operation: c.id, revision, statement: c.statement })
}

export function noteRoundingRevision(book: Book, c: Command, revision: number | undefined) {
  const { roundings } = book
  const rounding = roundings.get(c.id)
  need(
    rounding &&
      ((c.type === 'statement' && c.statement.id === rounding.statement) ||
        (c.type === 'statement-withdraw' && c.statement === rounding.statement)),
    'Issuer rounding differs from its statement operation.',
  )
  rounding!.revision = revision
}

export function noteBillCommand(book: Book, c: Command, op: Operation, actual: SourceMeta | undefined) {
  const { docs, billEdits, closes, linkedLater, billLinked, originalCycles } = book
  if (c.type === 'purchase') originalCycles.set(c.id, c.nextCycle?.length ? c.nextCycle : undefined)
  if (c.type === 'statement' || c.type === 'statement-withdraw') {
    const id = c.type === 'statement' ? c.statement.id : c.statement
    billEdits.set(id, (billEdits.get(id) ?? 0) + 1)
    if (c.type === 'statement') (closes.get(id) ?? (closes.set(id, new Set()), closes.get(id)!)).add(c.statement.close)
  }
  if (c.type === 'statement-payment-allocation') {
    const audit = docs.get(c.id)
    need(
      op.parent &&
        audit?.type === 'bill-link' &&
        audit.after &&
        audit.entry === c.entry &&
        audit.day === c.day &&
        !actual,
      'A settlement allocation has no exact prior-state audit.',
    )
    linkedLater.add(c.entry)
  }
  if (c.type === 'bill-link') {
    const audit = docs.get(c.id)
    need(
      audit?.type === 'bill-link' && audit.entry === c.entry && audit.day === c.day,
      'A bill link has no audit record.',
    )
    billLinked.push({ revision: op.revision!, command: c })
  }
}

/** Recorded bills against the commands that recorded and later changed them. */
export function checkBills(book: Book) {
  for (const b of book.bills.values()) checkRecording(book, b)
  applyBillLinks(book)
  for (const check of book.laterChecks) check()
  checkNextCycles(book)
  checkRounding(book)
}

function checkRecording(book: Book, b: Statement) {
  const { statementRecordings, sourceMeta } = book
  const recording = statementRecordings.get(b.id)
  must(
    recording && b.recordedBy === recording.operation,
    fail('A bill recording identity differs from its canonical statement operation.'),
  )
  need(
    b.card === recording.statement.card &&
      b.name === recording.statement.name &&
      b.start === recording.statement.start &&
      b.close === recording.statement.close &&
      b.due === recording.statement.due &&
      b.total === recording.statement.total &&
      b.minimum === recording.statement.minimum,
    'A bill’s printed total or recorded cycle differs from its canonical statement operation.',
  )
  for (const payment of b.closingPayments) {
    const e = sourceMeta.get(payment.entry)
    need(
      e &&
        (e.kind === 'card-payment' || e.kind === 'emi-payment') &&
        (e.card ?? e.creditAccount) === b.card &&
        e.day === b.close &&
        e.revision !== undefined &&
        e.revision <= recording.revision,
      'Saved closing-payment membership must refer to a payment present at recording.',
    )
  }
  for (const charge of b.closingCharges) {
    const e = sourceMeta.get(charge.entry)
    need(
      e &&
        canPostNextCycle(e.kind) &&
        e.day >= b.start &&
        e.day <= b.close &&
        e.revision !== undefined &&
        e.revision <= recording.revision,
      'Saved closing-charge membership must refer to a charge present at recording.',
    )
  }
}

function applyBillLinks(book: Book) {
  const { linkedLater, billLinked, originalCycles } = book
  billLinked.sort((a, b) => a.revision - b.revision)
  for (const { command: c } of billLinked) {
    linkedLater.add(c.entry)
    if (c.nextCycle !== undefined) originalCycles.set(c.entry, c.nextCycle.length ? c.nextCycle : undefined)
  }
}

function checkNextCycles(book: Book) {
  const { nextCycles, originalCycles } = book
  for (const [id, cycle] of nextCycles)
    if (cycle || originalCycles.get(id))
      need(
        eq([...(cycle ?? [])].sort(), [...(originalCycles.get(id) ?? [])].sort()),
        'A charge moved to the next bill without a confirmation.',
      )
}

function checkRounding(book: Book) {
  const { bills, closes, roundings } = book
  const roundingNet = new Map<string, number>()
  for (const x of [...roundings.values()].sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0))) {
    need(
      bills.get(x.statement)?.close === x.day || closes.get(x.statement)?.has(x.day),
      'Issuer rounding is dated away from its statement.',
    )
    const key = canonical([x.statement, x.day]),
      previous = roundingNet.get(key) ?? 0,
      next = sum([previous, x.delta])
    if (x.adjusted)
      need(
        x.revision && previous !== 0 && next !== 0 && Math.abs(next) <= 100,
        'Issuer rounding revision did not replace an earlier adjustment with a valid net amount.',
      )
    if (x.undo) need(next === 0, 'Issuer rounding cancellation did not remove the previous net amount.')
    roundingNet.set(key, next)
  }
  for (const d of bills.values()) {
    const expected = roundingNet.get(canonical([d.id, d.close])) ?? 0
    need(
      Math.abs(expected) <= 100 && expected === (d.roundingDelta ?? 0),
      'Issuer rounding does not agree with its audit postings.',
    )
  }
}
