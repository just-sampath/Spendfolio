import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../src/data/demo'
import type { Filters } from '../src/data/queries'
import { monthEnd } from '../src/domain/math'
import type { Holding, Plan } from '../src/domain/model'
import { upcoming } from '../src/domain/upcoming'
import { Accounts } from '../src/ui/features/accounts/accounts'
import { Cards, offeredCycle } from '../src/ui/features/cards/cards'
import { Holdings } from '../src/ui/features/holdings/holdings'
import { Overview } from '../src/ui/features/overview/overview'
import { Plans } from '../src/ui/features/planning/plans'
import { Reports } from '../src/ui/features/reports/reports'
import { ScreenMemory } from '../src/ui/shared/screen-history'
import type { FormRequest, ScreenProps } from '../src/ui/shared/types'
import { loadWorkspace } from '../src/ui/shell/load-workspace'
import { screen } from './support/entry-steps'
import { elements, find, settled } from './support/open-form'
import type { Component, Drawn } from './support/open-form'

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
