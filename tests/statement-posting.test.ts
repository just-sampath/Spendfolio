import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewPosting } from '../src/ui/features/statements/commands/posting'
import { readStatementCycle } from '../src/ui/features/statements/field-contract'
import { validIssuerTerms } from '../src/domain/statement-emi'
import type { ReviewPosting } from '../src/domain/statement-reconciliation'

const postingMeta = { day: '2026-12-01', time: '09:10', label: 'Shop', timeFilled: true }
const options = { availableDate: postingMeta.day, timeFilled: true, paidSources: 1, grouped: true, plan: 'plan' }
const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ label: postingMeta.label, time: postingMeta.time, ...fields }))
    data.set(key, value)
  return data
}

test('review posting keeps the fields for each kind of statement movement', () => {
  const posting = (kind: ReviewPosting['kind'], fields: Record<string, string> = {}) =>
    reviewPosting(form(fields), { ...options, kind })
  assert.deepEqual(posting('purchase', { category: 'food', project: 'trip' }), {
    ...postingMeta,
    kind: 'purchase',
    category: 'food',
    project: 'trip',
  })
  assert.deepEqual(posting('fees'), { ...postingMeta, kind: 'fees' })
  assert.deepEqual(posting('payment', { 'fund-account-0': 'wallet', 'fund-amount-0': '14.25', purchase: 'tea' }), {
    ...postingMeta,
    kind: 'payment',
    funding: [{ account: 'wallet', amount: 1425 }],
    purchase: 'tea',
  })
  assert.deepEqual(posting('refund', { purchase: 'tea' }), { ...postingMeta, kind: 'refund', purchase: 'tea' })
  assert.deepEqual(posting('cashback', { purchase: 'tea' }), { ...postingMeta, kind: 'cashback', purchase: 'tea' })
  assert.deepEqual(posting('reward-credit', { points: '100' }), {
    ...postingMeta,
    kind: 'reward-credit',
    points: 100,
  })
  assert.deepEqual(posting('emi', { installment: 'one', remaining: '3.75' }), {
    ...postingMeta,
    kind: 'emi',
    plan: 'plan',
    installment: 'one',
    remaining: 375,
  })
  assert.equal(posting('emi-tax'), undefined)
})

test('statement postings reject mismatched payment columns and duplicate fields', () => {
  const payment = { ...options, kind: 'payment' as const }
  const data = form({ 'fund-account-0': 'wallet' })
  assert.throws(() => reviewPosting(data, payment), /required posting fields/)
  data.set('fund-amount-0', '14.25')
  data.append('fund-account-0', 'another')
  assert.throws(() => reviewPosting(data, payment), /do not match/)
  data.set('fund-account-0', 'wallet')
  data.set('fund-amount-1', '5')
  assert.throws(() => reviewPosting(data, payment), /do not match/)
})

test('a statement refund preserves zero and requires every distinct share field', () => {
  const refund = {
    ...options,
    kind: 'refund' as const,
    pickedPurchase: { claim: { shares: [{ person: 'own', amount: 800, refunded: 0, settled: 0 }] } },
  }
  const data = form({ purchase: 'tea', own: '0', 'refund-share:own': '8' })
  assert.deepEqual(reviewPosting(data, refund), {
    ...postingMeta,
    kind: 'refund',
    purchase: 'tea',
    allocation: { own: 0, shares: [{ person: 'own', amount: 800 }] },
  })
  data.delete('refund-share:own')
  assert.throws(() => reviewPosting(data, refund), /required posting fields/)
})

test('a statement EMI distinguishes a missing component from blank or explicit zero', () => {
  const emi = { ...options, kind: 'emi' as const, grouped: false }
  const data = form({
    installment: 'one',
    principal: '10.20',
    interest: '2.34',
    interestGst: '0',
    fee: '',
    feeGst: '',
    adjustment: '-0.01',
    remaining: '0',
  })
  assert.deepEqual(reviewPosting(data, emi), {
    ...postingMeta,
    kind: 'emi',
    plan: 'plan',
    installment: 'one',
    remaining: 0,
    components: { principal: 1020, interest: 234, interestGst: 0, fee: 0, feeGst: 0, adjustment: -1 },
  })
  data.delete('feeGst')
  assert.throws(() => reviewPosting(data, emi), /installment component/)
})

test('a statement cycle cannot submit an absent or renamed date', () => {
  const data = new FormData()
  data.set('start', '2026-11-19')
  data.set('close', '2026-12-18')
  data.set('due', '2027-01-05')
  assert.deepEqual(readStatementCycle(data), { start: '2026-11-19', close: '2026-12-18', due: '2027-01-05' })
  data.delete('due')
  assert.throws(() => readStatementCycle(data), /billing dates/)
  data.set('deadline', '2027-01-05')
  assert.throws(() => readStatementCycle(data), /do not match/)
})

test('issuer terms keep the bounds for installments, interest and tax', () => {
  const terms = { name: 'Shop', booked: 10000, first: 1, months: 360, rateBps: 15000, taxBps: 10000, fee: 0 }
  assert.ok(validIssuerTerms(terms))
  for (const change of [
    { months: 361 },
    { first: 0 },
    { first: 2, months: 1 },
    { months: 1.5 },
    { rateBps: 15001 },
    { taxBps: 10001 },
  ])
    assert.equal(validIssuerTerms({ ...terms, ...change }), false)
})
