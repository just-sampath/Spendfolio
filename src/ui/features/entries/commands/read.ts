import type { Attachment, ActualBill, CardTerms, Funding } from '../../../../domain/model'
import { must, parseMoney } from '../../../../domain/math'
import { MAX_RECEIPT, receiptTypes } from '../../../../data/repository'

export const value = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
export const optional = (f: FormData, k: string) => value(f, k) || undefined
export const amount = (f: FormData, k: string) => parseMoney(value(f, k))
export const number = (f: FormData, k: string) => Number(value(f, k))
export const tags = (f: FormData) =>
  value(f, 'tags')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
export function readFunding(f: FormData, fallback?: number): Funding[] {
  const values = f.getAll('fund-value').map((o) => String(o).trim())
  return f
    .getAll('fund-account')
    .map((a, i) => ({ account: String(a), amount: values[i] ? parseMoney(values[i]) : (fallback ?? 0) }))
}
export const amountOrZero = (f: FormData, k: string) => (value(f, k) ? parseMoney(value(f, k)) : 0)
export const optionalAmount = (f: FormData, k: string) => (value(f, k) ? parseMoney(value(f, k)) : undefined)
export function readTerms(f: FormData): CardTerms {
  return {
    offer: value(f, 'offer') as CardTerms['offer'],
    checkout: amountOrZero(f, 'checkout'),
    payInFull: amountOrZero(f, 'alternate'),
    down: amountOrZero(f, 'down'),
    booked: amountOrZero(f, 'booked'),
    aprBps: amountOrZero(f, 'apr'),
    booking: value(f, 'booking'),
    basis: value(f, 'basis') as CardTerms['basis'],
    firstDays: Number(value(f, 'first-days')) || undefined,
    gstBps: amountOrZero(f, 'gst'),
    feeExGst: amountOrZero(f, 'fee-ex'),
    feeTaxOverride: optionalAmount(f, 'fee-tax'),
    offset: amountOrZero(f, 'offset'),
    offerDate: value(f, 'offer-date') || undefined,
  }
}
export function readActual(f: FormData, day: string): ActualBill {
  return {
    day,
    principal: amountOrZero(f, 'actual-principal'),
    interest: amountOrZero(f, 'actual-interest'),
    interestGst: amountOrZero(f, 'actual-interest-gst'),
    fee: amountOrZero(f, 'actual-fee'),
    feeGst: amountOrZero(f, 'actual-fee-gst'),
    adjustment: amountOrZero(f, 'actual-rounding'),
    remaining: optionalAmount(f, 'remaining'),
    statement: value(f, 'actual-statement') || undefined,
  }
}
export function readStatementCredit(f: FormData) {
  const id = value(f, 'credit-statement')
  return id ? { id, amount: amount(f, 'credit-applied'), minimum: optionalAmount(f, 'credit-minimum') } : undefined
}
export async function readReceipt(f: FormData, operation: string, required = false): Promise<Attachment | undefined> {
  const file = f.get('receipt')
  if (!required && (!(file instanceof File) || !file.size)) return
  must(
    file instanceof File && file.size && receiptTypes.includes(file.type) && file.size <= MAX_RECEIPT,
    'Choose a JPEG, PNG, WebP or PDF receipt under 5 MiB.',
  )
  return {
    id: 'receipt:' + operation,
    name: file.name,
    mime: file.type,
    bytes: new Uint8Array(await file.arrayBuffer()),
  }
}
