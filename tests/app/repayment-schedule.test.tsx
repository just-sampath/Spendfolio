import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { billTotal } from '../../src/domain/cards/card-emi'
import { fmt, sum } from '../../src/domain/core/math'
import { Plans } from '../../src/ui/features/planning/plans'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { screen } from '../support/entry-steps'

test('a later GST charge is not represented as paid when its original instalment bill was paid', async () => {
  const ledger = await demoBook()
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const plan = data.plans.find((p) => p.id === 'display-emi')!
  const item = plan.installments.find((row) => row.actual)!
  const actual = item.actual!
  const original = data.statements.find((bill) => bill.id === actual.statement)!
  const laterTax = { entry: 'synthetic-tax', day: actual.day, amount: 18_00 }
  const posted = billTotal(actual)
  const props = screen(ledger, {
    ...data,
    plans: [{ ...plan, installments: plan.installments.map((row) =>
      row.id === item.id ? { ...row, actual: { ...actual, laterTax } } : row,
    ) }],
    statements: [
      { ...original, id: 'later-bill', start: '2026-12-20', close: '2027-01-19', due: '2027-02-07', paid: 0, creditApplied: 0, total: laterTax.amount },
      { ...original, paid: original.total, creditApplied: 0 },
    ],
  }, await ledger.adapter.revision())
  const html = renderToStaticMarkup(createElement(Plans, props))
  const summary = html.split('<details class="repayment-disclosure">')[1].split('</summary>')[0]
  const desktop = html.split('class="repayment-columns"')[1].split('</table>')[0]
  for (const view of [summary, desktop]) {
    assert.ok(view.includes(fmt(posted)), 'original billed amount')
    assert.ok(view.includes('Original bill paid'), 'paid status qualifies the original bill')
    assert.ok(view.includes('GST on later bill'))
    assert.ok(view.includes(fmt(laterTax.amount)), 'separate GST amount')
    assert.ok(!view.includes(fmt(sum([posted, laterTax.amount]))), 'no combined amount under paid status')
  }
})
