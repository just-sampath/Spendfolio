import type { Account, Day, Id, Installment, LoanTerms, Plan, Reserve } from '../core/model'
import { addMonths, dayInUse, dueDay, money, must, sum, validDay, installmentDue } from '../core/math'

/** Monthly reducing-balance estimate; actual lender interest/fees remain manually recorded. */
export function monthlyInterest(principal: number, aprBps: number) {
  money(principal, true)
  must(Number.isInteger(aprBps) && aprBps >= 0 && aprBps <= 10000, 'Enter an annual rate from 0 to 100%.')
  return Number((BigInt(principal) * BigInt(aprBps) + 60000n) / 120000n)
}
export function loanForecast(principal: number, terms: LoanTerms, id: string): Installment[] {
  money(principal, true)
  money(terms.emi, true)
  validDay(terms.effective)
  const asOf = validDay(terms.asOf ?? terms.effective)
  must(
    asOf >= terms.effective && validDay(terms.first) > asOf,
    'The next estimated due must follow the forecast date and rate effective date.',
  )
  must(Number.isInteger(terms.months) && terms.months >= 1 && terms.months <= 360, 'Choose 1–360 remaining months.')
  must(terms.mode === 'tenure' || terms.mode === 'emi', 'Choose whether to preserve the EMI or remaining term.')
  monthlyInterest(principal, terms.aprBps)
  if (!principal) return []
  // Find the smallest whole-paise EMI which repays in the requested number of monthly periods.
  const completes = (emi: number) => {
    let left = principal
    for (let i = 0; i < terms.months && left > 0; i++) {
      const part = emi - monthlyInterest(left, terms.aprBps)
      if (part <= 0) return false
      left = Math.max(0, left - part)
    }
    return left === 0
  }
  let emi = terms.emi
  if (terms.mode === 'emi') {
    let lo = 1,
      hi = sum([principal, monthlyInterest(principal, terms.aprBps)])
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (completes(mid)) hi = mid
      else lo = mid + 1
    }
    emi = lo
  }
  money(emi)
  let left = principal
  const rows: Installment[] = [],
    anchor = dueDay(terms.first, terms.anchorDay)
  for (let i = 0; i < 360 && left > 0; i++) {
    const interest = monthlyInterest(left, terms.aprBps),
      part = Math.min(left, emi - interest)
    must(part > 0, 'The payment does not cover estimated monthly interest. Increase the EMI.')
    rows.push({
      id: id + ':forecast:' + i,
      due: addMonths(terms.first, i, anchor),
      principal: part,
      interest,
      fee: 0,
      paidPrincipal: 0,
      paidInterest: 0,
      paidFee: 0,
    })
    left -= part
  }
  must(!left, 'The estimate cannot repay within 360 months. Increase the EMI.')
  return rows
}
/** Interest and fees that the schedule still shows as unpaid. */
export const financeLeft = (p: Plan) => sum(p.installments.map((i) => i.interest + i.fee - i.paidInterest - i.paidFee))
export const installmentPaid = (row: Installment) => sum([row.paidPrincipal, row.paidInterest, row.paidFee])
export const earmarkedFor = (reserves: readonly Reserve[], plan: Id) =>
  sum(reserves.filter((r) => r.loanPlan === plan).map((r) => r.amount))
/** A card plan that names no purchase has no schedule to update, so what is left of it can be cancelled after
 * a payment. The payments stay as they are. */
export const cancelsAfterPayment = (p: Plan, debt: Account['kind'] | undefined) =>
  debt === 'card' && !p.purchase && !p.cardTerms && p.installments.some((i) => installmentDue(i) > 0)
export const planPaid = (p: Plan) => p.installments.some((i) => i.paidPrincipal || i.paidInterest || i.paidFee)
/** Whether a repayment plan offers Cancel. The ledger checks more before it cancels. */
export const offersPlanCancel = (p: Plan, debt: Account['kind'] | undefined) =>
  !p.loanTerms && !p.closed && (!planPaid(p) || cancelsAfterPayment(p, debt))
export const paidRows = (p: Plan) =>
  p.installments
    .filter((i) => i.paidPrincipal || i.paidInterest || i.paidFee)
    .map((i) => ({ ...i, principal: i.paidPrincipal, interest: i.paidInterest, fee: i.paidFee }))
export const remainingMonths = (p: Plan, from: string) =>
  Math.max(1, p.installments.filter((i) => installmentDue(i) > 0 && i.due >= from).length)
const pending = (p: Plan) =>
  p.installments
    .filter((i) => installmentDue(i) > 0)
    .map((i) => i.due)
    .sort()
/** The day of the month that a forecast from this date keeps. A date that is on the
 * schedule, or follows its end, keeps the schedule's day. Any other was chosen. */
export function loanDueDay(p: Plan, first: Day): number {
  const dues = pending(p),
    last = dues.at(-1),
    planned = dues.includes(first) ? first : last && first > last ? last : undefined
  if (!planned) return dueDay(first)
  const known = p.loanTerms?.anchorDay
  return dueDay(first, known !== undefined && dueDay(planned, known) === known ? known : dayInUse(planned, dues))
}
/** The first due date after a day, going on past the last one still planned. */
export function nextLoanDue(p: Plan, after: Day): Day {
  const dues = pending(p),
    planned = dues.find((d) => d > after)
  if (planned) return planned
  const last = dues.at(-1)
  if (!last) return addMonths(after, 1)
  const day = loanDueDay(p, last)
  let months = 1
  while (addMonths(last, months, day) <= after) months++
  return addMonths(last, months, day)
}
/** What a payment made before this instalment is due looks like. A payment towards
 * principal alone is extra, and one of the instalment's size with interest in it is
 * the instalment. Anything else only the person can tell. */
export function loanPaymentGuess(
  row: Installment,
  principal: number,
  interest: number,
): 'instalment' | 'extra' | undefined {
  const owed = row.interest - row.paidInterest,
    due = installmentDue(row)
  if (principal > 0 && !interest && owed > 0) return 'extra'
  return interest > 0 && Math.abs(principal + interest - due) * 50 <= due ? 'instalment' : undefined
}
export const loanReserveId = (plan: string, account: string) => 'loan-reserve:' + plan + ':' + account
export function reviseLoan(p: Plan, terms: LoanTerms, principal: number, id: string) {
  const history = paidRows(p)
  const forecast = loanForecast(principal, terms, id)
  p.loanTerms = {
    ...terms,
    emi:
      terms.mode === 'tenure'
        ? terms.emi
        : forecast.length
          ? sum([forecast[0].principal, forecast[0].interest])
          : terms.emi,
    months: Math.max(1, forecast.length),
  }
  p.installments = [...history, ...forecast]
  p.certainty = 'estimated'
  // Bound encrypted record size even for a 30 year mortgage and recurring extra payments.
  must(p.installments.length <= 1000, 'This repayment schedule is too long.')
}
