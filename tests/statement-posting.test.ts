import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewPosting } from '../src/ui/features/statements/commands/posting'
import { validIssuerTerms } from '../src/domain/statement-emi'
import type { ReviewPosting } from '../src/domain/statement-reconciliation'

test('review posting keeps the fields for each kind of statement movement', () => {
  const form = new FormData()
  for (const [field, value] of Object.entries({
    label: 'Shop', time: '09:10', category: 'food', project: 'trip', purchase: 'tea',
    'fund-account-0': 'wallet', 'fund-amount-0': '14.25', points: '100', installment: 'one', remaining: '3.75',
  })) form.set(field, value)
  const meta = { day: '2026-12-01', time: '09:10', label: 'Shop', timeFilled: true }
  const posting = (kind: ReviewPosting['kind']) => reviewPosting(form, {
    kind, availableDate: meta.day, timeFilled: true, paidSources: 1, grouped: true, plan: 'plan',
  })
  assert.deepEqual(posting('purchase'), {...meta, kind: 'purchase', category: 'food', project: 'trip'})
  assert.deepEqual(posting('fees'), {...meta, kind: 'fees'})
  assert.deepEqual(posting('payment'), {...meta, kind: 'payment', funding: [{account: 'wallet', amount: 1425}], purchase: 'tea'})
  assert.deepEqual(posting('refund'), {...meta, kind: 'refund', purchase: 'tea'})
  assert.deepEqual(posting('cashback'), {...meta, kind: 'cashback', purchase: 'tea'})
  assert.deepEqual(posting('reward-credit'), {...meta, kind: 'reward-credit', points: 100})
  assert.deepEqual(posting('emi'), {...meta, kind: 'emi', plan: 'plan', installment: 'one', remaining: 375})
  assert.equal(posting('emi-tax'), undefined)
})

test('issuer terms keep the bounds for installments, interest and tax', () => {
  const terms = {name: 'Shop', booked: 10000, first: 1, months: 360, rateBps: 15000, taxBps: 10000, fee: 0}
  assert.ok(validIssuerTerms(terms))
  for (const change of [{months: 361}, {first: 0}, {first: 2, months: 1}, {months: 1.5}, {rateBps: 15001}, {taxBps: 10001}])
    assert.equal(validIssuerTerms({...terms, ...change}), false)
})
