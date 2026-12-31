import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closingBalances } from '../../src/domain/cards/card-balance'
import { statementDifference } from '../../src/domain/core/math'
import type { Account } from '../../src/domain/core/model'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport } from '../../src/domain/statements/statement-import'
import { reviewId } from '../../src/domain/statements/statement-reconciliation'
import type { StatementReconciliation } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { bill, cardBook, emi, posting, spend } from '../support/book'
import type { Book } from '../support/book'

const day = '2026-05-22'
const cycle = { start: '2026-04-01', close: '2026-04-30', due: '2026-05-19' }
const originalAmount = 100_000
const chargeAmount = 25_013
const shop = 'Synthetic charge'
const initialPurchase = (book: Book) =>
  book.run(spend(originalAmount, { day: '2026-04-10', time: '10:15', label: 'Original shop' }))
const charge = (book: Book, next = false, at = '2026-04-29') =>
  book.run(spend(chargeAmount, { day: at, time: '17:20', label: shop, ...(next ? { nextCycle: ['card'] } : {}) }))
const record = (book: Book, total = originalAmount, next = false) =>
  book.run(bill(total, { ...cycle, closingDayNextBill: next }))
const move = (book: Book, entry: string, next: boolean) =>
  book.run({ type: 'bill-link', day, entry, nextCycle: next ? ['card'] : [] })

async function projection(
  book: Book,
  saved: number,
  live: number,
  deferred: number,
  total = originalAmount,
  id = 'bill',
) {
  const s = await book.bill(id)
  const { months } = await book.ledger.book()
  const account = await book.ledger.document<Account>('card')
  assert.equal(s.total, total, 'The issuer printed total was not changed.')
  assert.equal(s.ledger, saved, 'The historical closing snapshot only adjusts a movement it counted at recording.')
  assert.equal(s.deferred, deferred || undefined)
  assert.equal((await statementBillProof(book.ledger, s)).closing, live)
  assert.equal((await closingBalances(book.ledger, months, account, [s]))[id], live)
  const unavailable = await closingBalances(book.ledger, months, undefined, [s])
  assert.equal(
    statementDifference({ ...s, ledger: unavailable[id] ?? s.ledger }),
    total - Math.max(0, -saved),
    'Fallback uses the exact saved projection.',
  )
}

for (const initiallyNext of [false, true])
  test(
    'Late-entered charge ' +
      (initiallyNext ? 'already deferred' : 'inside the date range') +
      ' cannot rewrite the previous saved debt',
    async () => {
      const book = await cardBook()
      await initialPurchase(book)
      await record(book)
      const entry = await charge(book, initiallyNext)
      await projection(
        book,
        -originalAmount,
        initiallyNext ? -originalAmount : -originalAmount - chargeAmount,
        initiallyNext ? -chargeAmount : 0,
      )
      await move(book, entry, !initiallyNext)
      await projection(
        book,
        -originalAmount,
        initiallyNext ? -originalAmount - chargeAmount : -originalAmount,
        initiallyNext ? 0 : -chargeAmount,
      )
      await move(book, entry, initiallyNext)
      await projection(
        book,
        -originalAmount,
        initiallyNext ? -originalAmount : -originalAmount - chargeAmount,
        initiallyNext ? -chargeAmount : 0,
      )
      assert.equal(await book.balance('card'), -originalAmount - chargeAmount)
      await book.restorable()
    },
  )

test('A later unrelated charge never gets absorbed when explicitly moving a known saved charge', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  const entry = await charge(book)
  await record(book, originalAmount + chargeAmount)
  const other = 12_003
  await book.run(spend(other, { day: '2026-04-28', label: 'Other later charge' }))
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount - other, -chargeAmount, originalAmount + chargeAmount)
  await move(book, entry, false)
  await projection(
    book,
    -originalAmount - chargeAmount,
    -originalAmount - chargeAmount - other,
    0,
    originalAmount + chargeAmount,
  )
  await book.restorable()
})

for (const initiallyNext of [false, true])
  test(
    'An explicit side change moves a charge present at recording ' + (initiallyNext ? 'out then in' : 'in then out'),
    async () => {
      const book = await cardBook()
      await initialPurchase(book)
      const entry = await charge(book, initiallyNext),
        printed = originalAmount + (initiallyNext ? 0 : chargeAmount)
      await record(book, printed)
      await move(book, entry, !initiallyNext)
      const after = -originalAmount - (initiallyNext ? chargeAmount : 0)
      await projection(book, after, after, initiallyNext ? 0 : -chargeAmount, printed)
      await move(book, entry, initiallyNext)
      await projection(book, -printed, -printed, initiallyNext ? -chargeAmount : 0, printed)
      await book.restorable()
    },
  )

test('A previously inferred next-bill closing-day charge is never subtracted twice', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  const entry = await charge(book, false, cycle.close)
  await record(book, originalAmount, true)
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount)
  await move(book, entry, false)
  await projection(book, -originalAmount, -originalAmount, 0)
  await book.restorable()
})

const nextCycle = { start: '2026-05-01', close: '2026-05-20', due: '2026-06-10' }
const source = (next: boolean): StatementImport => {
  const sourceHash = (next ? '2' : '1').padStart(64, 'a')
  const amount = next ? chargeAmount : originalAmount
  return {
    type: 'statement-import',
    card: 'card',
    id: statementImportId(sourceHash),
    sourceHash,
    stagedOn: day,
    reviewed: { defaultTime: '00:30' },
    data: {
      version: 1,
      issuer: 'scapia',
      currency: 'INR',
      period: { ...(next ? nextCycle : cycle), statementDate: next ? nextCycle.due : cycle.due },
      pages: ['text'],
      issues: [],
      rows: [
        {
          id: 'row:1',
          day: next ? '2026-04-29' : '2026-04-10',
          time: next ? '17:20' : '10:15',
          description: next ? shop : 'Original shop',
          ...(next ? { postedDay: '2026-05-01' } : {}),
          amount,
          kind: 'purchase',
          direction: 'charge',
          bucket: 'transactions',
          page: 1,
        },
      ],
      printed: {
        previousBalance: next ? originalAmount : 0,
        totalDebits: amount,
        totalCredits: 0,
        totalDue: (next ? originalAmount : 0) + amount,
        minimumDue: 0,
        financeCharges: 0,
        cashWithdrawal: 0,
        feesAndInterest: 0,
      },
    },
  }
}
const stage = (book: Book, s: StatementImport) => book.run({ type: 'statement-import', day, staged: s })
const session = async (book: Book, s: StatementImport, action: StatementSessionAction) =>
  book.run({ type: 'statement-session', day, importId: s.id, expectedRevision: await book.adapter.revision(), action })
const pin = (book: Book, s: StatementImport, entry: string) =>
  session(book, s, { type: 'review', action: { type: 'link', entry, as: 'purchase', rows: [{ row: 'row:1' }] } })
const clear = (book: Book, s: StatementImport) =>
  session(book, s, { type: 'review', action: { type: 'clear', row: 'row:1' } })

// The saved membership follows the issuer evidence available at recording, not the journal date.
test('A charge pinned before recording retains its saved side through Activity and Clear', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  const entry = await charge(book),
    later = source(true)
  await stage(book, later)
  await pin(book, later, entry)
  await record(book)
  assert.deepEqual(
    (await book.bill()).closingCharges.find((x) => x.entry === entry),
    { entry, counted: false },
  )
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount)
  await move(book, entry, false)
  await projection(book, -originalAmount, -originalAmount, 0)
  await move(book, entry, true)
  await clear(book, later)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount)
  await move(book, entry, false)
  await projection(book, -originalAmount - chargeAmount, -originalAmount - chargeAmount, 0)
  assert.deepEqual(
    (await book.bill()).closingCharges.find((x) => x.entry === entry),
    { entry, counted: true },
  )
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount)
  await book.restorable()
})

test('A charge with an earlier saved next-cycle confirmation cannot be removed twice after later source Clear', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  const entry = await charge(book, true),
    earlier = source(false),
    later = source(true)
  await record(book)
  await stage(book, earlier)
  await session(book, earlier, { type: 'add', includeMatches: true, rows: [] })
  await session(book, earlier, { type: 'review', action: { type: 'attach-bill', bill: 'bill' } })
  const id = (await book.ledger.document<StatementReconciliation>(reviewId(earlier.id)))!.bill!.id
  assert.deepEqual(
    (await book.bill(id)).closingCharges.find((x) => x.entry === entry),
    { entry, counted: false },
  )
  await stage(book, later)
  await pin(book, later, entry)
  await move(book, entry, false)
  await projection(book, -originalAmount, -originalAmount, 0, originalAmount, id)
  await clear(book, later)
  await projection(book, -originalAmount, -originalAmount - chargeAmount, 0, originalAmount, id)
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount, originalAmount, id)
  await move(book, entry, false)
  await projection(book, -originalAmount - chargeAmount, -originalAmount - chargeAmount, 0, originalAmount, id)
  await book.restorable()
})

test('Correction and restoration cannot retrofit a new posting into an earlier saved close', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  const entry = await charge(book),
    printed = originalAmount + chargeAmount
  await record(book, printed)
  const correctedAmount = 30_021
  const correction = await book.run({
    id: 'fix-charge',
    day,
    type: 'correct',
    entry,
    reason: 'Synthetic corrected amount',
    replacement: {
      id: 'fix-charge:corrected',
      ...spend(correctedAmount, { day: '2026-04-29', time: '17:20', label: shop }),
    },
  })
  const corrected = correction + ':corrected'
  await move(book, corrected, true)
  await projection(book, -printed, -originalAmount, -correctedAmount, printed)
  await move(book, corrected, false)
  await projection(book, -printed, -originalAmount - correctedAmount, 0, printed)
  await book.run({ type: 'delete', day, entry: corrected })
  const restored = (await book.run({ type: 'restore', day, entry: corrected })) + ':restored'
  await move(book, restored, true)
  await projection(book, -printed, -originalAmount, -correctedAmount, printed)
  await move(book, restored, false)
  await projection(book, -printed, -originalAmount - correctedAmount, 0, printed)
  assert.equal(
    (await book.bill()).closingCharges.some((x) => x.entry === corrected || x.entry === restored),
    false,
  )
  await record(book, originalAmount + correctedAmount)
  assert.deepEqual(
    (await book.bill()).closingCharges.find((x) => x.entry === restored),
    { entry: restored, counted: true },
  )
  assert.equal(
    (await book.bill()).closingCharges.some((x) => x.entry === entry || x.entry === corrected),
    false,
  )
  await move(book, restored, true)
  await projection(book, -originalAmount, -originalAmount, -correctedAmount, originalAmount + correctedAmount)
  await move(book, restored, false)
  await projection(
    book,
    -originalAmount - correctedAmount,
    -originalAmount - correctedAmount,
    0,
    originalAmount + correctedAmount,
  )
  await book.restorable()
})

test('A movable split purchase has an independent saved contribution on each card', async () => {
  const book = await cardBook()
  await book.account('other-card', 'card')
  await initialPurchase(book)
  const other = 19_999
  const entry = await book.run(
    spend(chargeAmount, {
      day: '2026-04-29',
      funding: [
        { account: 'card', amount: chargeAmount },
        { account: 'other-card', amount: other },
      ],
    }),
  )
  await record(book, originalAmount + chargeAmount)
  await book.run(bill(other, { ...cycle, id: 'other-bill', card: 'other-card', closingDayNextBill: false }))
  const second = await book.bill('other-bill')
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -chargeAmount, originalAmount + chargeAmount)
  assert.deepEqual(await book.bill('other-bill'), second)
  await book.run({ type: 'bill-link', day, entry, nextCycle: ['card', 'other-card'] })
  assert.equal((await book.bill('other-bill')).ledger, 0)
  assert.equal((await book.bill('other-bill')).deferred, -other)
  await book.run({ type: 'bill-link', day, entry, nextCycle: ['other-card'] })
  await projection(
    book,
    -originalAmount - chargeAmount,
    -originalAmount - chargeAmount,
    0,
    originalAmount + chargeAmount,
  )
  assert.equal((await book.bill('other-bill')).ledger, 0)
  await book.run({ type: 'bill-link', day, entry, nextCycle: [] })
  assert.deepEqual(await book.bill('other-bill'), second)
  await book.restorable()
})

test('A late-entered issuer installment also stays outside the old saved snapshot', async () => {
  const book = await cardBook()
  await initialPurchase(book)
  await book.run({ id: 'emi-purchase', ...spend(600_00, { day: '2026-03-05' }) })
  await book.run(emi('plan', 'emi-purchase', 600_00, 3, '2026-03-05'))
  await book.run({ type: 'emi-convert', day: '2026-03-06', plan: 'plan' })
  await record(book)
  const entry = await book.run({
    id: 'late-emi',
    type: 'emi-bill',
    day: '2026-04-29',
    plan: 'plan',
    installment: 'plan:0',
    actual: posting('2026-04-29', 200_00),
  })
  await projection(book, -originalAmount, -originalAmount - 200_00, 0)
  await move(book, entry, true)
  await projection(book, -originalAmount, -originalAmount, -200_00)
  await move(book, entry, false)
  await projection(book, -originalAmount, -originalAmount - 200_00, 0)
  assert.equal(
    (await book.bill()).closingCharges.some((x) => x.entry === entry),
    false,
  )
  assert.equal((await book.plan('plan')).installments[0].actual?.principal, 200_00)
  await book.restorable()
})
