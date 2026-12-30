import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Reconciliation } from '../src/domain/model'
import { Book } from './support/book'

const olderDay = '2026-12-08'
const laterDay = '2026-12-09'
const latestDay = '2026-12-10'
const initialBalance = 1_000_00
const newBalance = 1_012_37

const balanceCheck = (type: 'reconcile' | 'adjustment' | 'valuation', day: string, target = newBalance) =>
  type === 'reconcile'
    ? { type, day, account: 'checked', reported: target }
    : { type, day, account: 'checked', amount: target, absolute: true }

async function checkedBook(kind: 'bank' | 'investment') {
  const book = new Book()
  await book.account('checked', kind, initialBalance)
  await book.account('other', 'bank')
  return book
}

for (const type of ['reconcile', 'adjustment', 'valuation'] as const) {
  for (const returnDay of [laterDay, latestDay]) {
    test(`${type}: zero net later movement cannot authorize an older absolute balance (${returnDay})`, async () => {
      const book = await checkedBook(type === 'valuation' ? 'investment' : 'bank')
      await book.run({ type: 'transfer', day: laterDay, from: 'checked', to: 'other', amount: 200_00 })
      await book.run({ type: 'transfer', day: returnDay, from: 'other', to: 'checked', amount: 200_00 })
      const revision = await book.adapter.revision()
      const month = await book.month()
      if (returnDay === laterDay) assert.equal(month.accounts.checked[laterDay], 0)
      assert.equal(await book.balance('checked'), initialBalance)

      const rejectedId = 'too-early'
      await assert.rejects(
        book.run({ ...balanceCheck(type, olderDay), id: rejectedId }),
        /at or after the account.s latest movement/,
      )
      assert.equal(await book.adapter.revision(), revision)
      assert.equal(await book.ledger.entry(rejectedId), undefined)
      assert.equal(await book.ledger.document(rejectedId), undefined)
      assert.equal(await book.ledger.recorded(rejectedId), undefined)
      assert.deepEqual(await book.month(), month)

      // Other accounts can move later, and the checked account can be reconciled on its own last movement date.
      await book.run({ type: 'income', day: '2026-12-11', account: 'other', amount: 4_11 })
      const acceptedId = await book.run(balanceCheck(type, returnDay))
      assert.equal(await book.balance('checked'), newBalance)
      const check = await book.ledger.document<Reconciliation>(acceptedId)
      assert.equal(check?.day, returnDay)
      assert.equal(check?.before, initialBalance)
      assert.equal(check?.change, 12_37)
      assert.equal(check?.reported, newBalance)
      await book.restorable()
    })
  }
}

test('a zero-difference check cannot establish an older checkpoint across a month boundary', async () => {
  const book = await checkedBook('bank')
  await book.run({ type: 'transfer', day: laterDay, from: 'checked', to: 'other', amount: 200_00 })
  await book.run({ type: 'transfer', day: latestDay, from: 'other', to: 'checked', amount: 200_00 })
  const revision = await book.adapter.revision()
  await assert.rejects(
    book.run({ ...balanceCheck('reconcile', '2026-11-30', initialBalance), id: 'old-zero-check' }),
    /latest movement/,
  )
  assert.equal(await book.adapter.revision(), revision)
  assert.equal(await book.ledger.document('old-zero-check'), undefined)
  const current = await book.run(balanceCheck('reconcile', latestDay, initialBalance))
  assert.equal((await book.ledger.document<Reconciliation>(current))?.change, 0)
  assert.equal(await book.ledger.entry(current), undefined)
  await book.restorable()
})

test('a relative adjustment or valuation can still be recorded before later movements', async () => {
  for (const type of ['adjustment', 'valuation'] as const) {
    const book = await checkedBook(type === 'valuation' ? 'investment' : 'bank')
    await book.run({ type: 'transfer', day: laterDay, from: 'checked', to: 'other', amount: 200_00 })
    const id = await book.run({ type, day: olderDay, account: 'checked', amount: -13_37 })
    assert.equal(await book.balance('checked'), 786_63)
    assert.equal((await book.ledger.entry(id))?.day, olderDay)
    assert.equal(await book.ledger.document(id), undefined)
    await book.restorable()
  }
})

test('later movements staged in the same batch also block an absolute balance and nothing commits', async () => {
  const book = await checkedBook('bank')
  const day = latestDay
  const label = 'Synthetic batch'
  const revision = await book.adapter.revision()
  const id = 'balance-batch'
  await assert.rejects(
    book.run({
      type: 'batch',
      id,
      day,
      label,
      expectedRevision: revision,
      postings: [
        { type: 'transfer', id: id + ':0', day: laterDay, label, from: 'checked', to: 'other', amount: 200_00 },
        { type: 'transfer', id: id + ':1', day, label, from: 'other', to: 'checked', amount: 200_00 },
        { ...balanceCheck('adjustment', olderDay), id: id + ':2', label },
      ],
    }),
    /latest movement/,
  )
  assert.equal(await book.adapter.revision(), revision)
  assert.equal(await book.balance('checked'), initialBalance)
  assert.equal(await book.balance('other'), 0)
  assert.equal(await book.ledger.entry(id + ':0'), undefined)
  assert.equal(await book.ledger.document(id + ':2'), undefined)
})
