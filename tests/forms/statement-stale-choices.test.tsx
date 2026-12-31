import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Plan } from '../../src/domain/core/model'
import type { BulkStatementRow } from '../../src/domain/statements/statement-session'
import { BulkMissing } from '../../src/ui/features/statements/validate/bulk-missing'
import { IssuerConversion } from '../../src/ui/features/statements/emi/issuer-conversion'
import { IssuerInstallment } from '../../src/ui/features/statements/emi/issuer-installment'
import { PostForm } from '../../src/ui/features/statements/posting/post-form'
import { RowEditor } from '../../src/ui/features/statements/rows/row-editor'
import { StatementValidate } from '../../src/ui/features/statements/validate/statement-validate'
import { emi, spend } from '../support/book'
import type { Book } from '../support/book'
import { find, settled } from '../support/open-form'
import type { Step } from '../support/open-form'
import * as ui from '../support/statement-forms'
import { added, line, november, onceRead, statement } from '../support/statement-forms'
import type { Review } from '../support/statement-forms'

/** Draws a form, then draws it again from newer props, as a save or a re-read does. */
function redrawn<P>(draw: (props: P) => ReactNode, before: P, after: P, first: Step[], then: Step[] = []) {
  let replace = () => {}
  return settled(() => {
    const [props, setProps] = useState(() => before)
    replace = () => setProps(() => after)
    return draw(props)
  }, [...first, () => replace(), ...then])
}
async function confirm(review: Review) {
  await review.confirm({ type: 'cycle', cycle: november })
  await review.saved()
}

async function editorProps(review: Review): Promise<Parameters<typeof RowEditor>[0]> {
  const { view } = review
  const row = view.source.data.rows[0]
  return {
    ...{ ...(await ui.screenOf(review.book)), view, row, disabled: false },
    state: view.report.rows.find((candidate) => candidate.row === row.id)!,
    match: { ...view.validation!.items.find((item) => item.row === row.id)!, row },
    ...{ save: review.confirm, act: review.session },
    stale: () => assert.fail('The review is not stale.'),
    manual: () => assert.fail('No manual entry is opened.'),
  }
}

const emiLines = [
  line('2026-11-12', 'PHONE PRINCIPAL', 4000_00, { kind: 'emi' }),
  line('2026-11-12', 'PHONE INTEREST', 202_47, { kind: 'emi' }),
  line('2026-11-12', 'PHONE EMI CHARGE', 99_01, { kind: 'fees' }),
]
const lineLabels = ['Row 1: PHONE PRINCIPAL (₹4,000.00)', 'Row 2: PHONE INTEREST (₹202.47)', 'Row 3: PHONE EMI CHARGE (₹99.01)']
const groupLines: Step[] = [
  ui.tick('Group lines for one billed EMI'),
  ui.set(lineLabels[0], 'principal'),
  ui.set(lineLabels[1], 'interest'),
  ui.set(lineLabels[2], 'fee'),
]
const stillGrouped = [
  { row: 'row:1', component: 'principal' },
  { row: 'row:2', component: 'interest' },
]

/** The editor's props from before and after the third line is linked to an entry of its own. */
async function thirdLineLinked() {
  const { book, review } = await ui.stagedBook(statement(emiLines))
  await confirm(review)
  const charge = await book.run(spend(99_01, { day: '2026-11-12', time: '10:52', category: 'fees' }))
  await review.saved()
  const before = await editorProps(review)
  await review.confirm({ type: 'link', rows: [{ row: 'row:3' }], entry: charge, as: 'fees' })
  await review.saved()
  const after = await editorProps(review)
  // The first drawing reads the book as it is now.
  return { before: { ...before, view: { ...before.view, revision: after.view.revision } }, after }
}

test('a line linked elsewhere leaves the group that would be posted', async () => {
  const { before, after } = await thirdLineLinked()
  const form = await redrawn(RowEditor, before, after, [ui.click('Record new'), ...groupLines])
  assert.deepEqual(ui.childProps(form.tree, PostForm).refs, stillGrouped)
  assert.match(form.html.replaceAll('<!-- -->', ''), /₹4,202\.47 billed across 2 statement rows/)
  assert.doesNotMatch(form.html, /PHONE EMI CHARGE/)
})

test('a line linked elsewhere leaves the group that would be linked', async () => {
  const { before, after } = await thirdLineLinked()
  // The ledger takes no hand-made group today, so the movement to link is made up here.
  const movement = {
    entry: { id: 'bill', kind: 'emi-bill', day: '2026-11-12', label: 'November installment', spend: 202_47 },
    ...{ as: 'emi', days: 0, exactDate: true, textContext: false },
  }
  const asked: unknown[] = []
  const ledger = {
    statementCandidates: async (_: string, __: number, rows: unknown) => {
      asked.push(rows)
      return { status: 'candidate', repeats: 0, total: 1, items: [movement] }
    },
  } as unknown as typeof after.ledger
  const sent: unknown[] = []
  const save: typeof after.save = async (action) => {
    sent.push(action)
    return true
  }
  const form = await redrawn(
    RowEditor,
    before,
    { ...after, ledger, save },
    [ui.click('Record new'), ...groupLines],
    [
      ui.click('Link existing'),
      onceRead((tree) => (ui.box(tree, 'November installment').onChange as () => void)()),
      onceRead(ui.tick('I checked that this ledger movement')),
    ],
  )
  const link = ui.button(form.tree, 'Link selected movement')
  assert.ok(!link.disabled)
  ;(link.onClick as () => void)()
  assert.deepEqual(asked.at(-1), stillGrouped)
  assert.deepEqual(sent, [{ type: 'link', rows: stillGrouped, entry: 'bill', as: 'emi' }])
})

const running = [
  line('2026-11-13', 'EMI PRIN NBR 10001 4/6', 4024_02, { kind: 'emi', time: '00:00' }),
  line('2026-11-13', 'EML INT NBR 10001 4/6', 152_79, { kind: 'fees', time: '00:00' }),
]
/** A six-month EMI typed in by hand whose fourth installment is the one on the statement. */
async function addPlan(book: Book, due: string) {
  const purchase = await book.run(spend(24144_12, { day: '2026-07-05' }))
  const planned = emi('phone', purchase, 24144_12, 6, '2026-07-05')
  planned.plan.installments[3].interest = 152_79
  planned.plan.installments[3].due = due
  await book.run(planned)
  await book.run({ type: 'emi-convert', plan: 'phone', day: '2026-07-05' })
}
async function installmentProps(review: Review) {
  const { tree } = await ui.rowEditor(review, 'row:1')
  return ui.childProps(tree, IssuerInstallment)
}
/** The form's props from before and after a plan for this installment is in the book. */
async function planAdded(due = '2026-11-05') {
  const { book, review } = await ui.stagedBook(statement(running))
  await confirm(review)
  const before = await installmentProps(review)
  await addPlan(book, due)
  await review.saved()
  return { book, review, before, after: await installmentProps(review) }
}
const bringIn: Step[] = [
  ui.click('Bring in running EMI'),
  ui.set('EMI name', 'Running phone EMI'),
  ui.set('Unbilled principal before instalment (₹)', '12072.06'),
  ui.set('Annual interest (%)', '15'),
  ui.set('Fee in this schedule (₹)', '0'),
  ui.set('Local transaction time', '09:15'),
  ui.tick('I confirmed the opening balance'),
  ui.tick('I checked the issuer terms'),
]
const existing = 'Instalment on an existing plan'

test('a running EMI is no longer brought in once its plan is in the book', async () => {
  const { book, review, before, after } = await planAdded()
  const offered = await redrawn(IssuerInstallment, before, after, bringIn)
  assert.deepEqual(ui.captions(offered.html), [existing])
  assert.equal(ui.button(offered.tree, 'Use existing plan')['aria-pressed'], true)
  assert.doesNotMatch(offered.html, /Bring in/)

  const chosen = await redrawn(IssuerInstallment, before, after, bringIn, [
    ui.set(existing, 'phone|phone:3'),
    ui.tick('I checked the issuer terms'),
  ])
  assert.equal(ui.control(chosen.tree, 'Local transaction time').value, '09:15')
  const stored = await added(book, () => ui.press(review, chosen.tree, 'Record actual instalment'))
  assert.deepEqual(
    stored.map(({ kind, linked, time }) => [kind, linked, time]),
    [['emi-bill', 'phone', '09:15']],
  )
  assert.equal((await book.ledger.list<Plan>('plan')).length, 1)
  await book.restorable()
})

test('a running EMI is no longer brought in once a plan has its issuer reference', async () => {
  const { before, after } = await planAdded()
  // A plan that is not billed to the card yet: nothing to post on, but it may be this EMI.
  const plans = after.plans.map((plan) => ({ ...plan, issuerLoan: '10001', emiAccount: undefined }))
  const form = await redrawn(IssuerInstallment, before, { ...after, plans }, bringIn)
  assert.equal(ui.button(form.tree, 'This is a new EMI')['aria-pressed'], true)
  assert.match(form.html, /A plan with this issuer reference already exists/)
  assert.throws(() => find(form.tree, (_, type) => type === 'form'))
})

test('a plan that appears takes the place of the new EMI explanation', async () => {
  const { before, after } = await planAdded()
  const form = await redrawn(IssuerInstallment, before, after, [])
  assert.deepEqual(ui.captions(form.html), [existing])
  assert.equal(ui.button(form.tree, 'Use existing plan')['aria-pressed'], true)
  assert.doesNotMatch(form.html, /For a new EMI/)
})

const adoption = {
  type: 'adopt' as const,
  openingChecked: true as const,
  terms: { name: 'Running phone EMI', booked: 12072_06, months: 6, first: 4, rateBps: 1500, fee: 0, taxBps: 1800 },
  posting: {
    rows: [
      { row: 'row:1', component: 'principal' as const },
      { row: 'row:2', component: 'interest' as const },
    ],
    time: '00:00',
  },
}

test('the ledger refuses to bring in an EMI whose plan is due the day before the printed date', async () => {
  const { review } = await planAdded('2026-11-12')
  await assert.rejects(review.session(adoption), /A matching issuer plan may already exist/)
})

async function matchesPreview() {
  const shop = line('2026-11-05', 'FICTIONAL SHOP', 1234_56)
  const known = line('2026-11-25', 'KNOWN SHOP', 4321_09)
  const { review } = await ui.stagedBook(statement([shop, known]), (book) =>
    book.run(spend(4321_09, { day: '2026-11-25', time: '10:52', label: 'KNOWN SHOP' })),
  )
  await confirm(review)
  const { view } = review
  const p = await ui.screenOf(review.book)
  const board = await settled(
    () =>
      StatementValidate({
        ...{ statement: view.source, validation: view.validation!, projections: view.report.rows },
        ...{ catalog: p.data.catalog, disabled: false, reviewDisabled: false },
        ...{ position: { filter: 'all', page: 0 }, setPosition: () => {}, editor: () => null, add: async () => true },
      }),
    [ui.click('Add missing (1)')],
  )
  const sent: [BulkStatementRow[], boolean][] = []
  const props = {
    ...ui.childProps(board.tree, BulkMissing),
    add: async (rows: BulkStatementRow[], includeMatches: boolean) => {
      sent.push([rows, includeMatches])
      return true
    },
  }
  return { props, sent }
}
const save: Step = (tree) => {
  const form = find(tree, (_, type) => type === 'form')
  ;(form.props.onSubmit as (event: unknown) => void)({ preventDefault: () => {} })
}
const verifyTick = 'Verify 1 matching entry without changing the ledger'

test('a tick that is no longer shown does not leave an empty list to be confirmed', async () => {
  const { props, sent } = await matchesPreview()
  const before = { ...props, items: [] }
  const after = { ...before, unlinked: 0 }
  const form = await redrawn(BulkMissing, before, after, [])
  assert.equal(ui.button(form.tree, 'Confirm matches').disabled, true)
  assert.doesNotMatch(form.html, /type="checkbox"/)
  await redrawn(BulkMissing, before, after, [], [save])
  assert.deepEqual(sent, [])
})

test('a tick that is no longer shown is not sent with the added rows', async () => {
  const { props, sent } = await matchesPreview()
  const settlements = [{ entry: 'payment', bill: 'bill', amount: 100_00, billName: 'October' }]
  const before = { ...props, settlements }
  const shown = await settled(() => BulkMissing(before))
  assert.ok(ui.captions(shown.html).includes(verifyTick))
  assert.match(shown.html, /also apply to earlier bills/)

  const form = await redrawn(BulkMissing, before, { ...before, unlinked: 0 }, [], [save])
  assert.doesNotMatch(form.html, /also apply to earlier bills/)
  assert.deepEqual(
    sent.map(([rows, includeMatches]) => [rows.map(({ row }) => row), includeMatches]),
    [[['row:1'], false]],
  )
})

const converted = 'First instalment on this statement'
test('a first installment that was used elsewhere is shown as gone and can be cleared', async () => {
  const lines = [
    line('2026-11-05', 'EMI CONVERSION NBR 90113', 12000_00, { kind: 'refund' }),
    line('2026-11-25', 'EMI PRIN NBR 90113 1/3', 4000_00, { kind: 'emi', time: '00:00' }),
  ]
  const { review } = await ui.stagedBook(statement(lines), (book) =>
    book.run(spend(12000_00, { day: '2026-11-03', time: '11:30', label: 'Nova Electronics' })),
  )
  await confirm(review)
  const before = ui.childProps((await ui.rowEditor(review, 'row:1')).tree, IssuerConversion)
  // The second line now belongs to an installment of another plan, made up here.
  const decision = { mode: 'link', rows: [{ row: 'row:2', component: 'principal' }], as: 'emi' }
  const taken = { ...before.view.review, decisions: [decision] } as unknown as typeof before.view.review
  const after = { ...before, view: { ...before.view, review: taken } }
  const terms = [
    onceRead(ui.set('Total instalments', '3')),
    onceRead(ui.set('Annual interest (%)', '0')),
    onceRead(ui.set('Fee in this schedule (₹)', '0')),
  ]
  const chosen = [onceRead(ui.click('Review EMI conversion')), onceRead(ui.set(converted, 'row:2')), ...terms]
  const verify = onceRead(ui.tick('I verified this is an EMI conversion'))
  const stale = await redrawn(IssuerConversion, before, after, chosen, [verify])
  assert.match(stale.html, /The instalment you chose is no longer available/)
  assert.equal(ui.button(stale.tree, 'Confirm EMI conversion').disabled, true)
  const cleared = await redrawn(IssuerConversion, before, after, chosen, [
    onceRead(ui.set(converted, '')),
    ...terms,
    verify,
  ])
  assert.doesNotMatch(cleared.html, /no longer available/)
  assert.equal(ui.button(cleared.tree, 'Confirm EMI conversion').disabled, false)
})

test('a purchase that is gone from a posting is shown as gone and can be cleared', async () => {
  const cashback = line('2026-11-22', 'CASHBACK CREDIT', 45_05, { kind: 'cashback' })
  let deleted = ''
  const { book, review } = await ui.stagedBook(statement([cashback]), async (book) => {
    deleted = await book.run(spend(900_00, { day: '2026-11-03' }))
  })
  await confirm(review)
  await book.run({ type: 'delete', entry: deleted, day: '2026-11-23' })
  await review.saved()
  const { tree } = await ui.rowEditor(review, 'row:1', [ui.click('Record new')])
  const props = ui.childProps(tree, PostForm)
  const linked = 'Link original purchase (optional)'
  const steps = [ui.set('Entry type', 'cashback'), ui.set(linked, deleted)]
  const confirmed = ui.tick('Post and link this movement.')
  const stale = await settled(() => PostForm(props), [...steps, confirmed])
  assert.match(stale.html, /The purchase you chose is no longer available/)
  assert.equal(ui.button(stale.tree, 'Post ₹45.05').disabled, true)
  const cleared = await settled(() => PostForm(props), [...steps, ui.set(linked, ''), confirmed])
  assert.doesNotMatch(cleared.html, /no longer available/)
  assert.equal(ui.button(cleared.tree, 'Post ₹45.05').disabled, false)
})

test('a row whose chosen category was archived asks for another one', async () => {
  const { props, sent } = await matchesPreview()
  const { categories } = props.catalog
  const archived = categories.map((category) => ({ ...category, archived: category.id === 'travel' }))
  const after = { ...props, catalog: { ...props.catalog, categories: archived } }
  const category = 'Category for FICTIONAL SHOP on row 1'
  const choose: Step = (tree) => ui.change(ui.named(tree, 'aria-label', category), 'travel')
  const form = await redrawn(BulkMissing, props, after, [choose], [save])
  assert.equal(ui.named(form.tree, 'aria-label', category).value, '')
  assert.match(form.html, /Check row 1\./)
  assert.deepEqual(sent, [])
})
