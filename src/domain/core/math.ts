import type { Claim, Day, Id, Installment, Paise, Plan, Rollup, Statement } from './model'
export const LIMIT = 100_000_000_000_000
export class RuleError extends Error {
  override name = 'RuleError'
}
export function must(value: unknown, message: string): asserts value {
  if (!value) throw new RuleError(message)
}
export function integer(value: number, limit = Number.MAX_SAFE_INTEGER): Paise {
  must(Number.isSafeInteger(value) && Math.abs(value) <= limit, 'Amount is out of range.')
  return value
}
export function money(value: number, allowZero = false): Paise {
  integer(value, LIMIT)
  must(allowZero ? value >= 0 : value > 0, 'Enter a positive amount.')
  return value
}
export function sum(values: Iterable<number>): Paise {
  let n = 0
  for (const v of values) n = integer(n + integer(v))
  return n
}
/** An amount as it would be typed, from one copied from the app, which shows a true minus sign before the ₹. */
export const typedAmount = (text: string) =>
  text
    .trim()
    .replace('−', '-')
    .replace(/^(-?)₹\s*/, '$1')
export function parseMoney(text: string): Paise {
  const raw = typedAmount(text)
  if (raw.includes(','))
    must(
      /^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw) || /^-?\d{1,2}(,\d{2})*,\d{3}(\.\d{1,2})?$/.test(raw),
      'Check the comma grouping.',
    )
  const clean = raw.replaceAll(',', '')
  must(/^-?\d{1,13}(\.\d{1,2})?$/.test(clean), 'Enter rupees with up to two decimal places.')
  const [whole, remainder = ''] = clean.replace(/^-/, '').split('.')
  const n = Number(BigInt(whole) * 100n + BigInt(remainder.padEnd(2, '0')))
  return integer(clean.startsWith('-') ? -n : n, LIMIT)
}
export const rupees = (n: Paise) => (n / 100).toFixed(2)
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
})
/** Every amount shows its paise, so two figures always compare at a glance. A negative one is written
 * with a true minus sign, for reading only: files and typed amounts keep the plain hyphen. */
export const fmt = (n: Paise) => inr.format((n + 0) / 100).replace('-', '−')
export const newId = (): Id => crypto.randomUUID()
export const FIRST_DAY = '1900-01-01',
  LAST_DAY = '2199-12-31'
export const FIRST_MONTH = FIRST_DAY.slice(0, 7),
  LAST_MONTH = LAST_DAY.slice(0, 7)
export function dayInRange(date: Day): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < FIRST_DAY || date > LAST_DAY) return false
  const value = new Date(date + 'T12:00:00Z')
  return !Number.isNaN(+value) && value.toISOString().startsWith(date)
}
export function validDay(date: Day) {
  must(dayInRange(date), 'Choose a valid date.')
  return date
}
export const monthInRange = (month: string): boolean =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= FIRST_MONTH && month <= LAST_MONTH
export const addDays = (day: Day, days = 1) =>
  new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000 * days).toISOString().slice(0, 10)
export const isTime = (text: unknown) => typeof text === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(text)
export function validTime(time: string) {
  must(isTime(time), 'Enter a valid local time (HH:mm).')
  return time
}
export function localTime(date = new Date()) {
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
}
export const validMonth = (month: string) => validDay(month + '-01').slice(0, 7)
export function today(date = new Date()): Day {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
export function addMonths(day: Day, by: number, anchor = Number(day.slice(-2))): Day {
  validDay(day)
  const [y, m] = day.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + by, 1))
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(anchor, end))
  return d.toISOString().slice(0, 10)
}
/** Up to six supported months, oldest first, ending with the selected month. */
export function trailingSixMonths(month: string): string[] {
  const latest = validMonth(month)
  const months = [latest]
  while (months.length < 6 && months[0] > FIRST_MONTH) {
    months.unshift(addMonths(months[0] + '-01', -1).slice(0, 7))
  }
  return months
}
/** The day of the month that a schedule keeps. A short month brings a due date
 * forward, so 28 February can stand for the 31st. A date that the known day does
 * not lead to was chosen by hand, and sets the day itself. */
export const dueDay = (due: Day, known?: number): number =>
  known !== undefined && addMonths(due, 0, known) === due ? known : Number(due.slice(-2))
/** The same, for a schedule that never wrote its day down: read from its other dates. */
export function dayInUse(due: Day, schedule: readonly Day[]): number {
  const months = (d: Day) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)),
    first = Number(due.slice(-2))
  const fits = (day: number) => schedule.filter((d) => addMonths(due, months(d) - months(due), day) === d).length
  let best = first
  for (let day = first + 1; day <= 31 && addMonths(due, 0, day) === due; day++) if (fits(day) > fits(best)) best = day
  return best
}
const monthWithYearFormatter = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthWithoutYearFormatter = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
const dateWithYearFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const dateWithoutYearFormatter = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longDateFormatter = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const longDateWithYearFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

export function monthName(month: string, year = true) {
  const formatter = year ? monthWithYearFormatter : monthWithoutYearFormatter
  return formatter.format(new Date(month + '-01T12:00:00Z'))
}
export function dateName(day: Day, withYear = false) {
  const formatter = withYear ? dateWithYearFormatter : dateWithoutYearFormatter
  return formatter.format(new Date(day + 'T12:00:00Z'))
}
/** A date that stands on its own, with its month written out: 22 December 2026. */
export function longDate(day: Day, withYear = false) {
  const formatter = withYear ? longDateWithYearFormatter : longDateFormatter
  return formatter.format(new Date(day + 'T12:00:00Z'))
}
export const monthEnd = (month: string): Day =>
  new Date(+new Date(addMonths(month + '-01', 1) + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10)

export function allocate(total: Paise, parts: { id: Id; weight: Paise }[]): Map<Id, Paise> {
  const weight = sum(parts.map((x) => money(x.weight, true)))
  money(total, true)
  must(weight > 0 || total === 0, 'There is no amount left to allocate.')
  const shares = parts.map((x) => {
    const numerator = BigInt(total) * BigInt(x.weight)
    return { id: x.id, q: weight ? Number(numerator / BigInt(weight)) : 0, r: weight ? numerator % BigInt(weight) : 0n }
  })
  let left = total - sum(shares.map((x) => x.q))
  shares.sort((a, b) => (a.r === b.r ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.r > b.r ? -1 : 1))
  for (const share of shares)
    if (left > 0) {
      share.q++
      left--
    }
  return new Map(shares.map((x) => [x.id, x.q]))
}
export function addRollup(month: string): Rollup {
  return {
    month,
    entries: 0,
    income: 0,
    spend: 0,
    cashback: 0,
    refund: 0,
    cashIn: 0,
    cashOut: 0,
    categories: {},
    days: {},
    accounts: {},
    projects: {},
  }
}
export const principalLeft = (p: Plan) =>
  p.closed || p.cancelled
    ? 0
    : p.cardTerms
      ? Math.max(0, p.cardTerms.booked - sum(p.installments.flatMap((i) => (i.actual ? [i.actual.principal] : []))))
      : sum(p.installments.map((r) => r.principal - r.paidPrincipal))
/** What is left of a purchase, given its plans, to put on another with this card or loan. An issuer EMI takes
 * the amount that was booked: its rows are forecasts, and change when an instalment differs from them. */
export const principalFree = (purchase: Claim, debt: Id, plans: Plan[]) =>
  sum([
    ...purchase.funding.filter((source) => source.account === debt).map((source) => source.amount),
    ...plans
      .filter((plan) => plan.debt === debt && !plan.cancelled)
      .map((plan) => -(plan.cardTerms ? plan.cardTerms.booked : sum(plan.installments.map((row) => row.principal)))),
  ])
export const remainingBill = (s: Statement) => Math.max(0, s.total - s.paid - (s.creditApplied ?? 0))
export const remainingMinimum = (s: Statement) =>
  Math.min(remainingBill(s), Math.max(0, s.minimum - s.paid - (s.minimumCreditApplied ?? 0)))
export const statementDifference = (s: Statement) => s.total - Math.max(0, -s.ledger)
export const roundingAccepted = (s: Statement) =>
  s.rounding &&
  Boolean(s.roundingEntry) &&
  Math.abs(s.roundingDelta ?? 0) > 0 &&
  Math.abs(s.roundingDelta ?? 0) <= 100 &&
  statementDifference(s) === 0
export const installmentDue = (r: Installment) =>
  sum([r.principal - r.paidPrincipal, r.interest - r.paidInterest, r.fee - r.paidFee])
export function estimatedSchedule(
  days: number,
  start: Day,
  principal: Paise,
  interest: Paise,
  fee: Paise,
): Installment[] {
  must(Number.isInteger(days) && days >= 1 && days <= 360, 'Choose between 1 and 360 instalments.')
  money(principal)
  money(interest, true)
  money(fee, true)
  validDay(start)
  const split = (n: number, i: number) => Math.floor(n / days) + (i < n % days ? 1 : 0)
  return Array.from({ length: days }, (_, i) => ({
    id: newId(),
    due: addMonths(start, i),
    principal: split(principal, i),
    interest: split(interest, i),
    fee: split(fee, i),
    paidPrincipal: 0,
    paidInterest: 0,
    paidFee: 0,
  }))
}
export function label(value: string, length = 100) {
  must(typeof value === 'string' && value.trim() && value.length <= length, 'Enter a shorter, non-empty name.')
  return value.trim()
}
export function key(id: Id) {
  must(
    typeof id === 'string' &&
      /^[a-zA-Z0-9_:-]{1,300}$/.test(id) &&
      !['__proto__', 'constructor', 'prototype'].includes(id),
    'Invalid record identifier.',
  )
  return id
}
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']'
  if (x !== null && typeof x === 'object') {
    const obj = x as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(x) ?? 'null'
}
