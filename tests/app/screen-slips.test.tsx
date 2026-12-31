import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import type { Filters } from '../../src/data/core/queries'
import { dateName, monthEnd, trailingSixMonths } from '../../src/domain/core/math'
import type { Holding, Plan } from '../../src/domain/core/model'
import { upcoming } from '../../src/domain/planning/upcoming'
import { Accounts } from '../../src/ui/features/accounts/accounts'
import { Cards, offeredCycle } from '../../src/ui/features/cards/cards'
import { Holdings } from '../../src/ui/features/holdings/holdings'
import { Overview } from '../../src/ui/features/overview/overview'
import { Plans } from '../../src/ui/features/planning/plans'
import { journalRange, Reports } from '../../src/ui/features/reports/reports'
import { ScreenMemory } from '../../src/ui/shared/core/screen-history'
import type { FormRequest, ScreenProps } from '../../src/ui/shared/core/types'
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

const insightTab = (name: string) => (tree: unknown) =>
  (find(tree as Drawn, (props, type) => type === 'button' && props.children === name).props.onClick as () => void)()

const changeReportDate = (index: number, value: string) => (tree: unknown) => {
  const dates = [...elements(tree as Drawn)].filter((element) => element.props.type === 'date')
  ;(dates[index].props.onChange as (event: unknown) => void)({ target: { value } })
}

test('Insights defaults are independent, explicit dates are shared, and clearing them restores each default', async () => {
  const props = { ...p, month: '2026-02' }
  const open = (...steps: ((tree: unknown) => void)[]) => settled(() => Reports(props), steps)
  const report = insightTab('Report builder'), cash = insightTab('Cash flow'), spend = insightTab('Spending')
  const scope = (html: string) => /<div class="insights-scope"><div><p>(.*?)<\/p>/.exec(html)?.[1]
  const end = dateName(monthEnd(DEMO_MONTH), true)
  const one = dateName(DEMO_MONTH + '-01', true) + ' to ' + end
  const six = dateName(trailingSixMonths(DEMO_MONTH)[0] + '-01', true) + ' to ' + end
  const custom = dateName('2026-11-05', true) + ' to ' + dateName('2026-12-08', true)
  assert.equal(scope((await open()).html), one)
  assert.equal(scope((await open(cash)).html), six)
  assert.equal(scope((await open(report)).html), six)
  const edit = [report, changeReportDate(0, '2026-11-05'), changeReportDate(1, '2026-12-08')]
  for (const tab of [cash, spend]) assert.equal(scope((await open(...edit, tab)).html), custom)
  assert.equal(scope((await open(...edit, insightTab('Use default dates'), spend)).html), one)
  const invalid = await open(report, changeReportDate(1, '2026-01-01'), cash)
  assert.match(invalid.html, /Through must be on or after From/)
  assert.match(invalid.html, /<button[^>]*disabled[^>]*>.*Export totals CSV/)
  assert.doesNotMatch(invalid.html, /Monthly cash in and cash out/)
})

test('a month journal keeps its own end when Through is blank', async () => {
  const opened: (Filters | undefined)[] = []
  const props: ScreenProps = { ...p, navigate: (_, filters) => opened.push(filters) }
  const through = (value: string) => (tree: unknown) => {
    const inputs = [...elements(tree as Drawn)].filter((element) => element.props.type === 'date')
    ;(inputs[1].props.onChange as (event: unknown) => void)({ target: { value } })
  }
  const from = (value: string) => (tree: unknown) => {
    const inputs = [...elements(tree as Drawn)].filter((element) => element.props.type === 'date')
    ;(inputs[0].props.onChange as (event: unknown) => void)({ target: { value } })
  }
  const journal = async (steps: ((tree: unknown) => void)[]) => {
    const { tree } = await settled(() => Reports(props), [insightTab('Report builder'), ...steps])
    const buttons = [...elements(tree as Drawn)].filter(
      (element) => String(element.props['aria-label']).startsWith('View all entry types in '),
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
function rows(html: string, list: string) {
  const match = [...html.matchAll(/<ul class="([^"]+)"[^>]*>(.*?)<\/ul>/gs)].find(([, classes]) =>
    classes.split(' ').includes(list),
  )
  assert.ok(match, 'The page renders the ' + list + ' list')
  return match[2].split('</li>')
}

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
