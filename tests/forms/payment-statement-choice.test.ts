import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { billChoice, printedBillOption } from '../../src/ui/features/entries/commands/entry'
import { BillField } from '../../src/ui/features/entries/fields/fields'
import { entryField } from '../../src/ui/features/entries/field-contract'
import { bill, cardBook, pay, spend } from '../support/book'

const choice = (selected: string) => {
  const data = new FormData()
  data.set(entryField.statement, selected)
  return { data, drawn: new Map([[entryField.statement, 1]]) }
}

test('a before-close choice on the wrong date is rejected rather than discarded', async () => {
  const book = await cardBook()
  await book.run(spend(100_00))
  await book.run(bill(100_00))
  const recorded = await book.bill()
  assert.throws(() => billChoice(choice(printedBillOption(recorded.id)), 'card', '2026-12-11', [recorded]), /closing bill/i)
})

test('a closing bill arriving after the form was read does not change the intent on write', async () => {
  const book = await cardBook()
  const day = '2026-12-10'
  await book.run(spend(100_00))
  const payment = pay(50_13, day, { id: 'stale-payment', ...billChoice(choice(''), 'card', day, []) })
  await book.run(bill(100_00))
  const revision = await book.adapter.revision()
  await assert.rejects(book.run(payment), /closing bill.*changed/i)
  assert.equal(await book.adapter.revision(), revision)
  assert.equal(await book.balance('card'), -100_00)
  assert.equal((await book.bill()).paid, 0)
  assert.equal(await book.ledger.entry('stale-payment'), undefined)
})

test('the form offers only closed bills and keeps an invalid earlier choice visible until replaced', async () => {
  const book = await cardBook()
  await book.run(spend(100_00))
  await book.run(bill(100_00))
  const recorded = await book.bill()
  const view = (day: string, selected = '') =>
    renderToStaticMarkup(createElement(BillField, {
      card: 'card', day, statements: [recorded], selected, onPick: () => undefined,
    }))
  assert.doesNotMatch(view('2026-12-09'), /value="bill"|Already in the bill/)
  assert.match(view(recorded.close), /Already in the bill that closed that day/)
  assert.match(view('2026-12-11'), /value="bill"/)
  assert.doesNotMatch(view('2026-12-11'), /Already in the bill/)
  assert.match(view('2026-12-11', printedBillOption(recorded.id)), /Previous choice no longer applies/)
  assert.throws(() => billChoice(choice(''), 'card', recorded.close, [recorded]), /A bill closed/)
  assert.throws(() => billChoice(choice('bill'), 'card', '2026-12-09', [recorded]), /not available/)
})

test('both sides of a confirmed close allocate exact paise and survive journal replay', async () => {
  const book = await cardBook()
  await book.run(spend(100_00, { day: '2026-11-01' }))
  await book.run(bill(100_00, {
    id: 'prior', name: 'November', start: '2026-10-11', close: '2026-11-10', due: '2026-11-28',
  }))
  await book.run(spend(100_00))
  await book.run(bill(200_00))
  const bills = [await book.bill('prior'), await book.bill()]
  const day = bills[1].close
  const before = pay(50_13, day, {
    id: 'before', ...billChoice(choice(printedBillOption('bill')), 'card', day, bills),
  })
  await book.run(before)
  assert.equal((await book.bill('prior')).paid, 50_13)
  assert.equal((await book.bill()).paid, 0)
  const after = pay(19_07, day, { id: 'after', ...billChoice(choice('bill'), 'card', day, bills) })
  await book.run(after)
  const revision = await book.adapter.revision()
  await book.run(after)
  assert.equal(await book.adapter.revision(), revision)
  assert.equal((await book.bill()).paid, 19_07)
  assert.equal((await book.bill()).total, 200_00)
  assert.equal(await book.balance('card'), -130_80)
  await book.restorable()
})

test('a withdrawn or moved closing bill rejects an earlier explicit timing choice without posting', async () => {
  const book = await cardBook()
  await book.run(spend(100_00))
  await book.run(bill(100_00))
  const closed = await book.bill()
  const before = pay(50_13, closed.close, {
    id: 'before', ...billChoice(choice(printedBillOption(closed.id)), 'card', closed.close, [closed]),
  })
  await book.run(bill(100_00, { close: '2026-12-09' }))
  await assert.rejects(book.run(before), /closing bill.*changed/)
  assert.equal(await book.ledger.entry('before'), undefined)
  assert.equal(await book.balance('card'), -100_00)
})
