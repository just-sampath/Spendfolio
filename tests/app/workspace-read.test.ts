import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Document } from '../../src/domain/core/model'
import { Ledger } from '../../src/data/core/repository'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { Book } from '../support/book'

class TrackedLedger extends Ledger {
  readonly reads: string[] = []

  override list<T extends Document>(type: T['type']) {
    this.reads.push(type)
    return super.list<T>(type)
  }
}

test('workspace reuses document reads across months but never carries them across a write', async () => {
  const book = new Book()
  await book.account('cash', 'cash', 2_500_00)
  const ledger = new TrackedLedger(book.adapter)
  const december = await loadWorkspace(ledger, '2026-12')
  const november = await loadWorkspace(ledger, '2026-11')
  assert.equal(ledger.reads.filter((type) => type === 'account').length, 1)
  assert.equal(ledger.reads.filter((type) => type === 'statement').length, 1)
  assert.equal(november.accounts[0].balance, december.accounts[0].balance)
  await book.run({
    type: 'purchase', id: 'lunch', day: '2026-11-30', time: '12:00',
    funding: [{ account: 'cash', amount: 95_07 }], category: 'food', shares: [],
  })
  const refreshed = await loadWorkspace(ledger, '2026-11')
  assert.equal(ledger.reads.filter((type) => type === 'account').length, 2)
  assert.equal(refreshed.accounts[0].balance, 2_404_93)
  assert.equal(refreshed.months.at(-1)?.spend, 95_07)
  assert.equal(refreshed.recent[0].id, 'lunch')
})

test('the ten most recent entries are exact even when time order crosses storage pages', async () => {
  const book = new Book()
  await book.account('cash', 'cash', 1000_00)
  for (let hour = 0; hour < 24; hour++)
    await book.run({
      type: 'purchase', day: '2026-12-10', time: String(hour).padStart(2, '0') + ':00',
      id: 'purchase-' + String(23 - hour).padStart(2, '0'),
      category: 'food', funding: [{ account: 'cash', amount: 10_00 }], shares: [],
    })
  const view = await loadWorkspace(book.ledger, '2026-12')
  assert.deepEqual(view.recent.map((entry) => entry.time), [
    '23:00','22:00','21:00','20:00','19:00','18:00','17:00','16:00','15:00','14:00',
  ])
  assert.equal(view.months.at(-1)?.spend, 240_00)
})
