import { addDays, isTime, addRollup, integer, key, label, money, must, sum } from '../../domain/core/math'
import { holdingKinds, liquidKinds } from '../../domain/core/model'
import { applyRollup } from '../../domain/ledger/rollup'
import { isStandalone, statementEmiUndoKinds, undoable } from '../../domain/ledger/kinds'
import { baseKind, direction } from '../../domain/statements/statements'
import { entryReceipts } from '../../domain/ledger/journal-operations'
import { attachmentBytes, digest } from '../core/repository'
import { need, fail, eq, sortedDay, plus, singleEquity, eventKinds } from './integrity-book'
import { checkEntryRewardUse, checkRewardCredit } from './integrity-rewards'
import { checkNextCycle, noteRounding, checkEntryBills, normalizedCredit } from './integrity-bills'
import { checkPersonMovement, expectPersonBalance, checkAllocations } from './integrity-debts'
import { checkLoanContribution, checkEmiOffset, checkEmiTax, checkEmiPosting } from './integrity-plans'
import type { Catalog, Document, Entry, Rollup, Statement, Id, Attachment } from '../../domain/core/model'
import type { Book, Legs } from './integrity-book'

const refMap = (parts: { account: Id; delta: number }[]) => Object.fromEntries(parts.map((p) => [p.account, p.delta]))
const moneyMap = (parts: { account: Id; amount: number }[]) =>
  Object.fromEntries(parts.map((p) => [p.account, p.amount]))
const sharesMap = (parts: { person: Id; amount: number }[]) =>
  Object.fromEntries(parts.map((p) => [p.person, p.amount]))

export function receiptRecord(bytes: Uint8Array<ArrayBuffer>): Attachment {
  const split = bytes.indexOf(10)
  must(split > 0 && split < 2048, fail('Malformed receipt metadata.'))
  const info = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, split)))
  must(info && typeof info === 'object', fail('Malformed receipt identity.'))
  key(info.id)
  const att = { id: info.id, name: info.name, mime: info.mime, bytes: bytes.slice(split + 1) }
  attachmentBytes(att)
  return att
}

/** One pass over the entries, then the reversals and deletions it collected. */
export async function checkJournal(book: Book, categoryKeys: Set<Id>, histories: Map<Id, Statement[]>) {
  const { source, check } = book
  const reversals: Entry[] = [],
    hidden = new Set<Id>(),
    voided = new Map<Id, NonNullable<Entry['voided']>>()
  for await (const { hash, value: e } of source.scan<Entry>('entries')) {
    check()
    const zeroCheckout = checkEntryFacts(e)
    checkEntryRewardUse(book, e)
    const legs = checkPostingLegs(book, e, zeroCheckout, categoryKeys)
    if (e.hidden) hidden.add(e.id)
    if (e.voided) {
      need(
        ['reversed', 'corrected', 'deleted'].includes(e.voided.how) && e.kind !== 'reversal',
        'Invalid cancelled entry.',
      )
      voided.set(e.id, e.voided)
    }
    checkNextCycle(book, e, legs, histories)
    if (baseKind(e) !== 'refund') need(e.refund === 0, 'A non-refund entry contains a refund.')
    if (e.kind === 'purchase') checkPurchase(book, e, legs)
    else if (e.kind === 'refund') checkRefund(book, e, legs)
    else if (e.kind === 'cashback' || e.kind === 'emi-offset') checkCashback(book, e, legs)
    else if (e.kind === 'reward-credit') checkRewardCredit(book, e, legs)
    else if (e.kind === 'income') checkIncome(book, e, legs)
    else if (e.kind === 'transfer' || e.kind === 'loan-draw') checkTransfer(book, e, legs)
    else if (
      e.kind === 'opening' ||
      e.kind === 'adjustment' ||
      e.kind === 'valuation' ||
      e.kind === 'statement-rounding'
    )
      checkBalanceEntry(book, e, legs)
    else if (['lend', 'borrow', 'settle-in', 'settle-out'].includes(e.kind)) checkPersonMovement(book, e, legs)
    else if (e.kind === 'loan-contribution') checkLoanContribution(book, e, legs)
    else if (e.kind === 'card-payment') checkCardPayment(book, e, legs)
    else if (e.kind === 'reversal') checkReversalEntry(book, e, reversals)
    else if (e.kind === 'emi-tax') checkEmiTax(book, e, legs)
    else if (['emi-convert', 'emi-bill', 'emi-close', 'emi-payment', 'emi-adopt'].includes(e.kind))
      checkEmiPosting(book, e, legs)
    checkAllocations(book, e, legs)
    noteReceipts(book, e)
    checkEntryBills(book, e, legs)
    recordEntry(book, e, hash, legs)
  }
  for (const e of reversals) await checkReversal(book, e)
  checkDeletions(book, hidden, voided)
}

function checkEntryFacts(e: Entry) {
  need(e && typeof e === 'object' && eventKinds.includes(e.kind), 'Unknown journal entry.')
  key(e.id)
  label(e.label)
  need(sortedDay(e.day), 'A future-dated actual posting must be corrected in the original version.')
  const zeroCheckout =
    e.amount === 0 &&
    Boolean(e.rewardUse) &&
    (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase'))
  money(e.amount, zeroCheckout)
  money(e.own, true)
  need(e.own <= e.amount, 'Personal share exceeds the movement.')
  need(e.time === undefined || isTime(e.time), 'Invalid local transaction time.')
  need(e.timeFilled === undefined || (e.timeFilled === true && isTime(e.time)), 'Invalid filled transaction time.')
  if (e.issuerDay !== undefined)
    need(
      baseKind(e) === 'emi-bill' && sortedDay(e.issuerDay) && addDays(e.issuerDay, -1) === e.day,
      'Invalid issuer date on an installment.',
    )
  return zeroCheckout
}

function checkPostingLegs(book: Book, e: Entry, zeroCheckout: boolean, categoryKeys: Set<Id>): Legs {
  const { totals, acct, doc } = book
  for (const n of [e.income, e.spend, e.refund, e.cashback, e.cashIn, e.cashOut]) integer(n)
  const takenBack = e.kind === 'reversal' && (e.cashIn < 0 || e.cashOut < 0)
  need(
    (takenBack || (e.cashIn >= 0 && e.cashOut >= 0)) &&
      (e.legs.length >= 2 || (zeroCheckout && e.legs.length === 0)) &&
      e.legs.length <= 63 &&
      new Set(e.legs.map((l) => l.account)).size === e.legs.length &&
      sum(e.legs.map((l) => l.delta)) === 0,
    'Unbalanced or invalid posting legs.',
  )
  if (e.category) need(categoryKeys.has(e.category), 'Missing journal category.')
  if (e.project) doc(e.project, 'project')
  const real = e.legs.filter((l) => !l.account.startsWith('@')),
    virtual = e.legs.filter((l) => l.account.startsWith('@'))
  for (const l of virtual)
    need(
      ['@equity', '@spend', '@income', '@cashback', '@reward-credit'].includes(l.account),
      'Unknown balancing account.',
    )
  const pos = real.filter((l) => l.delta > 0),
    neg = real.filter((l) => l.delta < 0)
  for (const l of real) {
    acct(l.account)
    integer(l.delta)
    need(l.delta !== 0, 'Zero posting leg.')
    plus(totals, l.account, l.delta)
  }
  const pseudo = (id: string) => virtual.find((l) => l.account === id)?.delta ?? 0
  need(
    pseudo('@spend') === e.spend &&
      pseudo('@income') === -e.income &&
      pseudo('@cashback') === -e.cashback &&
      pseudo('@reward-credit') === (baseKind(e) === 'reward-credit' ? -direction(e) * e.amount : 0),
    'Summary classifications do not agree with posting legs.',
  )
  const cash = sum(real.filter((l) => liquidKinds.includes(acct(l.account).kind)).map((l) => l.delta))
  const noncash =
    ['opening', 'adjustment', 'valuation', 'statement-rounding'].includes(e.kind) ||
    (e.kind === 'reversal' && ['adjustment', 'valuation', 'opening'].includes(e.reversalKind ?? ''))
  if (takenBack)
    need(
      !noncash && -e.cashIn === Math.max(-cash, 0) && -e.cashOut === Math.max(cash, 0),
      'Cash taken back does not agree with the journal.',
    )
  else
    need(
      e.cashIn === (noncash ? 0 : Math.max(cash, 0)) && e.cashOut === (noncash ? 0 : Math.max(-cash, 0)),
      'Cash movement does not agree with the journal.',
    )
  return { real, virtual, pos, neg, pseudo }
}

function checkPurchase(book: Book, e: Entry, legs: Legs) {
  const { docKeys, acct, claim } = book
  const { virtual, pos, neg } = legs
  const s = claim(e.id),
    q = s.q
  need(
    eq(e.rewardUse, q.rewardUse) &&
      !s.purchase &&
      e.amount === q.total &&
      e.own === q.own &&
      e.spend === q.own &&
      e.project === q.project &&
      e.category === q.category,
    'Purchase source differs from its claim.',
  )
  need(
    eq(moneyMap(q.funding), Object.fromEntries(neg.map((l) => [l.account, -l.delta]))) &&
      eq(sharesMap(q.shares), Object.fromEntries(pos.map((l) => [l.account, l.delta]))),
    'Purchase funding or ownership differs from posting legs.',
  )
  for (const l of pos) acct(l.account, ['person'])
  for (const l of neg) acct(l.account, [...liquidKinds, 'card', 'loan'])
  need(
    virtual.every((l) => l.account === '@spend'),
    'Invalid purchase classification.',
  )
  if (e.linked)
    need(['subscription', 'holding'].includes(docKeys.get(e.linked) ?? ''), 'Purchase recurrence link is missing.')
  s.purchase = { day: e.day, label: e.label }
}

function checkRefund(book: Book, e: Entry, legs: Legs) {
  const { acct, claim, kindOf } = book
  const { virtual, pos, neg } = legs
  const s = claim(e.linked)
  need(
    pos.length === 1 &&
      pos[0].delta === e.amount &&
      [...liquidKinds, 'card'].includes(kindOf(pos[0])) &&
      e.refund === e.amount &&
      e.spend === -e.own &&
      virtual.every((l) => l.account === '@spend'),
    'Refund does not agree with the credit or personal allocation.',
  )
  s.refund = sum([s.refund, e.amount])
  s.ownRefund = sum([s.ownRefund, e.own])
  for (const l of neg) {
    acct(l.account, ['person'])
    need(
      s.q.shares.some((x) => x.person === l.account),
      'Refund owner did not fund the original purchase.',
    )
    plus(s.shareRefund, l.account, -l.delta)
  }
}

function checkCashback(book: Book, e: Entry, legs: Legs) {
  const { claim, kindOf } = book
  const { real, virtual } = legs
  need(
    real.length === 1 &&
      [...liquidKinds, 'card'].includes(kindOf(real[0])) &&
      e.cashback === real[0].delta &&
      Math.abs(e.cashback) === e.amount &&
      virtual.every((l) => l.account === '@cashback'),
    'Invalid separately posted cashback.',
  )
  if (e.kind === 'cashback') need(e.cashback === e.amount, 'Direct cashback must be a positive actual credit.')
  if (e.kind === 'emi-offset') {
    checkEmiOffset(book, e)
  } else if (e.linked) {
    const s = claim(e.linked)
    s.cashback = sum([s.cashback, e.cashback])
  }
}

function checkIncome(book: Book, e: Entry, legs: Legs) {
  const { kindOf } = book
  const { real, virtual, pos } = legs
  need(
    real.length === 1 &&
      pos.length === 1 &&
      liquidKinds.includes(kindOf(pos[0])) &&
      e.income === e.amount &&
      pos[0].delta === e.amount &&
      virtual.every((l) => l.account === '@income'),
    'Invalid income posting.',
  )
}

function checkTransfer(book: Book, e: Entry, legs: Legs) {
  const { acct } = book
  const { real, virtual, pos, neg } = legs
  need(
    !virtual.length &&
      real.length === 2 &&
      pos.length === 1 &&
      neg.length === 1 &&
      pos[0].delta === e.amount &&
      neg[0].delta === -e.amount,
    'Invalid transfer.',
  )
  if (e.kind === 'loan-draw') {
    acct(neg[0].account, ['loan'])
    acct(pos[0].account, liquidKinds)
  } else for (const l of real) acct(l.account, [...liquidKinds, ...holdingKinds])
}

function checkBalanceEntry(book: Book, e: Entry, legs: Legs) {
  const { acct, kindOf } = book
  const { real } = legs
  singleEquity(e, legs)
  if (e.kind === 'valuation') acct(real[0].account, holdingKinds)
  if (e.kind === 'statement-rounding') noteRounding(book, e, legs)
  if (kindOf(real[0]) === 'person') expectPersonBalance(book, e, legs)
}

function checkCardPayment(book: Book, e: Entry, { virtual, pos, neg }: Legs) {
  const { kindOf } = book
  need(
    !virtual.length &&
      pos.length === 1 &&
      kindOf(pos[0]) === 'card' &&
      pos[0].delta === e.amount &&
      neg.every((l) => [...liquidKinds, 'person'].includes(kindOf(l))),
    'Invalid card repayment.',
  )
}

function checkReversalEntry(book: Book, e: Entry, reversals: Entry[]) {
  const { reversedOriginal, claim } = book
  need(e.linked && !reversedOriginal.has(e.linked), 'A movement was reversed twice.')
  reversedOriginal.add(e.linked!)
  reversals.push(e)
  need(
    e.reversalKind === undefined || undoable.has(e.reversalKind) || statementEmiUndoKinds.includes(e.reversalKind),
    'This posting cannot be taken back.',
  )
  if (e.reversalKind === 'purchase') {
    const s = claim(e.linked)
    s.reversed = true
  }
}

function noteReceipts(book: Book, e: Entry) {
  const { receipts } = book
  for (const id of entryReceipts(e)) {
    key(id)
    need(!receipts.has(id), 'A receipt has multiple current owners.')
    receipts.set(id, e.id)
  }
}

function recordEntry(book: Book, e: Entry, hash: string, { pos }: Legs) {
  const { entryHashes, rolls, sourceMeta } = book
  const month = e.day.slice(0, 7)
  const roll = rolls.get(month) ?? addRollup(month)
  applyRollup(roll, e)
  rolls.set(month, roll)
  need(!entryHashes.has(e.id), 'Duplicate journal identity.')
  entryHashes.set(e.id, hash)
  sourceMeta.set(e.id, {
    kind: e.kind,
    day: e.day,
    issuerDay: e.issuerDay,
    amount: e.amount,
    category: e.category,
    linked: e.linked,
    person: e.person,
    allocations: e.allocations?.map((a) => a.obligation),
    card: e.cardPaymentTo,
    installment: e.installment,
    statement: e.statement,
    time: e.time,
    rewardUse: e.rewardUse,
    statementCredit: e.statementCredit,
    creditAccount: pos.length === 1 ? pos[0].account : undefined,
  })
}

async function checkReversal(book: Book, e: Entry) {
  const { source, accounts, docs, loanReversals, claim } = book
  const original = await source.entry(e.linked!)
  must(original && original.kind !== 'reversal' && original.day <= e.day, fail('Invalid compensating entry link.'))
  need(
    eq(refMap(e.legs), Object.fromEntries(original.legs.map((l) => [l.account, -l.delta]))) &&
      eq(e.rewardUse, original.rewardUse) &&
      e.spend === -original.spend &&
      e.income === -original.income &&
      e.refund === 0 - original.refund &&
      e.cashback === 0 - original.cashback &&
      e.amount === original.amount &&
      (!e.reversalKind || e.reversalKind === original.kind),
    'Compensating movement differs from its original.',
  )
  need(
    e.day === original.day
      ? e.cashIn === -original.cashIn && e.cashOut === -original.cashOut
      : e.cashIn >= 0 && e.cashOut >= 0,
    'An entry removes its cash movement when it is taken back on its own date, and only then.',
  )
  if (!isStandalone(original.kind)) need(e.day === original.day, 'A linked entry was taken back on another date.')
  need(
    eq(e.nextCycle, e.day === original.day ? original.nextCycle : undefined) &&
      eq(normalizedCredit(e.statementCredit), normalizedCredit(original.statementCredit)) &&
      eq(
        e.statementAllocations?.map((a) => a.id),
        original.statementAllocations?.map((a) => a.id),
      ),
    'A cancelling posting and its original count towards different bills.',
  )
  need(
    eq(
      e.allocations,
      original.allocations?.map((a) => ({ obligation: a.obligation, amount: -a.amount })),
    ) &&
      eq(e.shares, original.shares) &&
      e.own === original.own,
    'A cancelling posting differs from the ownership of its original.',
  )
  need(!original.voided || original.voided.by === e.id, 'A cancelled entry points to another posting.')
  if (original.kind === 'refund') {
    const s = claim(original.linked)
    s.refund = sum([s.refund, -original.amount])
    s.ownRefund = sum([s.ownRefund, -original.own])
    for (const x of original.shares ?? []) plus(s.shareRefund, x.person, -x.amount)
  }
  if (original.kind === 'cashback' && original.linked) {
    const s = claim(original.linked)
    s.cashback = sum([s.cashback, -original.amount])
  }
  if (original.kind === 'lend' || original.kind === 'borrow') loanReversals.add('obligation:' + original.id)
  if (original.kind === 'adjustment' && original.legs.some((l) => accounts.get(l.account)?.kind === 'person'))
    loanReversals.add('adjustment:' + original.id)
  const marker = docs.get('reversed:' + original.id)
  need(marker?.type === 'reversed' && marker.by === e.id, 'Missing reversal audit marker.')
}

function checkDeletions(book: Book, hidden: Set<Id>, voided: Map<Id, NonNullable<Entry['voided']>>) {
  const { docs, entryHashes, deletions } = book
  for (const [id, v] of voided) {
    const marker = docs.get('reversed:' + id)
    need(
      marker?.type === 'reversed' && marker.by === v.by && entryHashes.has(v.by),
      'A cancelled entry has no cancelling posting.',
    )
  }
  for (const [id, d] of deletions) {
    need(
      hidden.has(id) &&
        hidden.has(d.reversal) &&
        voided.get(id)?.how === 'deleted' &&
        voided.get(id)?.by === d.reversal,
      'A deleted entry has no matching postings.',
    )
    if (d.restored) need(entryHashes.has(d.restored), 'A restored entry is missing.')
  }
  need(hidden.size === deletions.size * 2, 'A hidden entry has no deletion record.')
}

export function checkHistoryRecord(book: Book, d: Document) {
  const { receipts, entryHashes } = book
  if (d.type === 'receipt-link')
    need(
      entryHashes.has(d.entry) &&
        ((d.removed && receipts.get(d.receipt) === undefined) || (!d.removed && receipts.get(d.receipt) === d.entry)),
      'Receipt link history differs from the current posting.',
    )
  if (d.type === 'correction')
    need(
      entryHashes.has(d.original) && entryHashes.has(d.reversal) && (!d.replacement || entryHashes.has(d.replacement)),
      'Incomplete correction history.',
    )
  if (d.type === 'amendment' || d.type === 'reconciliation')
    if (d.entry) need(entryHashes.has(d.entry), 'Audit history references a missing posting.')
}

export async function checkReconciliation(book: Book, d: Document) {
  const { source } = book
  if (d.type === 'reconciliation') {
    if (d.entry) {
      const e = await source.entry(d.entry)
      need(
        e?.kind === (d.mode === 'valuation' ? 'valuation' : 'adjustment') &&
          e.day === d.day &&
          e.legs.find((l) => l.account === d.account)?.delta === d.change,
        'Reconciliation or valuation does not agree with its actual movement.',
      )
    } else need(d.change === 0, 'A balance check with a difference is missing its movement.')
  }
}

export async function checkMonths(book: Book, cat: Catalog) {
  const { source, rolls } = book
  const seenMonths = new Set<string>()
  for await (const { value: old } of source.scan<Rollup>('months')) {
    const got = rolls.get(old.month)
    seenMonths.add(old.month)
    need(Boolean(got), 'Monthly rollup has no source journal.')
    need(eq(old, got), 'Monthly summary differs from the independently rebuilt journal.')
  }
  need(seenMonths.size === rolls.size, 'A journal month has no stored summary.')
  need(eq([...rolls.keys()].sort(), [...cat.months].sort()), 'Catalog months do not agree with the journal.')
}

export async function checkReceipts(book: Book) {
  const { source, check, receipts, receiptLinks, receiptHashes } = book
  const seenReceipts = new Set<Id>(),
    activeReceiptLinks = new Map(receiptLinks.filter((l) => !l.removed).map((l) => [l.receipt, l]))
  for await (const { value } of source.scan<Uint8Array<ArrayBuffer>>('receipts')) {
    check()
    const att = receiptRecord(value)
    need(receipts.has(att.id) && !seenReceipts.has(att.id), 'Unlinked or duplicated receipt.')
    seenReceipts.add(att.id)
    receiptHashes.set(att.id, await digest(value))
    const link = activeReceiptLinks.get(att.id)
    need(
      link && link.name === att.name && link.mime === att.mime && link.size === att.bytes.length,
      'Receipt metadata differs from the authenticated attachment.',
    )
  }
  need(seenReceipts.size === receipts.size, 'A linked receipt is missing.')
}
