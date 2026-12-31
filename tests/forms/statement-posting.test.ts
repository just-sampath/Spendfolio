import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewPosting } from '../../src/ui/features/statements/commands/posting'
import { readStatementCycle } from '../../src/ui/features/statements/field-contract'
import { validIssuerTerms } from '../../src/domain/statements/statement-emi'
import type { ReviewPosting } from '../../src/domain/statements/statement-reconciliation'
import { submittedControls } from '../support/rendered-form'

const postingMeta = { day: '2026-12-01', time: '09:10', label: 'Shop', timeFilled: true }
const options = {
  availableDate: postingMeta.day,
  timeFilled: true,
  paidSources: 1,
  hasProjects: true,
  grouped: true,
  plan: 'plan',
}
const picked = (id: string) => ({ claim: { id, shares: [] } })
/** The form draws these fields, and `blank` names others that it draws with nothing in them. */
const form = (fields: Record<string, string>, blank: string[] = []) =>
  submittedControls([
    ...blank.map((name) => [name, null] as const),
    ...Object.entries({ label: postingMeta.label, time: postingMeta.time, 'confirm-post': 'on', ...fields }),
  ])

test('review posting keeps the fields for each kind of statement movement', () => {
  const posting = (kind: ReviewPosting['kind'], fields: Record<string, string> = {}) =>
    reviewPosting(form(fields), {
      ...options,
      kind,
      ...(fields.purchase ? { pickedPurchase: picked(fields.purchase) } : {}),
    })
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
  const submitted = form({ 'fund-account-0': 'wallet' }, ['fund-amount-0', 'purchase'])
  const { data } = submitted
  assert.throws(() => reviewPosting(submitted, payment), /required posting fields/)
  data.set('fund-amount-0', '14.25')
  data.append('fund-account-0', 'another')
  assert.throws(() => reviewPosting(submitted, payment), /do not match/)
  data.set('fund-account-0', 'wallet')
  data.set('fund-amount-1', '5')
  assert.throws(() => reviewPosting(submitted, payment), /do not match/)
})

test('a statement refund preserves zero and requires every distinct share field', () => {
  const refund = {
    ...options,
    kind: 'refund' as const,
    pickedPurchase: { claim: { id: 'tea', shares: [{ person: 'own', amount: 800, refunded: 0, settled: 0 }] } },
  }
  const submitted = form({ purchase: 'tea', own: '0', 'refund-share:own': '8' })
  assert.deepEqual(reviewPosting(submitted, refund), {
    ...postingMeta,
    kind: 'refund',
    purchase: 'tea',
    allocation: { own: 0, shares: [{ person: 'own', amount: 800 }] },
  })
  submitted.data.delete('refund-share:own')
  assert.throws(() => reviewPosting(submitted, refund), /required posting fields/)
})

test('a statement movement is posted only against the purchase that the form showed', () => {
  for (const kind of ['payment', 'refund', 'cashback'] as const) {
    const funding: Record<string, string> =
      kind === 'payment' ? { 'fund-account-0': 'wallet', 'fund-amount-0': '14.25' } : {}
    const post = (purchase: string, shown?: string) =>
      reviewPosting(form({ ...funding, purchase }), {
        ...options,
        kind,
        ...(shown ? { pickedPurchase: picked(shown) } : {}),
      })
    assert.throws(() => post('coffee', 'tea'), /original purchase/)
    assert.throws(() => post('tea'), /original purchase/)
    assert.throws(() => post('', 'tea'), kind === 'refund' ? /required posting fields/ : /original purchase/)
    assert.equal((post('tea', 'tea') as { purchase?: string }).purchase, 'tea')
  }
})

test('a statement movement needs its confirmation drawn and ticked', () => {
  const fees = { ...options, kind: 'fees' as const }
  const submitted = form({})
  submitted.data.delete('confirm-post')
  assert.throws(() => reviewPosting(submitted, fees), /Confirm the movement/)
  const lost = submittedControls([
    ['label', postingMeta.label],
    ['time', postingMeta.time],
  ])
  assert.throws(() => reviewPosting(lost, fees), /missing from this form/)
})

test('a statement EMI distinguishes a missing component from blank or explicit zero', () => {
  const emi = { ...options, kind: 'emi' as const, grouped: false }
  const submitted = form({
    installment: 'one',
    principal: '10.20',
    interest: '2.34',
    interestGst: '0',
    fee: '',
    feeGst: '',
    adjustment: '-0.01',
    remaining: '0',
  })
  assert.deepEqual(reviewPosting(submitted, emi), {
    ...postingMeta,
    kind: 'emi',
    plan: 'plan',
    installment: 'one',
    remaining: 0,
    components: { principal: 1020, interest: 234, interestGst: 0, fee: 0, feeGst: 0, adjustment: -1 },
  })
  submitted.data.delete('feeGst')
  assert.throws(() => reviewPosting(submitted, emi), /installment component/)
})

test('a statement cycle cannot submit an absent or renamed date', () => {
  const submitted = submittedControls([
    ['start', '2026-11-19'],
    ['close', '2026-12-18'],
    ['due', '2027-01-05'],
  ])
  const { data } = submitted
  assert.deepEqual(readStatementCycle(submitted), { start: '2026-11-19', close: '2026-12-18', due: '2027-01-05' })
  data.delete('due')
  assert.throws(() => readStatementCycle(submitted), /billing dates/)
  data.set('deadline', '2027-01-05')
  assert.throws(() => readStatementCycle(submitted), /do not match/)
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

test('the remaining principal of a posted EMI follows the same rules as on its own form', () => {
  const emi = { ...options, kind: 'emi' as const }
  const posted = (remaining: string) => reviewPosting(form({ installment: 'one', remaining }), emi)
  assert.equal((posted('0') as { remaining?: number }).remaining, 0)
  assert.equal('remaining' in posted('  ')!, false)
  assert.throws(() => posted('-0.01'), /remaining principal cannot be negative/)
})
