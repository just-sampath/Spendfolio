import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Ledger } from '../../src/data/core/repository'
import type { Document, Entry, Statement } from '../../src/domain/core/model'
import type { StatementImport } from '../../src/domain/statements/statement-import'
import type { ReviewPosting } from '../../src/domain/statements/statement-reconciliation'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { BillBox } from '../../src/ui/features/statements/review/bill-box'
import { BulkMissing } from '../../src/ui/features/statements/validate/bulk-missing'
import { CycleForm } from '../../src/ui/features/statements/review/cycle-form'
import { OpeningBox } from '../../src/ui/features/statements/review/opening-box'
import { PostForm } from '../../src/ui/features/statements/posting/post-form'
import { StatementValidate } from '../../src/ui/features/statements/validate/statement-validate'
import { StatementImportPreferences } from '../../src/ui/features/statements/import/statement-settings'
import { UndoImport } from '../../src/ui/features/statements/import/undo-import'
import { Book, emi, spend } from '../support/book'
import { atClock } from '../support/clock'
import { find, settled, submitForm } from '../support/open-form'
import type { Step } from '../support/open-form'
import { renderedForm } from '../support/rendered-form'
import type { FilledFields } from '../support/rendered-form'
import * as ui from '../support/statement-forms'
import { added, entries, line, november, onceRead, statement, unnamed } from '../support/statement-forms'
import type { Review } from '../support/statement-forms'

const shop = line('2026-11-05', 'FICTIONAL SHOP', 1234_56)
const rows = [{ row: 'row:1' }]
/** A stored entry with every total at zero except the ones named. */
const entry = (fields: Partial<Entry>) => ({
  ...{ tags: [], income: 0, spend: 0, cashback: 0, refund: 0, cashIn: 0, cashOut: 0 },
  ...fields,
})
const leg = (account: string, delta: number) => ({ account, delta })
const friend = (book: Book) => book.account('ann', 'person')

/** Opens "Record new" on a row and draws the posting form with what its editor passes to it. */
async function postForm(review: Review, kind: ReviewPosting['kind'], steps: Step[] = [], editor: Step[] = []) {
  const { tree } = await ui.rowEditor(review, 'row:1', [ui.click('Record new'), ...editor])
  const props = ui.childProps(tree, PostForm)
  const choose = ui.set('Posting type', kind)
  return settled(() => PostForm(props), [choose, ...steps, ui.tick('Post and link this movement.')])
}
type Form = Awaited<ReturnType<typeof postForm>>
/** Sends the drawn controls with their own defaults, except for what is typed. */
async function post(review: Review, form: Form, amount: string, fill: FilledFields = {}) {
  const fields = renderedForm(renderToStaticMarkup(form.tree as ReactElement), fill)
  await ui.press(review, form.tree, 'Post ' + amount, fields)
}
/** The review holds one posted decision for these rows and this entry. */
async function assertPosted(review: Review, stored: Entry, as: string, delta: number, refs: object[] = rows) {
  const [decision, ...others] = (await review.stored()).decisions
  assert.equal(others.length, 0)
  assert.ok(decision.mode === 'post')
  assert.deepEqual(decision.rows, refs)
  assert.equal(decision.as, as)
  assert.deepEqual(
    [decision.movement.entry, decision.movement.day, decision.movement.delta],
    [stored.id, stored.day, delta],
  )
}
const common = ['Posting type', 'Description', 'Effective date', 'Local transaction time']
const confirmation = 'I checked the type, date, time and amount. This is not already in the ledger. Post and link this movement.'

test('a purchase keeps its printed date and time, category, trip and exact paise', async () => {
  const { book, review } = await ui.stagedBook(statement([shop]), (book) =>
    book.run({
      type: 'save',
      record: {
        ...{ type: 'project', id: 'trip', name: 'Goa', kind: 'trip', status: 'open' },
        ...{ start: '2026-11-01', color: '#777390', people: [] },
      },
    }),
  )
  await review.saved()
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'purchase')
  assert.deepEqual(ui.captions(form.html), [...common, 'Category', 'Trip or project', confirmation])

  const [stored, ...others] = await added(book, () =>
    post(review, form, '₹1,234.56', { label: 'Dinner in Goa', category: 'travel', project: 'trip' }),
  )
  assert.equal(others.length, 0)
  assert.deepEqual(
    unnamed(stored),
    entry({
      ...{ kind: 'purchase', day: '2026-11-05', time: '10:52', label: 'Dinner in Goa' },
      ...{ amount: 1234_56, own: 1234_56, spend: 1234_56, category: 'travel', project: 'trip', shares: [] },
      split: [{ account: 'card', amount: 1234_56 }],
      legs: [leg('card', -1234_56), leg('@spend', 1234_56)],
    }),
  )
  await assertPosted(review, stored, 'purchase', -1234_56)
  assert.equal(await book.balance('card'), -1234_56)
  await book.restorable()
})

test('choosing the blank effective date keeps the printed date, time and confirmation', async () => {
  const { book, review } = await ui.stagedBook(statement([shop]))
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  // The form clears the confirmation on any change that reaches it.
  let stopped = 0
  const form = await postForm(review, 'purchase', [
    (tree) =>
      (ui.control(tree, 'Effective date').onChange as (event: unknown) => void)({
        target: { value: '' },
        stopPropagation: () => stopped++,
      }),
  ])
  const [stored] = await added(book, () => post(review, form, '₹1,234.56', { category: 'food' }))
  assert.deepEqual([stored.day, stored.time, stored.timeFilled], ['2026-11-05', '10:52', undefined])
  assert.match(form.html, /Read from the source\. Verify before saving\./)
  assert.equal(stopped, 1)
  await book.restorable()
})

test('a fee without a printed time is saved with the time that is marked as filled in', async () => {
  const fee = line('2026-11-07', 'LATE PAYMENT FEE', 590_01, { kind: 'fees', time: undefined })
  const { book, review } = await ui.stagedBook(statement([fee]))
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'fees')
  assert.deepEqual(ui.captions(form.html), [...common, confirmation])

  const [stored] = await added(book, () => post(review, form, '₹590.01'))
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.timeFilled, stored.label, stored.category],
    ['purchase', '2026-11-07', '00:30', true, 'LATE PAYMENT FEE', 'fees'],
  )
  assert.deepEqual(stored.legs, [leg('card', -590_01), leg('@spend', 590_01)])
  await assertPosted(review, stored, 'fees', -590_01)
  await book.restorable()
})

const payment = (amount: number) => line('2026-11-18', 'PAYMENT RECEIVED', amount, { kind: 'payment', time: '18:20' })
const sourceCaptions = (count: number) =>
  Array.from({ length: count }, (_, index) => ['Paid from ' + (index + 1), 'Source amount ' + (index + 1) + ' (₹)']).flat()
const paymentCaptions = (count: number) => [
  ...common,
  ...sourceCaptions(count),
  'Link original purchase (optional)',
  confirmation,
]

test('a payment from one account takes the typed time and moves only that account', async () => {
  const { book, review } = await ui.stagedBook(statement([payment(500_05)]))
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'payment', [ui.set('Local transaction time', '19:05')])
  assert.deepEqual(ui.captions(form.html), paymentCaptions(1))

  const [stored] = await added(book, () => post(review, form, '₹500.05', { 'fund-account-0': 'bank' }))
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.timeFilled, stored.label, stored.amount, stored.linked],
    ['card-payment', '2026-11-18', '19:05', undefined, 'PAYMENT RECEIVED', 500_05, undefined],
  )
  assert.deepEqual(stored.legs, [leg('card', 500_05), leg('bank', -500_05)])
  await assertPosted(review, stored, 'payment', 500_05)
  assert.equal(await book.balance('bank'), 100_000_00 - 500_05)
  await book.restorable()
})

test('the note about a source added later does not depend on the device clock', async () => {
  const { review } = await ui.stagedBook(statement([payment(500_05)]), async (book) => {
    await book.run({
      ...{ type: 'account', day: '2026-12-10', opening: 100_00 },
      account: { type: 'account', id: 'later', name: 'Later bank', kind: 'bank', balance: 0 },
    })
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await atClock('2026-12-01T10:00:00', () => postForm(review, 'payment'))
  assert.match(form.html.replaceAll('<!-- -->', ''), /Added after this payment: Later bank \(/)
})

test('a payment from two sources keeps both amounts and the linked purchase', async () => {
  let purchase = ''
  const { book, review } = await ui.stagedBook(statement([payment(800_50)]), async (book) => {
    await friend(book)
    purchase = await book.run(spend(900_00, { day: '2026-11-03', shares: [{ person: 'ann', amount: 300_25 }] }))
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'payment', [
    ui.click('Add another source'),
    (tree) => ui.change(ui.control(tree, 'Link original purchase (optional)'), purchase),
  ])
  assert.deepEqual(ui.captions(form.html), paymentCaptions(2))

  const [stored] = await added(book, () =>
    post(review, form, '₹800.50', {
      ...{ 'fund-account-0': 'bank', 'fund-amount-0': '500.25' },
      ...{ 'fund-account-1': 'ann', 'fund-amount-1': '300.25' },
    }),
  )
  assert.deepEqual(
    [stored.kind, stored.time, stored.amount, stored.linked],
    ['card-payment', '18:20', 800_50, purchase],
  )
  assert.deepEqual(stored.legs, [leg('card', 800_50), leg('bank', -500_25), leg('ann', -300_25)])
  await assertPosted(review, stored, 'payment', 800_50)
  assert.equal(await book.balance('ann'), 0)
  assert.equal(await book.balance('card'), -99_50)
  await book.restorable()
})

const refundRow = (amount: number) => line('2026-11-20', 'FICTIONAL SHOP REFUND', amount, { kind: 'refund' })

test('a refund goes back to the card under the original purchase', async () => {
  let purchase = ''
  const { book, review } = await ui.stagedBook(statement([refundRow(250_75)]), async (book) => {
    purchase = await book.run(spend(900_00, { day: '2026-11-03', category: 'shopping' }))
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'refund', [
    (tree) => ui.change(ui.control(tree, 'Original purchase'), purchase),
  ])
  assert.deepEqual(ui.captions(form.html), [...common, 'Original purchase', confirmation])

  const [stored] = await added(book, () => post(review, form, '₹250.75'))
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.amount, stored.own, stored.linked, stored.category],
    ['refund', '2026-11-20', '10:52', 250_75, 250_75, purchase, 'shopping'],
  )
  assert.deepEqual(stored.legs, [leg('card', 250_75), leg('@spend', -250_75)])
  await assertPosted(review, stored, 'refund', 250_75)
  await book.restorable()
})

test('a shared refund keeps each person’s typed part', async () => {
  let purchase = ''
  const { book, review } = await ui.stagedBook(statement([refundRow(300_30)]), async (book) => {
    await friend(book)
    purchase = await book.run(spend(900_00, { day: '2026-11-03', shares: [{ person: 'ann', amount: 400_00 }] }))
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'refund', [
    (tree) => ui.change(ui.control(tree, 'Original purchase'), purchase),
  ])
  assert.deepEqual(ui.captions(form.html), [
    ...common,
    'Original purchase',
    'Your refund share (₹)',
    'Refund for ann (₹)',
    confirmation,
  ])

  const [stored] = await added(book, () =>
    post(review, form, '₹300.30', { own: '180.10', 'refund-share:ann': '120.20' }),
  )
  assert.deepEqual([stored.amount, stored.own, stored.linked], [300_30, 180_10, purchase])
  assert.deepEqual(stored.legs, [leg('card', 300_30), leg('@spend', -180_10), leg('ann', -120_20)])
  await assertPosted(review, stored, 'refund', 300_30)
  assert.equal(await book.balance('ann'), 400_00 - 120_20)
  await book.restorable()
})

test('cashback keeps the purchase that it is linked to', async () => {
  let purchase = ''
  const cashback = line('2026-11-22', 'CASHBACK CREDIT', 45_05, { kind: 'cashback' })
  const { book, review } = await ui.stagedBook(statement([cashback]), async (book) => {
    purchase = await book.run(spend(900_00, { day: '2026-11-03' }))
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'cashback', [
    (tree) => ui.change(ui.control(tree, 'Link original purchase (optional)'), purchase),
  ])
  assert.deepEqual(ui.captions(form.html), [...common, 'Link original purchase (optional)', confirmation])

  const [stored] = await added(book, () => post(review, form, '₹45.05'))
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.amount, stored.cashback, stored.linked],
    ['cashback', '2026-11-22', '10:52', 45_05, 45_05, purchase],
  )
  assert.deepEqual(stored.legs, [leg('card', 45_05), leg('@cashback', -45_05)])
  await assertPosted(review, stored, 'cashback', 45_05)
  await book.restorable()
})

test('a reward credit redeems the typed points for the printed amount', async () => {
  const credit = line('2026-11-15', 'REWARD POINTS REDEEMED', 10_00, { kind: 'other-credit' })
  const { book, review } = await ui.stagedBook(statement([credit]), async (book) => {
    await book.run({
      type: 'reward-program',
      day: '2026-11-01',
      program: {
        ...{ type: 'reward-program', id: 'reward-program:card', card: 'card', name: 'Made-up rewards' },
        statement: { points: 100, value: 10_00, minimumPoints: 100 },
      },
    })
    await book.run({ type: 'reward', card: 'card', day: '2026-11-02', points: 200, kind: 'earn' })
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await postForm(review, 'reward-credit')
  assert.deepEqual(ui.captions(form.html), [...common, 'Actual points redeemed', confirmation])

  const [stored] = await added(book, () => post(review, form, '₹10.00', { points: '100' }))
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.amount, stored.rewardUse?.points],
    ['reward-credit', '2026-11-15', '10:52', 10_00, 100],
  )
  assert.equal(stored.legs.find(({ account }) => account === 'card')?.delta, 10_00)
  await assertPosted(review, stored, 'reward-credit', 10_00)
  await book.restorable()
})

/** A purchase on the card that is already a three-month EMI. */
async function convertedPlan(book: Book) {
  const purchase = await book.run(spend(12000_00, { day: '2026-10-05' }))
  await book.run(emi('phone', purchase, 12000_00, 3, '2026-10-05'))
  await book.run({ type: 'emi-convert', plan: 'phone', day: '2026-10-05' })
}
/** The row editor sends a line with issuer proof to the issuer's own form, and the ledger refuses
 * an EMI without that proof, so the posting form is drawn here with the props the editor passes. */
async function emiForm(review: Review, refs: Parameters<typeof PostForm>[0]['refs'], steps: Step[] = []) {
  const p = await ui.screenOf(review.book)
  const props: Parameters<typeof PostForm>[0] = {
    ...{ accounts: p.data.accounts, plans: p.data.plans, catalog: p.data.catalog, projects: p.data.projects },
    ...{ ledger: p.ledger, rev: p.rev, view: review.view, row: review.view.source.data.rows[0], refs },
    ...{ types: ['emi'], grouped: refs.length > 1, disabled: false, save: review.confirm, distinct: false },
    manual: () => assert.fail('No manual entry is opened.'),
  }
  const start = [ui.set('Posting type', 'emi'), ui.set('Converted card EMI', 'phone')]
  return settled(() => PostForm(props), [...start, ...steps, ui.tick('Post and link this movement.')])
}
const emiCaptions = [...common, 'Converted card EMI', 'Instalment to post']
const remaining = "Issuer's remaining principal (₹), if known"

test('a billed EMI keeps each typed component and the issuer’s remaining principal', async () => {
  const total = line('2026-11-12', 'PHONE STORE 1/3', 4235_99, { kind: 'emi', bucket: 'emi' })
  const { book, review } = await ui.stagedBook(statement([total], { issuer: 'scapia' }), convertedPlan)
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await emiForm(review, rows)
  const parts = ['Principal', 'Interest', 'GST on interest', 'Fees', 'GST on fees', 'Issuer rounding']
  assert.deepEqual(ui.captions(form.html), [
    ...emiCaptions,
    ...parts.map((part) => part + ' (₹)'),
    remaining,
    confirmation,
  ])

  // The installment list is read on submit, so its value is typed with the other fields.
  const [stored] = await added(book, () =>
    post(review, form, '₹4,235.99', {
      ...{ principal: '4000', interest: '200', interestGst: '36', adjustment: '-0.01' },
      ...{ installment: 'phone:0', remaining: '8000' },
    }),
  )
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.linked, stored.installment, stored.spend],
    ['emi-bill', '2026-11-12', '10:52', 'phone', 'phone:0', 235_99],
  )
  const billed = { principal: 4000_00, interest: 200_00, interestGst: 36_00, fee: 0, feeGst: 0, adjustment: -1 }
  const actual = (await book.plan('phone')).installments[0].actual!
  assert.deepEqual(
    [actual.day, actual.remaining, ...Object.keys(billed).map((part) => actual[part as keyof typeof billed])],
    ['2026-11-12', 8000_00, ...Object.values(billed)],
  )
  assert.equal(await book.balance('card'), -4235_99)
  await assertPosted(review, stored, 'emi', -4235_99)
  await book.restorable()
})

const principalRow = line('2026-11-12', 'EMI PRIN NBR 10001 1/3', 4000_00, { kind: 'emi', time: '00:00' })
const interestRow = line('2026-11-12', 'EMI INT NBR 10001 1/3', 202_47, { kind: 'fees', time: '00:00' })
const grouped = [
  { row: 'row:1', component: 'principal' },
  { row: 'row:2', component: 'interest' },
] as const
const billed = { principal: 4000_00, interest: 202_47, interestGst: 0, fee: 0, feeGst: 0, adjustment: 0 }

test('two lines of one EMI are posted once with each line as its component', async () => {
  const { book, review } = await ui.stagedBook(statement([principalRow, interestRow]), convertedPlan)
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const form = await emiForm(review, [...grouped])
  assert.deepEqual(ui.captions(form.html), [...emiCaptions, remaining, confirmation])

  const [stored, ...others] = await added(book, () =>
    post(review, form, '₹4,202.47', { installment: 'phone:0' }),
  )
  assert.equal(others.length, 0)
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.linked, stored.installment, stored.spend],
    ['emi-bill', '2026-11-12', '00:00', 'phone', 'phone:0', 202_47],
  )
  const actual = (await book.plan('phone')).installments[0].actual!
  assert.deepEqual(
    Object.keys(billed).map((part) => actual[part as keyof typeof billed]),
    Object.values(billed),
  )
  assert.equal(await book.balance('card'), -4202_47)
  await assertPosted(review, stored, 'emi', -4202_47, [...grouped])
  await book.restorable()
})

const pickCandidate = (label: string): Step[] => [
  onceRead((tree) => (ui.box(tree, label).onChange as () => void)()),
  onceRead(ui.tick('I checked that this ledger movement')),
]
const linkConfirmation = 'I checked that this ledger movement is the one printed on the statement.'

test('a row links an existing entry without posting, and clearing the link keeps the entry', async () => {
  let purchase = ''
  const { book, review } = await ui.stagedBook(statement([shop]), async (book) => {
    purchase = await book.run(spend(1234_56, { day: '2026-11-05', time: '10:50', label: 'Typed by hand' }))
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const before = entries(book)
  const linking = await ui.rowEditor(review, 'row:1', pickCandidate('Typed by hand'))
  assert.equal(ui.captions(linking.html).at(-1), linkConfirmation)
  await ui.press(review, linking.tree, 'Link selected movement')
  assert.deepEqual(entries(book), before)
  const [decision] = (await review.stored()).decisions
  assert.ok(decision.mode === 'link')
  assert.deepEqual([decision.rows, decision.as, decision.movement.entry], [rows, 'purchase', purchase])

  const clearing = await ui.rowEditor(review, 'row:1', [ui.tick('Remove only this review decision.')])
  assert.deepEqual(ui.captions(clearing.html), [
    'Remove only this review decision. Do not take back or change the entry.',
  ])
  await ui.press(review, clearing.tree, 'Clear decision')
  assert.deepEqual((await review.stored()).decisions, [])
  assert.deepEqual(entries(book), before)
  await book.restorable()
})

test('the editor of one EMI line links both lines to the installment that is already billed', async () => {
  let installment = ''
  const { book, review } = await ui.stagedBook(statement([principalRow, interestRow]), async (book) => {
    await convertedPlan(book)
    installment = await book.run({
      ...{ type: 'emi-bill', day: '2026-11-12', label: 'November installment', plan: 'phone', installment: 'phone:0' },
      actual: { day: '2026-11-12', ...billed },
    })
  })
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const before = entries(book)
  const form = await ui.rowEditor(review, 'row:1', pickCandidate('November installment'))
  assert.equal(ui.captions(form.html).at(-1), linkConfirmation)
  await ui.press(review, form.tree, 'Link selected movement')
  assert.deepEqual(entries(book), before)
  const [decision] = (await review.stored()).decisions
  assert.ok(decision.mode === 'link')
  assert.deepEqual([decision.rows, decision.as, decision.movement.entry], [grouped, 'emi', installment])
  await book.restorable()
})

for (const [mode, buttonText] of [
  ['defer', 'Defer row'],
  ['skip', 'Skip row'],
] as const)
  test('a row set aside to ' + mode + ' keeps its reason, moves no money and can be reopened', async () => {
    const { book, review } = await ui.stagedBook(statement([shop]))
    await review.confirm({ type: 'cycle', cycle: november })
    await review.saved()
    const before = entries(book)
    const form = await ui.rowEditor(review, 'row:1', [
      ui.click('Set aside'),
      ui.set('Review decision', mode),
      ui.set('Reason', 'Await the bank'),
    ])
    assert.deepEqual(ui.captions(form.html), ['Review decision', 'Reason'])
    await ui.press(review, form.tree, buttonText)
    const [decision] = (await review.stored()).decisions
    assert.ok(decision.mode === mode)
    assert.deepEqual([decision.rows, decision.reason], [rows, 'Await the bank'])
    assert.deepEqual(entries(book), before)

    const reopening = await ui.rowEditor(review, 'row:1')
    await ui.press(review, reopening.tree, 'Clear decision')
    assert.deepEqual((await review.stored()).decisions, [])
    assert.deepEqual(entries(book), before)
    await book.restorable()
  })

const days = (index: number) => '2026-11-' + String(index + 1).padStart(2, '0')
/** Fourteen rows that the book does not have, and one that it does. */
const missing = Array.from({ length: 14 }, (_, at) =>
  line(days(at + 1), 'SHOP ' + String(at + 1).padStart(2, '0'), 100_01 + at * 111_11, {
    ...(at === 2 ? { time: undefined } : {}),
  }),
)
const known = line('2026-11-25', 'KNOWN SHOP', 4321_09)

for (const verify of [true, false])
  test('missing rows are added across both pages, ' + (verify ? 'with' : 'without') + ' verifying matches', async () => {
    let existing = ''
    const { book, review } = await ui.stagedBook(statement([...missing, known]), async (book) => {
      existing = await book.run(spend(4321_09, { day: '2026-11-25', time: '10:52', label: 'KNOWN SHOP' }))
    })
    await review.confirm({ type: 'cycle', cycle: november })
    await review.saved()
    const { view } = review
    const p = await ui.screenOf(book)
    const board = await settled(
      () =>
        StatementValidate({
          ...{ statement: view.source, validation: view.validation!, projections: view.report.rows },
          ...{ catalog: p.data.catalog, disabled: false, reviewDisabled: false },
          ...{ position: { filter: 'all', page: 0 }, setPosition: () => {}, editor: () => null },
          add: (rows, includeMatches) => review.session({ type: 'add', rows, includeMatches }),
        }),
      [ui.click('Add missing (14)')],
    )
    const props = ui.childProps(board.tree, BulkMissing)
    const box = (what: string, row: number, value: string): Step => {
      const name = what + ' for SHOP ' + String(row).padStart(2, '0') + ' on row ' + row
      return (tree) => ui.change(ui.named(tree, 'aria-label', name), value)
    }
    const form = await settled(
      () => BulkMissing(props),
      [
        box('Name', 2, 'Groceries'),
        box('Time', 2, '07:45'),
        ui.click('Next preview rows'),
        box('Category', 13, 'travel'),
        ui.tick('Add row 14'),
        ...(verify ? [] : [ui.tick('Verify 1 matching entry')]),
      ],
    )
    assert.deepEqual(ui.captions(form.html), [
      ...['Add row 13', 'Time', 'Name', 'Category'],
      ...['Add row 14', 'Time', 'Name', 'Category'],
      'Verify 1 matching entry without changing the ledger',
    ])

    const stored = await added(book, () => ui.press(review, form.tree, 'Add 13 entries'))
    const expected = missing.slice(0, 13).map((row, at) => ({
      ...{ kind: 'purchase', day: row.day, amount: row.amount, spend: row.amount, merchant: row.description },
      time: at === 1 ? '07:45' : at === 2 ? '00:30' : '10:52',
      timeFilled: at === 2 ? true : undefined,
      label: at === 1 ? 'Groceries' : row.description,
      category: at === 12 ? 'travel' : 'other',
      legs: [leg('card', -row.amount), leg('@spend', row.amount)],
    }))
    assert.deepEqual(
      stored
        .sort((a, b) => a.day.localeCompare(b.day))
        .map(({ kind, day, amount, spend, merchant, time, timeFilled, label, category, legs }) => ({
          ...{ kind, day, amount, spend, merchant, time, timeFilled, label, category, legs },
        })),
      expected,
    )
    const decisions = (await review.stored()).decisions
    const decided = (mode: string) => decisions.filter((d) => d.mode === mode)
    assert.deepEqual(
      decided('link').map((d) => [d.rows[0].row, d.mode === 'link' && d.movement.entry]),
      verify ? [['row:15', existing]] : [],
    )
    assert.deepEqual(
      new Set(decided('post').map((d) => d.rows[0].row)),
      new Set(Array.from({ length: 13 }, (_, at) => 'row:' + (at + 1))),
    )
    await book.restorable()
  })

test('billing dates that the source does not print are saved as typed', async () => {
  const { book, review } = await ui.stagedBook(statement([shop], { period: {} }))
  const before = entries(book)
  const form = await settled(
    () => CycleForm({ view: review.view, disabled: false, confirm: review.confirm }),
    [
      ui.set('Cycle starts', '2026-11-02'),
      ui.set('Cycle closes', '2026-11-29'),
      ui.set('Payment due date', '2026-12-18'),
      ui.tick('I checked the card and these billing dates'),
    ],
  )
  assert.deepEqual(ui.captions(form.html), [
    'Cycle starts',
    'Cycle closes',
    'Payment due date',
    'I checked the card and these billing dates against the issuer’s statement.',
  ])
  const fields = renderedForm(renderToStaticMarkup(form.tree as ReactElement))
  await ui.press(review, form.tree, 'Confirm cycle', fields)
  assert.deepEqual((await review.stored()).cycle, { start: '2026-11-02', close: '2026-11-29', due: '2026-12-18' })
  assert.deepEqual(entries(book), before)
  await book.restorable()
})

const addShop = { row: 'row:1', name: 'Fictional shop', time: '10:52', category: 'food' }
/** A review whose only row is in the book, ready for its bill. */
async function addedReview(source: StatementImport, add = [addShop], setup?: (book: Book) => Promise<unknown>) {
  const staged = await ui.stagedBook(source, setup)
  await staged.review.session({ type: 'add', includeMatches: true, rows: add })
  await staged.review.saved()
  return staged
}
const billBox = (review: Review, steps: Step[]) =>
  settled(() => BillBox({ view: review.view, disabled: false, save: review.confirm }), steps)

test('recording a bill saves the printed figures and the rows that belong to it', async () => {
  const { book, review } = await addedReview(statement([shop], { printed: { minimumDue: 200_02 } }))
  const form = await billBox(review, [ui.tick('I checked the original figures')])
  assert.deepEqual(ui.captions(form.html), ['I checked the original figures and want to record this bill.'])
  await ui.press(review, form.tree, 'Record statement bill')

  const { id, mode } = (await review.stored()).bill!
  assert.equal(mode, 'record')
  const bill = await book.bill(id)
  assert.deepEqual(
    [bill.card, bill.start, bill.close, bill.due, bill.total, bill.minimum, bill.rounding, bill.paid],
    ['card', november.start, november.close, november.due, 1234_56, 200_02, false, 0],
  )
  const proof = await statementBillProof(book.ledger, bill)
  assert.deepEqual(
    proof.rows.map((row) => row.entry),
    entries(book)
      .filter(({ kind }) => kind !== 'opening')
      .map(({ id }) => id),
  )
  assert.equal(proof.closing, -1234_56)
  await book.restorable()
})

test('attaching and detaching an existing bill never changes it', async () => {
  const { book, review } = await addedReview(statement([shop]), [], async (book) => {
    await book.run(spend(1234_56, { day: '2026-11-05', time: '10:52', label: 'FICTIONAL SHOP' }))
    await book.run({
      type: 'statement',
      day: '2026-12-01',
      statement: { id: 'manual', name: 'November', card: 'card', total: 1234_56, minimum: 0, rounding: false, ...november },
    })
  })
  const bill = await book.bill('manual')
  const before = entries(book)
  const attaching = await billBox(review, [ui.tick('Attach this existing bill')])
  assert.deepEqual(ui.captions(attaching.html), ['Attach this existing bill without changing its amounts or payments.'])
  await ui.press(review, attaching.tree, 'Attach existing bill')
  const attached = (await review.stored()).bill!
  assert.deepEqual([attached.id, attached.mode, attached.total, attached.minimum], ['manual', 'attach', 1234_56, 0])

  const detaching = await billBox(review, [ui.tick('Remove only the association.')])
  assert.deepEqual(ui.captions(detaching.html), [
    'Remove only the association. Keep the bill, postings and rounding in the ledger.',
  ])
  await ui.press(review, detaching.tree, 'Detach bill')
  assert.equal((await review.stored()).bill, undefined)
  assert.deepEqual(await book.bill('manual'), bill)
  assert.deepEqual(entries(book), before)
  await book.restorable()
})

test('moving the opening balance dates it before the cycle at the printed previous balance', async () => {
  const source = statement([shop], { previousBalance: 200_07 })
  const book = new Book()
  await book.run({
    type: 'account',
    day: '2026-12-21',
    opening: -(200_07 + 1234_56),
    account: { type: 'account', id: 'card', name: 'card', kind: 'card', balance: 0, limit: 500_000_00 },
  })
  await book.run({ type: 'statement-import', staged: source, day: source.stagedOn })
  const review = await ui.openReview(book, source)
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
  const opening = review.view.report.opening!
  const form = await settled(
    () =>
      OpeningBox({
        ...{ opening, disabled: false },
        move: async () => {
          await review.session({ type: 'move-opening' })
        },
      }),
    [ui.tick('I checked the previous balance')],
  )
  assert.deepEqual(ui.captions(form.html), ['I checked the previous balance on the statement.'])

  const stored = await added(book, () => ui.press(review, form.tree, 'Move opening balance'))
  assert.deepEqual(
    stored
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ kind, day, time, timeFilled, legs }) => [kind, day, time, timeFilled, legs[0]]),
    [
      ['adjustment', '2026-10-31', '00:30', true, leg('card', -200_07)],
      ['adjustment', '2026-12-21', '00:30', true, leg('card', 200_07 + 1234_56)],
    ],
  )
  assert.equal(await book.balance('card'), -200_07)
  await book.restorable()
})

test('undoing an import takes back what it posted and leaves what was typed by hand', async () => {
  const typed = line('2026-11-08', 'TYPED SHOP', 77_07)
  let manual = ''
  const { book, review } = await ui.stagedBook(statement([shop, typed]), async (book) => {
    manual = await book.run(spend(77_07, { day: '2026-11-08', time: '10:52', label: 'TYPED SHOP' }))
  })
  await review.session({
    type: 'add',
    includeMatches: true,
    rows: [addShop],
  })
  await review.saved()
  await review.confirm({ type: 'record-bill' })
  await review.saved()
  const bill = (await review.stored()).bill!.id
  const imported = entries(book).find(({ label }) => label === 'Fictional shop')!
  const form = await settled(() =>
    UndoImport({
      ...{ ledger: book.ledger, view: review.view, disabled: false, stale: () => {}, keep: () => {} },
      undo: () => review.session({ type: 'undo' }),
    }),
  )
  assert.match(form.html, /1(<!-- -->)? imported (<!-- -->)?entry will be taken/)
  await ui.press(review, form.tree, 'Undo import')

  assert.equal((await book.ledger.entry(imported.id))?.voided?.how, 'reversed')
  assert.equal((await book.ledger.entry(manual))?.voided, undefined)
  assert.equal(await book.balance('card'), -77_07)
  assert.deepEqual((await review.stored()).decisions, [])
  assert.equal((await review.stored()).bill, undefined)
  assert.ok((await book.ledger.document<Statement>(bill))!.withdrawn)
  await book.restorable()
})

test('a statement default that another tab changed is kept when only the other one is saved here', async () => {
  const book = new Book(),
    defaults = 'statement-preferences',
    id = { type: defaults, id: defaults } as const,
    form = () => StatementImportPreferences({ ledger: book.ledger, rev: 0, saved: () => {} })
  const elsewhere = (missingTime: string, tolerance: number) =>
    book.run({ type: defaults, missingTime, tolerance })
  const timeLabel = 'Time when the issuer prints none'
  const windowLabel = 'Matching window (minutes either side)'
  for (const [step, expected] of [
    [ui.set(timeLabel, '09:15'), { missingTime: '09:15', tolerance: 20 }],
    [ui.set(windowLabel, '0'), { missingTime: '18:45', tolerance: 0 }],
  ] as const) {
    await elsewhere('00:30', 5)
    const { tree } = await settled(form, [step])
    await elsewhere('18:45', 20)
    await submitForm(tree, { data: new FormData(), drawn: new Map() })
    assert.deepEqual(await book.ledger.document(defaults), { ...id, ...expected })
  }

  // Concurrent writes to different fields retry inside Ledger.command and preserve both edits.
  const raceBook = new Book()
  const raceWrite = raceBook.adapter.compareAndWrite.bind(raceBook.adapter)
  let interleaved = false
  raceBook.adapter.compareAndWrite = async (revision, writes) => {
    if (!interleaved) {
      interleaved = true
      raceBook.adapter.compareAndWrite = raceWrite
      await raceBook.run({ type: defaults, tolerance: 22 })
      return false
    }
    return raceWrite(revision, writes)
  }
  await raceBook.run({ type: defaults, missingTime: '11:20' })
  assert.equal(interleaved, true)
  assert.deepEqual(await raceBook.ledger.document(defaults), { ...id, missingTime: '11:20', tolerance: 22 })
  await raceBook.restorable()

  // A time that was typed and put back is no edit, also after the form has read what another tab saved.
  await elsewhere('00:30', 5)
  let refresh = (_: number) => {}
  const ledger = new Ledger(book.adapter)
  const read = ledger.document.bind(ledger)
  let reads = 0
  ledger.document = async <T extends Document>(id: string) => {
    const value = await read<T>(id)
    if (++reads === 1) await elsewhere('18:45', 20)
    return value
  }
  function Followed() {
    const [rev, setRev] = useState(0)
    refresh = setRev
    return StatementImportPreferences({ ledger, rev, saved: () => {} })
  }
  const reverted = await settled(Followed, [
    ui.set(timeLabel, '09:15'),
    ui.set(timeLabel, '00:30'),
    () => refresh(1),
    ui.set(windowLabel, '12'),
  ])
  assert.equal(reads, 2)
  await submitForm(reverted.tree, { data: new FormData(), drawn: new Map() })
  assert.deepEqual(await book.ledger.document(defaults), { ...id, missingTime: '18:45', tolerance: 12 })

  // An empty window is not the stored zero: Save can be pressed, and the form refuses to record it.
  await elsewhere('00:30', 0)
  const saveOff = ({ tree }: Awaited<ReturnType<typeof settled>>) =>
    find(tree, (props) => props.type === 'submit').props.disabled
  assert.equal(saveOff(await settled(form)), true)
  const cleared = await settled(form, [ui.set(windowLabel, '')])
  assert.equal(saveOff(cleared), false)
  const recorded = await book.adapter.revision()
  await submitForm(cleared.tree, { data: new FormData(), drawn: new Map() })
  assert.equal(await book.adapter.revision(), recorded)
})
