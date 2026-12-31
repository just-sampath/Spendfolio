import type { CardComponents, CardTerms, Id, Installment, Plan } from '../core/model'
import { addMonths, allocate, dayInUse, integer, money, must, newId, sum, validDay } from '../core/math'

const Q = 100_000_000_000_000n
const roundDiv = (a: bigint, b: bigint) => (a + b / 2n) / b
export const offerNames: Record<CardTerms['offer'], string> = {
  regular: 'Regular EMI / post-purchase conversion',
  upfront: 'No Cost EMI · upfront merchant discount',
  cashback: 'No Cost EMI · separate cashback',
  zero: 'True 0% interest',
}
export const taxOn = (paise: number, bps: number) => Number(roundDiv(BigInt(paise) * BigInt(bps), 10_000n))
export const expectedRow = (x: Installment): CardComponents => ({
  principal: x.principal,
  interest: x.interest,
  interestGst: x.interestGst ?? 0,
  fee: x.fee,
  feeGst: x.feeGst ?? 0,
  adjustment: 0,
})
/** An account for one plan's unbilled EMI principal. An undone conversion leaves it empty, with no plan that names it. */
export const holdsUnbilled = (account: Id) => account.startsWith('emi:')
/** Whether an unconverted quote offers Cancel. The ledger checks more before it cancels. */
export const offersQuoteCancel = (p: Plan) => !p.emiAccount && !p.closed && !p.offsetNet && !p.offsetPosted
export const billTotal = (x: CardComponents) =>
  sum([x.principal, x.interest, x.interestGst, x.fee, x.feeGst, x.adjustment])
export const financeCost = (x: CardComponents) => billTotal(x) - x.principal

export function validateTerms(t: CardTerms) {
  must(Object.hasOwn(offerNames, t.offer), 'Choose a recognized credit card offer.')
  money(t.checkout)
  money(t.payInFull)
  money(t.down, true)
  money(t.booked, true)
  money(t.feeExGst, true)
  money(t.offset, true)
  must(t.checkout > t.down, 'The down payment must be less than the checkout price.')
  integer(t.aprBps, 15_000)
  integer(t.gstBps, 10_000)
  must(t.aprBps >= 0 && t.gstBps >= 0, 'APR and GST cannot be negative.')
  must(t.offer !== 'zero' || t.aprBps === 0, 'A true 0% offer must have zero interest.')
  must(
    t.offer === 'upfront' || t.offer === 'cashback' || t.offset === 0,
    'Choose an offset-bearing offer to enter an offset.',
  )
  must(t.offset <= t.checkout - t.down, 'The offer offset exceeds the financed checkout value.')
  must(['monthly', '30-day', 'actual-365'].includes(t.basis), 'Choose a supported interest basis.')
  if (t.basis !== 'monthly')
    must(
      Number.isInteger(t.firstDays) && t.firstDays! >= 1 && t.firstDays! <= 180,
      'Enter the lender’s first-period day count (1–180).',
    )
  validDay(t.booking)
  if (t.offerDate) validDay(t.offerDate)
  if (t.feeTaxOverride !== undefined) money(t.feeTaxOverride, true)
}
function rates(t: CardTerms, n: number) {
  return Array.from({ length: n }, (_, i) => {
    if (i === 0 && t.basis !== 'monthly') {
      const denom = t.basis === '30-day' ? 360n : 365n
      return roundDiv(BigInt(t.aprBps) * BigInt(t.firstDays!) * Q, 10_000n * denom)
    }
    return roundDiv(BigInt(t.aprBps) * Q, 120_000n)
  })
}
function pv(payments: bigint[], rs: bigint[]) {
  let curr = 0n
  for (let i = payments.length - 1; i >= 0; i--) curr = roundDiv((curr + payments[i] * Q) * Q, Q + rs[i])
  return curr
}
const split = (total: number, n: number): number[] => {
  const normal = Number(roundDiv(BigInt(total), BigInt(n)))
  return Array.from({ length: n }, (_, i) => (i + 1 === n ? total - normal * (n - 1) : normal))
}
export function estimateCardEmi(terms: CardTerms, count: number, first: string) {
  validateTerms(terms)
  validDay(first)
  must(first >= terms.booking, 'The first due date cannot precede booking.')
  must(Number.isInteger(count) && count >= 1 && count <= 360, 'Choose between 1 and 360 installments.')
  const financed = terms.checkout - terms.down
  const base = split(financed, count)
  must(
    base.every((x) => x > 0),
    'The amount is too small for that many installments.',
  )
  const rs = rates(terms, count)
  const inferred = terms.offer === 'upfront' ? Number(roundDiv(pv(base.map(BigInt), rs), Q)) : financed
  const booked = terms.booked || inferred
  money(booked)
  must(booked <= financed, 'Booked principal exceeds checkout after the down payment.')
  const offset = terms.offer === 'upfront' ? terms.offset || financed - booked : terms.offset
  const normalized = { ...terms, booked, offset }
  must(
    terms.offer !== 'upfront' || booked + offset === financed,
    'Upfront discount plus booked principal must equal the financed checkout amount.',
  )
  const adjustedPayment = Number(
    roundDiv(
      BigInt(booked) * Q,
      pv(
        Array.from({ length: count }, () => 1n),
        rs,
      ),
    ),
  )
  let balance = booked
  const installments: Installment[] = base.map((baseRow, i) => {
    const standard = Number(roundDiv(BigInt(balance) * rs[i], Q))
    const upfront = terms.offer === 'upfront' && terms.booked === 0
    const interest = i === count - 1 && upfront ? baseRow - balance : standard
    const principal = i === count - 1 ? balance : (upfront ? baseRow : adjustedPayment) - interest
    must(
      interest >= 0 && principal >= 0 && principal <= balance,
      'This quotation would amortize negatively or overpay principal; enter the exact lender rows.',
    )
    balance -= principal
    return {
      id: newId(),
      due: addMonths(first, i),
      principal,
      interest,
      interestGst: taxOn(interest, terms.gstBps),
      fee: i === 0 ? terms.feeExGst : 0,
      feeGst: i === 0 ? (terms.feeTaxOverride ?? taxOn(terms.feeExGst, terms.gstBps)) : 0,
      roundingDelta: interest - standard,
      paidPrincipal: 0,
      paidInterest: 0,
      paidFee: 0,
    }
  })
  return { terms: normalized, installments }
}
export function cardQuote(p: Plan) {
  const t = p.cardTerms
  must(t, 'Missing card terms.')
  const present = p.installments.flatMap((i) => (i.actual ? [i.actual] : p.closed ? [] : [expectedRow(i)]))
  if (p.closeBill) present.push(p.closeBill)
  const delayed = sum(p.installments.flatMap((i) => (i.actual?.laterTax ? [i.actual.laterTax.amount] : [])))
  const total = sum([...present.map(billTotal), delayed])
  const billed = sum([
    ...p.installments.flatMap((i) => (i.actual ? [billTotal(i.actual)] : [])),
    p.closeBill ? billTotal(p.closeBill) : 0,
    delayed,
  ])
  const fees = sum([...present.map(financeCost), delayed])
  // Upfront offsets are already in the booked principal. A cashback forecast is
  // shown separately; only the posted offset changes the realized cash estimate.
  const gross = sum([t.down, total])
  const credited = p.offsetNet ?? 0
  return {
    total,
    gross,
    billed,
    fees,
    credited,
    expected: gross - (t.offer === 'cashback' ? t.offset : 0),
    realizedEstimate: gross - credited,
    expectedExtra: gross - (t.offer === 'cashback' ? t.offset : 0) - t.payInFull,
  }
}

/** Actual postings are immutable. Reallocate only unposted principal, retaining the
 * first quoted values for history and flagging fees/interest needing confirmation. */
export function reconcileForecast(p: Plan, day: string, token: string) {
  const t = p.cardTerms
  if (!t || p.closed) return
  const left = t.booked - sum(p.installments.flatMap((r) => (r.actual ? [r.actual.principal] : [])))
  must(left >= 0, 'Actual principal exceeds the original booking.')
  const pending = p.installments.filter((r) => !r.actual)
  if (sum(pending.map((r) => r.principal)) === left) return
  p.staleQuote = true
  if (!pending.length && left) {
    const last = p.installments.at(-1)!.due,
      following = addMonths(
        last,
        1,
        dayInUse(
          last,
          p.installments.map((r) => r.due),
        ),
      ),
      due = following > day ? following : addMonths(day, 1)
    p.installments.push({
      id: 'residual:' + token,
      due,
      principal: left,
      interest: 0,
      fee: 0,
      paidPrincipal: 0,
      paidInterest: 0,
      paidFee: 0,
    })
    return
  }
  if (!pending.length) return
  const weights = pending.map((r) => ({ id: r.id, weight: r.principal }))
  if (!weights.some((r) => r.weight > 0)) for (const w of weights) w.weight = 1
  const parts = allocate(left, weights)
  let outstanding = left
  for (const r of pending) {
    r.prior ??= expectedRow(r)
    r.principal = parts.get(r.id) ?? 0
    if (p.certainty === 'estimated') {
      r.interest = Number(roundDiv(BigInt(outstanding) * BigInt(t.aprBps), 120_000n))
      r.interestGst = taxOn(r.interest, t.gstBps)
    }
    outstanding -= r.principal
  }
}
