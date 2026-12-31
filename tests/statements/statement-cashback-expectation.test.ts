import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CashbackExpectation } from '../../src/domain/core/model'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport } from '../../src/domain/statements/statement-import'
import { simpleAmountCorrection } from '../../src/domain/statements/statement-session'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { cardBook, spend } from '../support/book'
import type { Book } from '../support/book'

const day = '2026-12-24'
const purchaseDay = '2026-11-08'
const purchaseName = 'Blue Kettle Cafe'
const originalAmount = 450_00
const differentAmount = 540_73
const session = async (book: Book, source: StatementImport, action: StatementSessionAction) =>
  book.run({ type: 'statement-session', day, importId: source.id, expectedRevision: await book.adapter.revision(), action })
const expectation = (book: Book, purchase: string, values: Pick<CashbackExpectation, 'amount' | 'rateBps'> = {}) =>
  book.run({ type: 'cashback-expectation', day, purchase, ...values })

async function stage(book: Book, amount: number) {
  const sourceHash = 'abab'.repeat(16)
  const source: StatementImport = {
    type: 'statement-import',
    id: statementImportId(sourceHash),
    card: 'card',
    sourceHash,
    stagedOn: day,
    reviewed: { defaultTime: '00:30' },
    data: {
      version: 1,
      issuer: 'hdfc',
      currency: 'INR',
      period: { start: '2026-11-01', close: '2026-11-30', due: '2026-12-19', statementDate: '2026-11-30' },
      pages: ['text'],
      issues: [],
      rows: [{
        id: 'row:1',
        day: purchaseDay,
        time: '13:10',
        amount,
        description: purchaseName,
        direction: 'charge',
        kind: 'purchase',
        bucket: 'transactions',
        page: 1,
      }],
      printed: {
        previousBalance: 0,
        totalDue: amount,
        totalDebits: amount,
        totalCredits: 0,
        financeCharges: 0,
        minimumDue: 0,
      },
    },
  }
  await book.run({ type: 'statement-import', day, staged: source })
  return source
}

async function postedPurchase(book: Book, amount: number) {
  const source = await stage(book, amount)
  await session(book, source, {
    type: 'add',
    rows: [{ row: 'row:1', time: '13:10', name: purchaseName, category: 'food' }],
    includeMatches: false,
  })
  const entry = (await book.ledger.movements('card', purchaseDay, purchaseDay)).find((movement) => movement.kind === 'purchase')
  assert.ok(entry)
  return { source, entry }
}

async function assertUnchangedOnReject(book: Book, trySave: () => Promise<unknown>, error: RegExp) {
  const revision = await book.adapter.revision()
  const balance = await book.balance('card')
  await assert.rejects(trySave, error)
  assert.equal(await book.adapter.revision(), revision)
  assert.equal(await book.balance('card'), balance)
}

test('Undo respects an active expectation and succeeds once the audited expectation is cleared', async () => {
  const book = await cardBook()
  const { source, entry } = await postedPurchase(book, originalAmount)
  const undo = () => session(book, source, { type: 'undo' })
  await expectation(book, entry.id, { rateBps: 1000 })
  assert.equal(await book.balance('card'), -originalAmount)
  assert.match((await book.ledger.statementUndo(source.id)).blocked.join(' '), /cashback expectation/i)
  await assertUnchangedOnReject(book, undo, /cashback expectation/i)

  await expectation(book, entry.id)
  const cleared = await book.ledger.document<CashbackExpectation>('cashback-expectation:' + entry.id)
  assert.equal(cleared?.type, 'cashback-expectation', 'Clearing keeps the audited document.')
  assert.equal(cleared.amount, undefined)
  assert.equal(cleared.rateBps, undefined)
  assert.deepEqual((await book.ledger.statementUndo(source.id)).blocked, [])
  await undo()
  assert.equal(await book.balance('card'), 0)
  assert.equal((await book.ledger.entry(entry.id))?.voided?.how, 'reversed')
  await book.restorable()
})

test('An explicit zero expectation still requires clearing before correction or its inverse', async () => {
  const book = await cardBook()
  const original = await book.run(spend(originalAmount, { day: purchaseDay, time: '13:12', label: purchaseName }))
  const source = await stage(book, differentAmount)
  const correct = () => session(book, source, { type: 'correct', row: 'row:1', entry: original })
  const undo = () => session(book, source, { type: 'undo' })

  await expectation(book, original, { amount: 0 })
  assert.equal(await simpleAmountCorrection(book.ledger, source, original), undefined)
  await assertUnchangedOnReject(book, correct, /uncoupled card purchase/i)
  await expectation(book, original)
  assert.equal((await simpleAmountCorrection(book.ledger, source, original))?.id, original)
  await correct()
  assert.equal(await book.balance('card'), -differentAmount)
  const replacement = (await book.ledger.movements('card', purchaseDay, purchaseDay)).find(
    (entry) => entry.kind === 'purchase' && entry.amount === differentAmount && !entry.voided,
  )
  assert.ok(replacement)
  await expectation(book, replacement.id, { rateBps: 0 })
  assert.match((await book.ledger.statementUndo(source.id)).blocked.join(' '), /cashback expectation/i)
  await assertUnchangedOnReject(book, undo, /dependent entry|cashback expectation/i)
  await expectation(book, replacement.id)
  await undo()
  assert.equal(await book.balance('card'), -originalAmount)
  await book.restorable()
})

for (const kind of ['cashback', 'refund'] as const) {
  test(`Undo still blocks a linked ${kind} after clearing a cashback expectation`, async () => {
    const book = await cardBook()
    const { source, entry } = await postedPurchase(book, originalAmount)
    await expectation(book, entry.id, { amount: 20_00 })
    await expectation(book, entry.id)
    await book.run({ type: kind, purchase: entry.id, account: 'card', amount: 20_00, day: '2026-11-12' })
    const preview = await book.ledger.statementUndo(source.id)
    assert.match(preview.blocked.join(' '), /refund, cashback or reimbursement/)
    await assertUnchangedOnReject(book, () => session(book, source, { type: 'undo' }), /linked later/)
    await book.restorable()
  })
}
