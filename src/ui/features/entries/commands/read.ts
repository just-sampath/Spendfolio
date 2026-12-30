import { fieldText, textColumn } from '../../../shared/form-data'
import type { EntryField } from '../field-contract'
import { entryField } from '../field-contract'
import type { Attachment, ActualBill, CardTerms, Funding } from '../../../../domain/model'
import { must, parseMoney } from '../../../../domain/math'
import { MAX_RECEIPT, receiptTypes } from '../../../../data/repository'

export const value = (f: FormData, field: EntryField) => fieldText(f, field).trim()
export const values = (f: FormData, field: EntryField) => textColumn(f, field)
export const optional = (f: FormData, k: EntryField) => value(f, k) || undefined
export const amount = (f: FormData, k: EntryField) => parseMoney(value(f, k))
export const number = (f: FormData, k: EntryField) => Number(value(f, k))
export const tags = (f: FormData) =>
  value(f, entryField.tags)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
export function readFunding(f: FormData, fallback?: number): Funding[] {
  const accounts = values(f, entryField.fundAccount)
  const amounts = values(f, entryField.fundValue)
  must(accounts.length > 0 && accounts.length === amounts.length, 'Complete every funding source and amount.')
  return accounts.map((account, index) => {
    must(account, 'Choose an account for every funding source.')
    const entered = amounts[index].trim()
    // A single expense source has a deliberately blank hidden amount.
    const amount = !entered && accounts.length === 1 && fallback !== undefined ? fallback : parseMoney(entered)
    return { account, amount }
  })
}
export const amountOrZero = (f: FormData, k: EntryField) => (value(f, k) ? parseMoney(value(f, k)) : 0)
export const optionalAmount = (f: FormData, k: EntryField) => (value(f, k) ? parseMoney(value(f, k)) : undefined)
export function readTerms(f: FormData): CardTerms {
  return {
    offer: value(f, entryField.offer) as CardTerms['offer'],
    checkout: amountOrZero(f, entryField.checkout),
    payInFull: amountOrZero(f, entryField.alternate),
    down: amountOrZero(f, entryField.down),
    booked: amountOrZero(f, entryField.booked),
    aprBps: amountOrZero(f, entryField.apr),
    booking: value(f, entryField.booking),
    basis: value(f, entryField.basis) as CardTerms['basis'],
    firstDays: Number(value(f, entryField.firstDays)) || undefined,
    gstBps: amountOrZero(f, entryField.gst),
    feeExGst: amountOrZero(f, entryField.feeEx),
    feeTaxOverride: optionalAmount(f, entryField.feeTax),
    offset: amountOrZero(f, entryField.offset),
    offerDate: value(f, entryField.offerDate) || undefined,
  }
}
export function readActual(f: FormData, day: string): ActualBill {
  return {
    day,
    principal: amountOrZero(f, entryField.actualPrincipal),
    interest: amountOrZero(f, entryField.actualInterest),
    interestGst: amountOrZero(f, entryField.actualInterestGst),
    fee: amountOrZero(f, entryField.actualFee),
    feeGst: amountOrZero(f, entryField.actualFeeGst),
    adjustment: amountOrZero(f, entryField.actualRounding),
    remaining: optionalAmount(f, entryField.remaining),
    statement: value(f, entryField.actualStatement) || undefined,
  }
}
export function readStatementCredit(f: FormData) {
  const id = value(f, entryField.creditStatement)
  must(
    id || (!value(f, entryField.creditApplied) && !value(f, entryField.creditMinimum)),
    'Choose the bill for this credit.',
  )
  return id
    ? { id, amount: amount(f, entryField.creditApplied), minimum: optionalAmount(f, entryField.creditMinimum) }
    : undefined
}
export async function readReceipt(f: FormData, operation: string, required = false): Promise<Attachment | undefined> {
  const file = f.get(entryField.receipt)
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
