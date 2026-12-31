import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Reconciliation } from '../../src/domain/core/model'
import { Book } from '../support/book'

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

for (const type of ['reconcile', 'adjustment', 'valuation'] as const) {
  const later = { id: 'later', type: 'transfer', day: latestDay, from: 'other', to: 'checked', amount: 200_00 }
  const early = { ...balanceCheck(type, olderDay), id: 'early' }
  const kind = type === 'valuation' ? 'investment' : 'bank'
  for (const [how, cancel] of [
    ['deleted', { type: 'delete', day: '2026-12-12' }],
    ['taken back on its own date', { type: 'reversal', day: latestDay }],
    ['corrected to an earlier date', { type: 'correct', day: '2026-12-12' }],
  ] as const) {
    test(`${type}: a later movement that was ${how} no longer blocks a balance check`, async () => {
      const book = await checkedBook(kind)
      await book.run(later)
      await assert.rejects(book.run(early), /latest movement/)
      const replacement =
        cancel.type === 'correct'
          ? { ...later, id: 'cancel:corrected', day: olderDay, label: 'Right date', amount: 50_00 }
          : undefined
      await book.run({ ...cancel, id: 'cancel', entry: 'later', ...(replacement ? { replacement } : {}) })
      const before = initialBalance + (replacement?.amount ?? 0)
      assert.equal(await book.balance('checked'), before)
      await book.run(early)
      const check = await book.ledger.document<Reconciliation>('early')
      assert.deepEqual([check?.before, check?.change, check?.reported], [before, newBalance - before, newBalance])
      assert.equal(await book.balance('checked'), newBalance)
      await book.restorable()
      if (cancel.type !== 'delete') return
      // Bringing the movement back adds it after the check, on its own date.
      await book.run({ type: 'restore', day: '2026-12-12', entry: 'later' })
      assert.equal(await book.balance('checked'), newBalance + 200_00)
      await assert.rejects(book.run({ ...early, id: 'again' }), /latest movement/)
      await book.restorable()
    })
  }

  test(`${type}: a later movement still blocks when another was deleted, or when its money came back on another day`, async () => {
    const mixed = await checkedBook(kind)
    await mixed.run(later)
    await mixed.run({ ...later, id: 'kept', day: laterDay, amount: 1 })
    await mixed.run({ type: 'delete', day: '2026-12-12', entry: 'later' })
    await assert.rejects(mixed.run(early), /latest movement/)

    const returned = await checkedBook(kind)
    await returned.run({ ...later, day: laterDay })
    await returned.run({ type: 'reversal', day: latestDay, entry: 'later' })
    assert.equal(await returned.balance('checked'), initialBalance)
    await assert.rejects(returned.run(early), /latest movement/)
    // On the day the money came back, nothing is later any more.
    await returned.run({ ...early, day: latestDay })
    assert.equal(await returned.balance('checked'), newBalance)
    await returned.restorable()
  })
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
