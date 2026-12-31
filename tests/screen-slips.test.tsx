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
import { Cards } from '../src/ui/features/cards/cards'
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
