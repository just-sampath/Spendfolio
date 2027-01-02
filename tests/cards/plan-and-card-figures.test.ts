import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareCardActivity, emptyCardTotals, periodsComparable } from '../../src/domain/cards/card-analytics'
import { offersQuoteCancel } from '../../src/domain/cards/card-emi'
import { earmarkedFor, financeLeft, installmentPaid, offersPlanCancel } from '../../src/domain/planning/loans'
import type { Installment, Plan, Reserve, Statement } from '../../src/domain/core/model'
import { closingCheck } from '../../src/domain/statements/statements'

const row: Installment = {
  id: 'one',
  due: '2027-01-05',
  principal: 100000,
  interest: 1500,
  fee: 250,
  paidPrincipal: 0,
  paidInterest: 0,
  paidFee: 0,
}
const paid: Installment = { ...row, id: 'two', paidPrincipal: 40001, paidInterest: 1500, paidFee: 100 }
const plan: Plan = {
  id: 'plan',
  type: 'plan',
  name: 'Made-up plan',
  debt: 'loan',
  installments: [row, paid],
  certainty: 'exact',
  noCost: false,
  subsidy: 0,
}

test('a schedule adds up what is unpaid, paid and set aside in paise', () => {
  assert.equal(financeLeft(plan), 1750 + 150)
  assert.equal(installmentPaid(row), 0)
  assert.equal(installmentPaid(paid), 41601)
  const reserve = (loanPlan: string | undefined, amount: number) => ({ loanPlan, amount }) as Reserve
  const reserves = [reserve('plan', 20109), reserve('other', 500), reserve(undefined, 700), reserve('plan', 1)]
  assert.equal(earmarkedFor(reserves, 'plan'), 20110)
  assert.equal(earmarkedFor([], 'plan'), 0)
})

test('Cancel is offered for a plan with nothing paid, and for a quote that was not converted', () => {
  const unpaid = { ...plan, installments: [row] }
  assert.equal(offersPlanCancel(unpaid, 'loan'), true)
  assert.equal(offersPlanCancel(plan, 'loan'), false)
  // A card plan has no schedule to update. Only one that names no purchase can stop after a payment while unpaid.
  const fullyPaid = {
    ...plan,
    installments: [
      { ...row, paidPrincipal: row.principal, paidInterest: row.interest, paidFee: row.fee },
    ],
  }
  assert.equal(offersPlanCancel(plan, 'card'), true)
  assert.equal(offersPlanCancel(fullyPaid, 'card'), false)
  assert.equal(offersPlanCancel({ ...plan, purchase: 'phone' }, 'card'), false)
  for (const part of ['paidPrincipal', 'paidInterest', 'paidFee'] as const)
    assert.equal(offersPlanCancel({ ...plan, installments: [{ ...row, [part]: 1 }] }, 'loan'), false)
  assert.equal(offersPlanCancel({ ...unpaid, closed: '2026-12-01' }, 'card'), false)
  assert.equal(offersPlanCancel({ ...unpaid, loanTerms: {} as Plan['loanTerms'] }, 'loan'), false)
  assert.equal(offersQuoteCancel(unpaid), true)
  assert.equal(offersQuoteCancel({ ...unpaid, emiAccount: 'emi' }), false)
  assert.equal(offersQuoteCancel({ ...unpaid, closed: '2026-12-01' }), false)
  assert.equal(offersQuoteCancel({ ...unpaid, offsetNet: 500 }), false)
  assert.equal(offersQuoteCancel({ ...unpaid, offsetPosted: '2026-12-01' }), false)
})

test('the closing check tells a match, one rupee of rounding and a difference apart', () => {
  const bill = { total: 500000, ledger: -500000, rounding: false } as Statement
  const check = (change: Partial<Statement>) => closingCheck({ ...bill, ...change })
  assert.deepEqual(check({}), { status: 'matches', difference: 0 })
  assert.deepEqual(check({ rounding: true, roundingEntry: 'entry', roundingDelta: -40 }), {
    status: 'rounded',
    difference: 0,
  })
  assert.deepEqual(check({ rounding: true, ledger: -499900 }), { status: 'rounding-unposted', difference: 100 })
  assert.deepEqual(check({ rounding: true, ledger: -500100 }), { status: 'rounding-unposted', difference: -100 })
  assert.deepEqual(check({ rounding: true, ledger: -499899 }), { status: 'differs', difference: 101 })
  assert.deepEqual(check({ ledger: -499999 }), { status: 'differs', difference: 1 })
})

test('card periods compare only when the earlier one is known and recorded', () => {
  const window = { start: '2026-11-01', end: '2026-11-30' }
  const booked = { ...window, through: '2026-11-30' }
  assert.equal(periodsComparable('calendar', { previous: [booked], pairs: [] }), true)
  assert.equal(periodsComparable('calendar', { previous: [window], pairs: [] }), false)
  assert.equal(periodsComparable('calendar', { previous: [], pairs: [] }), false)
  const pair = { card: 'card', current: booked, previous: booked }
  assert.equal(periodsComparable('billing', { previous: [booked], pairs: [pair] }), true)
  assert.equal(periodsComparable('billing', { previous: [booked], pairs: [pair, { card: 'two' }] }), false)
  assert.equal(periodsComparable('billing', { previous: [], pairs: [] }), false)
  const activity = (ownSpend: number, records: number) => ({
    totals: { ...emptyCardTotals(), ownSpend },
    counts: { postings: records, reconciled: 0, matched: 0, ledger: records, records },
  })
  const now = activity(12345, 2),
    before = activity(20000, 1)
  assert.deepEqual(compareCardActivity(now, before, true), { prior: before, difference: -7655 })
  assert.deepEqual(compareCardActivity(now, before, false), { prior: undefined, difference: undefined })
  assert.deepEqual(compareCardActivity(now, activity(0, 0), true), { prior: undefined, difference: undefined })
  assert.deepEqual(compareCardActivity(activity(0, 0), before, true), { prior: before, difference: undefined })
})
