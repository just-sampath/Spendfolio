import { fieldText, hasFormRowCount, textColumn } from '../../../shared/form-data'
import type { EntryField } from '../field-contract'
import { entryField } from '../field-contract'
import type { Attachment, ActualBill, CardTerms, Funding } from '../../../../domain/model'
import { must, parseMoney } from '../../../../domain/math'
import { MAX_RECEIPT, receiptTypes } from '../../../../data/repository'

export const value = (f: FormData, field: EntryField) => fieldText(f, field).trim()
export const values = (f: FormData, field: EntryField) => textColumn(f, field)
export const optional = (f: FormData, k: EntryField) => value(f, k) || undefined
export const amount = (f: FormData, k: EntryField) => parseMoney(value(f, k))
export const number = (f: FormData, k: EntryField) => {
  const text = value(f, k)
  const result = Number(text)
  must(text && Number.isFinite(result), 'Complete the numeric field.')
  return result
}
export const tags = (f: FormData) =>
  value(f, entryField.tags)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
export function readFunding(f: FormData, fallback?: number): Funding[] {
  const accounts = values(f, entryField.fundAccount)
  const amounts = values(f, entryField.fundValue)
  must(
    accounts.length > 0 &&
      accounts.length === amounts.length &&
      hasFormRowCount(f, entryField.fundCount, accounts.length),
    'Complete every funding source and amount.',
  )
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
    checkout: amount(f, entryField.checkout),
    payInFull: amount(f, entryField.alternate),
    down: amountOrZero(f, entryField.down),
    booked: amountOrZero(f, entryField.booked),
    aprBps: amount(f, entryField.apr),
    booking: value(f, entryField.booking),
    basis: value(f, entryField.basis) as CardTerms['basis'],
    firstDays: Number(value(f, entryField.firstDays)) || undefined,
    gstBps: amount(f, entryField.gst),
    feeExGst: amountOrZero(f, entryField.feeEx),
    feeTaxOverride: optionalAmount(f, entryField.feeTax),
    offset: amountOrZero(f, entryField.offset),
    offerDate: value(f, entryField.offerDate) || undefined,
  }
}
export function readActual(f: FormData, day: string): ActualBill {
  const actualAmount = (field: EntryField) => {
    must(f.has(field), 'Complete every actual installment component.')
    return amountOrZero(f, field)
  }
  return {
    day,
    principal: actualAmount(entryField.actualPrincipal),
    interest: actualAmount(entryField.actualInterest),
    interestGst: actualAmount(entryField.actualInterestGst),
    fee: actualAmount(entryField.actualFee),
    feeGst: actualAmount(entryField.actualFeeGst),
    adjustment: actualAmount(entryField.actualRounding),
    remaining: optionalAmount(f, entryField.remaining),
    statement: value(f, entryField.actualStatement) || undefined,
  }
}
/** An invisible older reference must never outrank a different selected entry. */
function readEntryReference(f: FormData, recent: EntryField, older: EntryField, fixed?: string) {
  const ids = [fixed?.trim() || undefined, optional(f, recent), optional(f, older)].filter(Boolean)
  must(
    ids.every((id) => id === ids[0]),
    'Choose one entry; the references conflict.',
  )
  return ids[0]
}
export const readLinkedPurchase = (f: FormData, fixed?: string) =>
  readEntryReference(f, entryField.purchase, entryField.purchaseId, fixed)
export const readLinkedCredit = (f: FormData) => readEntryReference(f, entryField.credit, entryField.creditReference)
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
