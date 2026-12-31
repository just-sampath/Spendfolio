import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, Plan } from '../../src/domain/core/model'
import type { StatementImport } from '../../src/domain/statements/statement-import'
import { IssuerConversion } from '../../src/ui/features/statements/emi/issuer-conversion'
import { IssuerInstallment } from '../../src/ui/features/statements/emi/issuer-installment'
import { IssuerTax } from '../../src/ui/features/statements/emi/issuer-tax'
import { emi, spend } from '../support/book'
import type { Book } from '../support/book'
import { find, settled } from '../support/open-form'
import type { Step } from '../support/open-form'
import * as ui from '../support/statement-forms'
import { added, december, entries, line, november, onceRead, statement } from '../support/statement-forms'
import type { Review } from '../support/statement-forms'

async function confirmedReview(source: StatementImport, setup?: (book: Book) => Promise<unknown>) {
  const staged = await ui.stagedBook(source, setup)
  await staged.review.confirm({ type: 'cycle', cycle: source.data.period.close === december.close ? december : november })
  await staged.review.saved()
  return staged
}
async function installmentForm(review: Review, steps: Step[]) {
  const { tree } = await ui.rowEditor(review, 'row:1')
  const props = ui.childProps(tree, IssuerInstallment)
  return settled(() => IssuerInstallment(props), steps)
}
const account = async (book: Book, id: string) => (await book.ledger.document<Account>(id))!
const parts = (entry: object) => {
  const actual = entry as Record<string, unknown>
  return ['principal', 'interest', 'interestGst', 'fee', 'feeGst', 'adjustment'].map((part) => actual[part])
}

const principalRow = line('2026-11-12', 'EMI PRIN NBR 10001 1/3', 4000_00, { kind: 'emi', time: '00:00' })
const interestRow = line('2026-11-12', 'EMI INT NBR 10001 1/3', 202_47, { kind: 'fees', time: '00:00' })
async function convertedPlan(book: Book) {
  const purchase = await book.run(spend(12000_00, { day: '2026-10-05' }))
  // The plan expects the printed interest, so the editor offers this installment for the lines.
  const planned = emi('phone', purchase, 12000_00, 3, '2026-10-05')
  planned.plan.installments[0].interest = 202_47
  await book.run(planned)
  await book.run({ type: 'emi-convert', plan: 'phone', day: '2026-10-05' })
}
const existingPlan = () => confirmedReview(statement([principalRow, interestRow]), convertedPlan)
const chooseInstallment = ui.set('Installment on an existing plan', 'phone|phone:0')
const remainingLabel = "Issuer's remaining principal after this installment (₹), if known"
const checkedTerms = 'I checked the issuer terms and actual amount for this installment.'
const timeCaptions = ['Printed transaction date', 'Local transaction time']

test('an installment on an existing plan is recorded with its lines, typed time and remaining principal', async () => {
  const { book, review } = await existingPlan()
  const form = await installmentForm(review, [
    chooseInstallment,
    ui.set('Local transaction time', '09:15'),
    ui.set(remainingLabel, '8000'),
    ui.tick('I checked the issuer terms'),
  ])
  assert.deepEqual(ui.captions(form.html), [
    'Installment on an existing plan',
    ...timeCaptions,
    remainingLabel,
    checkedTerms,
  ])

  const [stored, ...others] = await added(book, () => ui.press(review, form.tree, 'Record actual installment'))
  assert.equal(others.length, 0)
  assert.deepEqual(
    [stored.kind, stored.day, stored.time, stored.timeFilled, stored.linked, stored.installment, stored.spend],
    ['emi-bill', '2026-11-12', '09:15', undefined, 'phone', 'phone:0', 202_47],
  )
  const actual = (await book.plan('phone')).installments[0].actual!
  assert.deepEqual(parts(actual), [4000_00, 202_47, 0, 0, 0, 0])
  assert.equal(actual.remaining, 8000_00)
  assert.equal(await book.balance('card'), -4202_47)
  assert.deepEqual(
    (await review.stored()).decisions.flatMap((d) => (d.mode === 'post' ? [[d.rows, d.movement.entry]] : [])),
    [
      [
        [
          { row: 'row:1', component: 'principal' },
          { row: 'row:2', component: 'interest' },
        ],
        stored.id,
      ],
    ],
  )
  await book.restorable()
})

for (const [typed, reason] of [
  ['eight thousand', 'Enter rupees with up to two decimal places.'],
  ['-8000', "Issuer's remaining principal cannot be negative."],
])
  test('a remaining principal of "' + typed + '" is refused with its reason', async () => {
    const { review } = await existingPlan()
    const filled = [chooseInstallment, ui.set(remainingLabel, typed), ui.tick('I checked the issuer terms')]
    const submit: Step = (tree) => {
      const form = find(tree, (_, type) => type === 'form')
      void (form.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: () => {} })
    }
    const before = review.sent.length
    const refused = await installmentForm(review, [...filled, submit])
    assert.match(refused.html, /<p class="notice error" role="alert">/)
    assert.ok(refused.html.replaceAll('&#x27;', "'").includes(reason), refused.html)
    assert.equal(review.sent.length, before)

    const changed: Step = (tree) => (find(tree, (_, type) => type === 'form').props.onChange as () => void)()
    const cleared = await installmentForm(review, [...filled, submit, changed])
    assert.doesNotMatch(cleared.html, /role="alert"/)
  })

const running = [
  line('2026-11-13', 'EMI PRIN NBR 10001 4/6', 4024_02, { kind: 'emi', time: '00:00' }),
  line('2026-11-13', 'EML INT NBR 10001 4/6', 152_79, { kind: 'fees', time: '00:00' }),
]
const termLabels = [
  'EMI name',
  'Unbilled principal before installment (₹)',
  'This installment number',
  'Total installments',
  'Annual interest (%)',
  'Fee in this schedule (₹)',
  'GST rate (%)',
]
const notCounted = 'I confirmed the opening balance does not already include this debt and the plan isn’t already in my book.'

test('a running EMI is brought in with its opening principal and this installment', async () => {
  const { book, review } = await confirmedReview(statement(running))
  const form = await installmentForm(review, [
    ui.click('Bring in running EMI'),
    ui.set('EMI name', 'Running phone EMI'),
    ui.set('Unbilled principal before installment (₹)', '12223.58'),
    ui.set('Annual interest (%)', '15'),
    ui.set('Fee in this schedule (₹)', '0'),
    ui.set('GST rate (%)', '18'),
    ui.set(remainingLabel, '8199.56'),
    ui.tick('I confirmed the opening balance'),
    ui.tick('I checked the issuer terms'),
  ])
  assert.deepEqual(ui.captions(form.html), [
    ...termLabels,
    notCounted,
    ...timeCaptions,
    remainingLabel,
    checkedTerms,
  ])

  const stored = await added(book, () => ui.press(review, form.tree, 'Bring in EMI debt'))
  const [plan, ...others] = await book.ledger.list<Plan>('plan')
  assert.equal(others.length, 0)
  assert.deepEqual(
    [plan.name, plan.debt, plan.issuerLoan, plan.adopted?.first, plan.adopted?.total, plan.installments.length],
    ['Running phone EMI', 'card', '10001', 4, 6, 3],
  )
  assert.deepEqual(
    stored
      .map(({ kind, day, time, timeFilled, amount }) => [kind, day, time, timeFilled, amount])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
    [
      ['emi-adopt', '2026-11-13', '00:00', undefined, 12223_58],
      ['emi-bill', '2026-11-13', '00:00', undefined, 4176_81],
    ],
  )
  assert.deepEqual(parts(plan.installments[0].actual!), [4024_02, 152_79, 0, 0, 0, 0])
  assert.equal(plan.installments[0].actual!.remaining, 8199_56)
  assert.equal(await book.balance('card'), -4176_81)
  assert.equal((await account(book, plan.emiAccount!)).balance, -8199_56)
  assert.equal((await book.month('2026-11')).spend, 152_79)
  await book.restorable()
})

test('a conversion keeps the purchase in spending and records its first installment', async () => {
  let purchase = ''
  const source = statement([
    line('2026-11-05', 'EMI CONVERSION NBR 90113', 12000_00, { kind: 'refund' }),
    line('2026-11-25', 'EMI PRIN NBR 90113 1/3', 4000_00, { kind: 'emi', time: '00:00' }),
  ])
  const { book, review } = await confirmedReview(source, async (book) => {
    purchase = await book.run(spend(12000_00, { day: '2026-11-03', time: '11:30', label: 'Nova Electronics' }))
  })
  const { tree } = await ui.rowEditor(review, 'row:1')
  const props = ui.childProps(tree, IssuerConversion)
  const form = await settled(
    () => IssuerConversion(props),
    [
      onceRead(ui.click('Review EMI conversion')),
      onceRead(ui.set('EMI name', 'Nova loan')),
      onceRead(ui.set('Annual interest (%)', '0')),
      onceRead(ui.set('Fee in this schedule (₹)', '0')),
      onceRead(ui.tick('I verified this is an EMI conversion')),
    ],
  )
  assert.deepEqual(ui.captions(form.html), [
    'Original purchase',
    'First installment on this statement',
    'EMI name',
    'Original principal converted (₹)',
    'Total installments',
    'Annual interest (%)',
    'Fee in this schedule (₹)',
    'GST rate (%)',
    ...timeCaptions,
    'I verified this is an EMI conversion, not a refund, and checked the actual issuer amounts.',
  ])

  const stored = await added(book, () => ui.press(review, form.tree, 'Confirm EMI conversion'))
  const [plan, ...others] = await book.ledger.list<Plan>('plan')
  assert.equal(others.length, 0)
  assert.deepEqual(
    [plan.name, plan.purchase, plan.issuerLoan, plan.cardTerms?.booking, plan.cardTerms?.booked, plan.installments.length],
    ['Nova loan', purchase, '90113', '2026-11-03', 12000_00, 3],
  )
  assert.deepEqual(
    stored
      .map(({ kind, day, time, amount, linked }) => [kind, day, time, amount, linked])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
    [
      ['emi-bill', '2026-11-25', '00:00', 4000_00, plan.id],
      ['emi-convert', '2026-11-05', '10:52', 12000_00, plan.id],
    ],
  )
  assert.deepEqual(parts(plan.installments[0].actual!), [4000_00, 0, 0, 0, 0, 0])
  assert.equal(await book.balance('card'), -4000_00)
  assert.equal((await account(book, plan.emiAccount!)).balance, -8000_00)
  assert.equal((await book.month('2026-11')).spend, 12000_00)
  assert.deepEqual(
    (await review.stored()).decisions.flatMap((d) => (d.mode === 'link' || d.mode === 'post' ? [d.as] : [])).sort(),
    ['emi', 'emi-conversion'],
  )
  await book.restorable()
})

const taxRow = line('2026-11-30', 'IGST NBR 10001', 36_44, { kind: 'fees', time: '00:00', postedDay: '2026-12-01' })
const lateTax = (previousBalance = 0) => statement([taxRow], { period: december, previousBalance })
async function taxForm(review: Review, steps: Step[]) {
  const { tree } = await ui.rowEditor(review, 'row:1')
  const props = ui.childProps(tree, IssuerTax)
  return settled(() => IssuerTax(props), [...steps, onceRead(ui.tick('I checked this GST'))])
}
const taxCaptions = [
  'Earlier installment to link',
  ...timeCaptions,
  'I checked this GST and its earlier interest. Keep the original printed expense date.',
]

test('later GST is kept on its printed date and on the installment that it belongs to', async () => {
  const nov = statement([
    line('2026-11-30', 'EMI PRIN NBR 10001 4/6', 4024_02, { kind: 'emi', time: '00:00' }),
    line('2026-11-30', 'EML INT NBR 10001 4/6', 202_47, { kind: 'fees', time: '00:00' }),
  ])
  const { book, review: earlier } = await confirmedReview(nov)
  await earlier.session({
    type: 'adopt',
    openingChecked: true,
    terms: { name: 'Running phone EMI', booked: 12223_58, months: 6, first: 4, rateBps: 1500, fee: 0, taxBps: 1800 },
    posting: {
      rows: [
        { row: 'row:1', component: 'principal' },
        { row: 'row:2', component: 'interest' },
      ],
      time: '00:00',
    },
  })
  await earlier.saved()
  const [plan] = await book.ledger.list<Plan>('plan')
  const source = lateTax(4226_49)
  await book.run({ type: 'statement-import', staged: source, day: source.stagedOn })
  const review = await ui.openReview(book, source)
  await review.confirm({ type: 'cycle', cycle: december })
  await review.saved()

  const form = await taxForm(review, [])
  assert.deepEqual(ui.captions(form.html), taxCaptions)
  const [stored, ...others] = await added(book, () => ui.press(review, form.tree, 'Record issuer GST'))
  assert.equal(others.length, 0)
  assert.deepEqual(
    [stored.day, stored.time, stored.label, stored.amount, stored.spend],
    ['2026-11-30', '00:00', 'Issuer GST on EMI interest', 36_44, 36_44],
  )
  assert.equal((await book.plan(plan.id)).installments[0].actual?.laterTax?.entry, stored.id)
  assert.equal(await book.balance('card'), -(4226_49 + 36_44))
  assert.equal((await account(book, plan.emiAccount!)).balance, -8199_56)
  assert.deepEqual(
    (await review.stored()).decisions.flatMap((d) => (d.mode === 'post' ? [[d.as, d.movement.entry]] : [])),
    [['emi-tax', stored.id]],
  )
  await book.restorable()
})

test('later GST for an installment outside the book records only the GST', async () => {
  const { book, review } = await confirmedReview(lateTax())
  const form = await taxForm(review, [onceRead(ui.set('Earlier installment to link', 'unlinked'))])
  assert.deepEqual(ui.captions(form.html), taxCaptions)
  const [stored] = await added(book, () => ui.press(review, form.tree, 'Record issuer GST'))
  assert.deepEqual(
    [stored.day, stored.time, stored.amount, stored.spend, stored.linked],
    ['2026-11-30', '00:00', 36_44, 36_44, undefined],
  )
  assert.equal(entries(book).filter(({ kind }) => kind !== 'opening').length, 1)
  assert.equal(await book.balance('card'), -36_44)
  await book.restorable()
})
