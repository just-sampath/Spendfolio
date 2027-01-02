import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import type { Filters } from '../../src/data/core/queries'
import { billTotal } from '../../src/domain/cards/card-emi'
import { dateName, fmt, monthEnd, sum, trailingSixMonths } from '../../src/domain/core/math'
import type { Holding, Plan } from '../../src/domain/core/model'
import { upcoming } from '../../src/domain/planning/upcoming'
import { Accounts } from '../../src/ui/features/accounts/accounts'
import { Activity } from '../../src/ui/features/activity/activity'
import { Cards, offeredCycle } from '../../src/ui/features/cards/cards'
import { Holdings } from '../../src/ui/features/holdings/holdings'
import { Overview } from '../../src/ui/features/overview/overview'
import { Plans } from '../../src/ui/features/planning/plans'
import type { reportTotals } from '../../src/data/reports/report-scope'
import { journalRange, Reports } from '../../src/ui/features/reports/reports'
import { ScreenMemory } from '../../src/ui/shared/core/screen-history'
import type { FormRequest, ScreenProps } from '../../src/ui/shared/core/types'
import { screens } from '../../src/ui/shell/navigation/screens'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { screen } from '../support/entry-steps'
import { elements, find, settled } from '../support/open-form'
import type { Component, Drawn } from '../support/open-form'

const ledger = await demoBook()
const p = screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
const withData = (change: Partial<ScreenProps['data']>): ScreenProps => ({ ...p, data: { ...p.data, ...change } })
const named = (tree: unknown, name: string) =>
  [...elements(tree as Drawn)].filter((element) => typeof element.type === 'function' && element.type.name === name)
const redraw = (element: Drawn) => (element.type as Component)(element.props)

const display = p.data.plans.find((plan) => plan.id === 'display-emi')!
const quote: Plan = { ...display, emiAccount: undefined, converted: undefined }
const education = p.data.plans.find((plan) => plan.id === 'edu-emi')!
const unpaid: Plan = {
  ...education,
  loanTerms: undefined,
  closed: undefined,
  installments: education.installments.map((row) => ({ ...row, paidPrincipal: 0, paidInterest: 0, paidFee: 0 })),
}

test('each plan gets its own cancel control, so the next plan never reuses a command id', async () => {
  for (const plan of [unpaid, { ...unpaid, id: 'second-loan' }]) {
    const { tree } = await settled(() => Plans(withData({ plans: [plan] })))
    const [cancel] = named(tree, 'CancelPlan')
    assert.equal(cancel.key, '.$' + plan.id)
  }
  for (const plan of [quote, { ...quote, id: 'second-quote' }]) {
    const screenTree = (await settled(() => Plans(withData({ plans: [plan] })))).tree
    const [card] = named(screenTree, 'CardPlan')
    const { tree } = await settled(() => redraw(card))
    const [cancel] = named(tree, 'CancelPlan')
    assert.equal(cancel.key, '.$' + plan.id)
  }
})

test('cancelling a plan is dated when it is confirmed, not when the screen was drawn', async () => {
  const cancelOn = async (plan: Plan, page: string) => {
    const sent: { type: string; day?: string }[] = []
    const props = { ...withData({ plans: [plan] }), day: '2026-12-26', todayForAction: () => '2026-12-27' }
    const recording = { command: async (command: (typeof sent)[number]) => sent.push(command) }
    const [detail] = named((await settled(() => Plans(props))).tree, page)
    const [cancel] = named((await settled(() => redraw(detail))).tree, 'CancelPlan')
    const drawn = { ...cancel, props: { ...cancel.props, ledger: recording } } as Drawn
    const { tree } = await settled(() => redraw(drawn), [
      (tree) => (find(tree, (props) => String(props.children).startsWith('Cancel this')).props.onClick as () => void)(),
    ])
    const [confirm] = named(tree, 'Confirm')
    await (confirm.props.run as () => Promise<void>)()
    return sent.map(({ type, day }) => [type, day])
  }
  assert.deepEqual(await cancelOn(unpaid, 'LoanPlan'), [['plan-cancel', '2026-12-27']])
  assert.deepEqual(await cancelOn(quote, 'CardPlan'), [['plan-cancel', '2026-12-27']])
})

test('only a choice that the list still offers is kept', () => {
  const bills = [{ id: 'new' }, { id: 'old' }]
  for (const kept of ['new', 'old', 'unbilled', 'all']) assert.equal(offeredCycle(kept, bills), kept)
  assert.equal(offeredCycle('gone', bills), 'new')
  assert.equal(offeredCycle('gone', []), 'all')
  assert.equal(offeredCycle('unbilled', []), 'all')
})

/** The select and the list that the card cycle panel draws over a remembered choice. */
async function cardCycle(saved: string, statements = p.data.statements) {
  const props = { ...withData({ statements }), initialFilters: { account: 'card' } }
  const [cycle] = named((await settled(() => Cards(props))).tree, 'CardCycle')
  const memory = new Map<string, unknown>([['card-cycle', { card: 'card', bill: saved, calendar: DEMO_MONTH }]])
  let tree: unknown
  function Probe() {
    tree = redraw(cycle)
    return null
  }
  renderToStaticMarkup(createElement(ScreenMemory.Provider, { value: memory }, createElement(Probe)))
  const select = find(tree as Drawn, (_, type) => type === 'select')
  const [list] = named(tree, 'QueryRows')
  return {
    choice: select.props.value,
    filters: list.props.filters as Filters,
    closing: (list.props.movementCycle as { closing?: { id: string } } | undefined)?.closing?.id,
  }
}

test('a withdrawn bill that was on screen gives way to the latest bill', async () => {
  const latest = p.data.statements.find((bill) => bill.card === 'card')!
  const shown = await cardCycle('withdrawn-bill')
  assert.equal(shown.choice, latest.id)
  assert.equal(shown.closing, latest.id)
  assert.equal(shown.filters.through, latest.close)
  for (const saved of ['withdrawn-bill', 'unbilled']) {
    const empty = await cardCycle(saved, [])
    assert.equal(empty.choice, 'all')
    assert.deepEqual(empty.filters, { account: 'card' })
  }
  assert.equal((await cardCycle('unbilled')).choice, 'unbilled')
  assert.equal((await cardCycle('all')).choice, 'all')
})

test('a month of the report is narrowed only by an end that was entered', () => {
  const range = (from: string, through: string) => journalRange('2028-02', { from, through })
  const whole = { from: '2028-02-01', through: '2028-02-29' }
  assert.deepEqual(range('', ''), whole)
  assert.deepEqual(range('2027-12-15', '2028-03-10'), whole)
  assert.deepEqual(range('2028-02-05', '2028-02-20'), { from: '2028-02-05', through: '2028-02-20' })
  assert.deepEqual(range('2028-02-05', ''), { from: '2028-02-05', through: '2028-02-29' })
  assert.deepEqual(range('', '2028-02-20'), { from: '2028-02-01', through: '2028-02-20' })
})

test('GST that came on a later bill stays out of an instalment whose own bill is paid', () => {
  const row = display.installments.find((installment) => installment.actual)!
  const actual = row.actual!
  const bill = p.data.statements.find((statement) => statement.id === actual.statement)!
  const drawn = (laterTax?: NonNullable<typeof actual.laterTax>) => {
    const installments = display.installments.map((each) =>
      each.id === row.id ? { ...each, actual: { ...actual, laterTax } } : each,
    )
    const statements = [{ ...bill, paid: bill.total, creditApplied: 0 }]
    const html = renderToStaticMarkup(
      createElement(Plans, withData({ plans: [{ ...display, installments }], statements })),
    )
    return html.split('role="row"').find((part) => part.includes('Posted ' + dateName(actual.day, true)))!
  }
  const charge = billTotal(actual)
  const usual = drawn()
  assert.ok(usual.includes(fmt(charge)) && usual.includes('Bill paid'))
  const taxed = drawn({ entry: 'later-gst', day: '2027-01-14', amount: 18_00 })
  assert.ok(taxed.includes(fmt(charge)))
  assert.ok(taxed.includes('Original bill paid'))
  assert.match(taxed, /GST billed separately <[^>]*>₹18\.00<\/[^>]*>, 14 Jan 2027/)
  assert.ok(!taxed.includes(fmt(sum([charge, 18_00]))))
})

const pressed = (label: string) => (tree: unknown) =>
  (find(tree as Drawn, (props) => props.children === label).props.onClick as () => void)()
const chosenDates = (which: 'From' | 'Through', value: string) => (tree: unknown) => {
  const inputs = [...elements(tree as Drawn)].filter((element) => element.props.type === 'date')
  ;(inputs[which === 'From' ? 0 : 1].props.onChange as (event: unknown) => void)({ target: { value } })
}

test('Insights opens on this month, and dates that were chosen reach every view', async () => {
  const dates = async (steps: ((tree: unknown) => void)[]) =>
    String(named((await settled(() => Reports(p), steps)).tree, 'Section')[0].props.description).split(',')[0]
  const month = dateName(DEMO_MONTH + '-01', true) + ' – ' + dateName(monthEnd(DEMO_MONTH), true)
  const half = dateName(trailingSixMonths(DEMO_MONTH)[0] + '-01', true) + ' – ' + dateName(monthEnd(DEMO_MONTH), true)
  assert.equal(await dates([]), month)
  assert.equal(await dates([pressed('Cash flow')]), half)
  assert.equal(await dates([pressed('Report builder')]), half)
  const chosen = [pressed('Report builder'), chosenDates('From', '2026-11-05')]
  const own = dateName('2026-11-05', true) + ' – ' + dateName(monthEnd(DEMO_MONTH), true)
  assert.equal(await dates([...chosen, pressed('Spending')]), own)
  assert.equal(await dates([...chosen, pressed('Cash flow')]), own)
  assert.equal(await dates([...chosen, pressed('Use the usual dates'), pressed('Spending')]), month)
})

test('Insights follows today, and another month only from the link that shows it', async () => {
  const browsing = { ...p, month: '2026-11' }
  const dates = async (props: ScreenProps) =>
    String(named((await settled(() => Reports(props))).tree, 'Section')[0].props.description).split(',')[0]
  for (const initialFilters of [undefined, { from: '' }])
    assert.equal(await dates({ ...browsing, initialFilters }), '1 Dec 2026 – 31 Dec 2026')
  const links: [route: string, filters?: Filters][] = []
  const today = (await settled(() => Overview({ ...browsing, navigate: (...link) => links.push(link) }))).tree
  const review = (await settled(() => redraw(named(today, 'MonthReview')[0]))).tree
  for (const label of ['See insights', 'Open reports'])
    (
      find(review, (props) => [props['aria-label'], props.children].flat().some((each) => String(each).trim() === label))
        .props.onClick as () => void
    )()
  assert.equal(links.length, 2)
  for (const [route, initialFilters] of links) {
    assert.equal(route, 'reports')
    assert.ok(screens.reports.filters, 'the month of a link reaches the screen')
    assert.equal(await dates({ ...browsing, initialFilters }), '1 Nov 2026 – 30 Nov 2026')
  }
})

const unticked = (label: string) => (tree: unknown) => {
  const tick = named(tree, 'Tick').find((element) => element.props.children === label)!
  ;(tick.props.onChange as (event: unknown) => void)({ target: { checked: false } })
}
test('what is left out in Report builder is left out only there', async () => {
  const drawn = async (...steps: ((tree: unknown) => void)[]) => (await settled(() => Reports(p), steps)).tree
  const shown = async (view: string, part: string, ...steps: ((tree: unknown) => void)[]) =>
    named(await drawn(...steps, pressed(view)), part)[0].props.totals as ReturnType<typeof reportTotals>
  const builder = [pressed('Report builder'), unticked('Personal spending')]
  assert.ok((await shown('Spending', 'ReportFigures')).spend > 0)
  for (const [view, part] of [
    ['Spending', 'ReportFigures'],
    ['Cash flow', 'CashFlow'],
  ])
    assert.deepEqual(await shown(view, part, ...builder), await shown(view, part), view)
  const narrowed = await shown('Report builder', 'OtherFigures', ...builder)
  const whole = await shown('Report builder', 'OtherFigures')
  assert.equal(narrowed.spend, 0)
  assert.equal(narrowed.cashFlow, whole.cashFlow)
  assert.ok(whole.cashback > 0)
  for (const label of ['Income', 'Reimbursements']) {
    const { spend, refund, cashback } = await shown('Report builder', 'OtherFigures', pressed('Report builder'), unticked(label))
    assert.deepEqual([spend, refund, cashback], [whole.spend, whole.refund, whole.cashback], label)
  }
})

test('a figure left out of Report builder is not drawn at all', async () => {
  const figures = {
    Income: 'Income',
    'Personal spending': 'Personal spending',
    'Income less personal spending': 'Income, Personal spending',
    Refunds: 'Personal spending',
    Cashback: 'Personal spending',
    'Checkout reward savings': 'Personal spending',
    'Purchase reimbursements': 'Reimbursements',
    'Loan contributions': '',
    'Net liquid cash flow': '',
  }
  for (const left of [[], ['Income'], ['Personal spending'], ['Reimbursements'], ['Income', 'Personal spending', 'Reimbursements']]) {
    const { html, tree } = await settled(() => Reports(p), [pressed('Report builder'), ...left.map(unticked)])
    for (const [figure, needs] of Object.entries(figures))
      assert.equal(new RegExp('>' + figure + '</(small|span)><[^>]*class="money').test(html), !left.some((label) => needs.includes(label)), left + ': ' + figure)
    const spending = !left.includes('Personal spending')
    assert.equal(named(tree, 'CategorySpending').length, Number(spending))
    assert.equal(named(tree, 'MonthReport')[0].props.spending, spending)
  }
})

test('dates in the wrong order show no figures and no chart, and cannot be exported', async () => {
  const wrong = [pressed('Report builder'), chosenDates('Through', '2026-01-01')]
  for (const view of ['Report builder', 'Cash flow', 'Spending']) {
    const { tree, html } = await settled(() => Reports(p), [...wrong, pressed(view)])
    assert.equal(html.split('Through must be on or after From.').length, 2)
    assert.match(html, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Export totals CSV/)
    for (const part of ['CashFlow', 'ReportFigures', 'CategorySpending', 'MonthReport']) assert.equal(named(tree, part).length, 0, part)
  }
})

test('the cash chart of a range without an end runs to the last month that has entries', async () => {
  const opened = { ...p, initialFilters: { from: '2026-08-01' } }
  const chart = async (...steps: ((tree: unknown) => void)[]) =>
    named((await settled(() => Reports(opened), [pressed('Report builder'), ...steps])).tree, 'CashFlow')[0].props.month
  assert.equal(await chart(), '2026-08')
  assert.equal(await chart(chosenDates('Through', '')), DEMO_MONTH)
  assert.equal(await chart(chosenDates('Through', '2026-10-09')), '2026-10')
  assert.equal(await chart(chosenDates('From', '2027-02-01'), chosenDates('Through', '')), '2027-02')
})

type Choice = [control: string, value: string]
/** Activity as a link opens it, after some choices, with what it asks the book for. */
async function activity(initialFilters: Filters | undefined, choices: Choice[], clear = false) {
  const steps = choices.map(([label, value]) => (tree: unknown) => {
    const field = (props: Record<string, unknown>) => props.label === label || props['aria-label'] === label
    const control = find(find(tree as Drawn, field), (props) => typeof props.onChange === 'function')
    ;(control.props.onChange as (event: unknown) => void)({ target: { value } })
  })
  const list = (tree: unknown) => named(tree, 'QueryRows')[0].props as { filters: Filters; clear?: (event: unknown) => void }
  if (clear) steps.push((tree) => list(tree).clear!({ detail: 1 }))
  const { tree } = await settled(() => Activity({ ...p, initialFilters }), steps)
  const { filters, clear: offered } = list(tree)
  return { filters: Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), offered: Boolean(offered) }
}

test('Clear filters undoes what was added in Activity, and keeps the dates and the scope a link opened with', async () => {
  const month = { from: DEMO_MONTH + '-01', through: monthEnd(DEMO_MONTH), order: 'new' }
  const added: Choice[] = [['Search entries', 'nothing like it'], ['Type', 'purchase'], ['Category', 'food']]
  // A month with no entries has no filter to clear.
  assert.deepEqual(await activity(undefined, []), { filters: month, offered: false })
  assert.equal((await activity(undefined, added)).offered, true)
  assert.deepEqual(await activity(undefined, added, true), { filters: month, offered: false })

  const link: Filters = { from: '2026-11-05', through: '2026-12-08', accounts: ['main', 'cash'], category: 'food', linked: 'some-entry' }
  const opening = { ...link, order: 'new' }
  assert.deepEqual(await activity(link, []), { filters: opening, offered: false })
  for (const choices of [added, [['Account', 'card']], [['Category', 'home']]] as Choice[][])
    assert.deepEqual(await activity(link, choices, true), { filters: opening, offered: false })
  // A filter that was taken off stays off.
  const { category: _, ...wider } = opening
  assert.deepEqual(await activity(link, [['Category', ''], ['Search entries', 'x']], true), { filters: wider, offered: false })
})

test('Activity does not search dates in the wrong order', async () => {
  const link = { from: '2026-12-08', through: '2026-11-05' }
  const { tree, html } = await settled(() => Activity({ ...p, initialFilters: link }))
  assert.match(html, /Through must be on or after From\./)
  assert.equal(named(tree, 'QueryRows').length, 0)
})

test('a month journal keeps its own end when Through is blank', async () => {
  const opened: (Filters | undefined)[] = []
  const props: ScreenProps = { ...p, navigate: (_, filters) => opened.push(filters) }
  const through = (value: string) => chosenDates('Through', value)
  const from = (value: string) => chosenDates('From', value)
  const journal = async (steps: ((tree: unknown) => void)[]) => {
    const { tree } = await settled(() => Reports(props), [pressed('Report builder'), ...steps])
    const buttons = [...elements(tree as Drawn)].filter(
      (element) => element.props.children === 'View entries',
    )
    opened.length = 0
    ;(buttons.at(-1)!.props.onClick as () => void)()
    return opened[0]!
  }
  const open = await journal([through('')])
  assert.match(open.from!, /-01$/)
  assert.equal(open.through, monthEnd(open.from!.slice(0, 7)))
  const unstarted = await journal([from('')])
  assert.match(unstarted.from!, /-01$/)
  assert.equal(unstarted.through, monthEnd(unstarted.from!.slice(0, 7)))
  assert.equal((await journal([through('2026-12-10')])).through, '2026-12-10')
})

const scheduled = (await ledger.list<Holding>('holding'))[0]
const unrecorded: Holding = { ...scheduled, id: 'unrecorded', name: 'Unrecorded deposit', next: '2027-01-02', expected: undefined }
const nothing: Holding = { ...scheduled, id: 'nothing', name: 'Nil deposit', next: '2027-01-03', expected: 0 }
const holdingsOnly = withData({ holdings: [unrecorded, nothing], statements: [], subscriptions: [], plans: [] })
const rows = (html: string, list: string) => html.split('<ul class="' + list + '">')[1].split('</ul>')[0].split('</li>')

test('an expected amount that was never entered is not shown as zero', () => {
  assert.deepEqual(
    upcoming(holdingsOnly.data, DEMO_DATE).map((item) => item.amount),
    [undefined, 0],
  )
  for (const [view, list] of [
    [Holdings, 'statement-list'],
    [Overview, 'due-list'],
  ] as const) {
    const [first, second] = rows(renderToStaticMarkup(createElement(view, holdingsOnly)), list)
    assert.match(first, /Unrecorded deposit/)
    assert.match(first, />Not recorded</)
    assert.doesNotMatch(first, /₹/)
    assert.match(second, /Nil deposit/)
    assert.match(second, /₹0\.00/)
  }
})

test('a card with no bill says so, and a paid bill still shows zero', () => {
  const due = (statements: ScreenProps['data']['statements']) =>
    /Latest card statement due<\/small><[^>]+>([^<]*)</.exec(
      renderToStaticMarkup(createElement(Plans, withData({ plans: [display], statements }))),
    )![1]
  assert.equal(due([]), 'No bill yet')
  assert.equal(due(p.data.statements.map((bill) => ({ ...bill, paid: bill.total }))), '₹0.00')
})

test('Reconcile follows the plans, not the institution text', async () => {
  const issuer = display.emiAccount!
  const accounts = p.data.accounts.map((account) =>
    account.id === issuer
      ? { ...account, institution: 'Axis Bank' }
      : account.id === 'main'
        ? { ...account, institution: 'Card EMI desk' }
        : account,
  )
  const asked: string[] = []
  const props: ScreenProps = {
    ...withData({ accounts }),
    open: (request: FormRequest) => request.kind === 'reconcile' && asked.push(request.account!),
  }
  const { tree } = await settled(() => Accounts(props))
  for (const list of named(tree, 'AccountRows'))
    for (const element of elements(redraw(list)))
      if (element.type === 'button' && element.props.children === 'Reconcile') (element.props.onClick as () => void)()
  const expected = accounts.filter((a) => !a.archived && a.kind !== 'person' && a.id !== issuer).map((a) => a.id)
  assert.ok(accounts.some((a) => a.id === issuer && !a.archived))
  assert.deepEqual(asked.toSorted(), expected.toSorted())
  asked.length = 0
  const undone = await settled(() => Accounts({ ...props, data: { ...props.data, plans: [] } }))
  for (const list of named(undone.tree, 'AccountRows'))
    for (const element of elements(redraw(list)))
      if (element.type === 'button' && element.props.children === 'Reconcile') (element.props.onClick as () => void)()
  assert.deepEqual(asked.toSorted(), expected.toSorted(), 'also after its conversion was undone')
})
