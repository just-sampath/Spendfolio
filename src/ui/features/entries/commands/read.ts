import { asks, choice, fieldText, hasFormRowCount, sentValue, textColumn } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'
import type { EntryField } from '../field-contract'
import { emiOffers, entryField, firstPeriodNames, listed } from '../field-contract'
import type { Account, Attachment, ActualBill, CardTerms, Funding, Statement } from '../../../../domain/core/model'
import { must, parseMoney, remainingBill } from '../../../../domain/core/math'
import { MAX_RECEIPT, receiptTypes } from '../../../../data/core/repository'
import { nearClose } from '../../../../data/cards/card-activity'

export const value = (f: SubmittedForm, field: EntryField) => fieldText(f, field).trim()
export const values = (f: SubmittedForm, field: EntryField) => textColumn(f, field)
export const optional = (f: SubmittedForm, k: EntryField) => value(f, k) || undefined
export const amount = (f: SubmittedForm, k: EntryField) => parseMoney(value(f, k))
export const number = (f: SubmittedForm, k: EntryField) => {
  const text = value(f, k)
  const result = Number(text)
  must(text && Number.isFinite(result), 'Complete the numeric field.')
  return result
}
export const tags = (f: SubmittedForm) =>
  value(f, entryField.tags)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
export function readFunding(f: SubmittedForm, fallback?: number): Funding[] {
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
export const amountOrZero = (f: SubmittedForm, k: EntryField) => (value(f, k) ? parseMoney(value(f, k)) : 0)
export const optionalAmount = (f: SubmittedForm, k: EntryField) => (value(f, k) ? parseMoney(value(f, k)) : undefined)
export function readTerms(f: SubmittedForm): CardTerms {
  return {
    offer: choice(f, entryField.offer, emiOffers),
    checkout: amount(f, entryField.checkout),
    payInFull: amount(f, entryField.alternate),
    down: amountOrZero(f, entryField.down),
    booked: amountOrZero(f, entryField.booked),
    aprBps: amount(f, entryField.apr),
    booking: value(f, entryField.booking),
    basis: choice(f, entryField.basis, listed(firstPeriodNames)),
    firstDays: Number(value(f, entryField.firstDays)) || undefined,
    gstBps: amount(f, entryField.gst),
    feeExGst: amountOrZero(f, entryField.feeEx),
    feeTaxOverride: optionalAmount(f, entryField.feeTax),
    offset: amountOrZero(f, entryField.offset),
    offerDate: value(f, entryField.offerDate) || undefined,
  }
}
export function readActual(f: SubmittedForm, day: string): ActualBill {
  const actualAmount = (field: EntryField) => {
    must(f.data.has(field), 'Complete every actual installment component.')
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
/** An invisible older reference must never outrank a different selected entry.
 * A form draws neither box (`offered` is false) when the entry is fixed or there is none to ask for. */
function readEntryReference(
  f: SubmittedForm,
  recent: EntryField,
  older: EntryField,
  fixed?: string,
  offered = !fixed?.trim(),
) {
  // Anything sent without a box must still agree with the fixed entry.
  const sent = offered
    ? [value(f, recent), value(f, older)]
    : [recent, older].flatMap((field) => textColumn(f, field).map((text) => text.trim()))
  const ids = [fixed?.trim(), ...sent].filter(Boolean)
  must(
    ids.every((id) => id === ids[0]),
    'Choose one entry; the references conflict.',
  )
  return ids[0]
}
export const readLinkedPurchase = (f: SubmittedForm, fixed?: string, offered?: boolean) =>
  readEntryReference(f, entryField.purchase, entryField.purchaseId, fixed, offered)
export const readLinkedCredit = (f: SubmittedForm) =>
  readEntryReference(f, entryField.credit, entryField.creditReference)
/** The bills that a credit on this card can be applied to. A form asks about them only when there is one. */
export const openBills = (statements: Statement[], card: string) =>
  statements.filter((s) => s.card === card && remainingBill(s) > 0)
/** The cards among these funding sources that get a box for the next bill. */
export const nextBillCards = (
  data: { accounts: Account[]; statements: Statement[] },
  sources: readonly (string | undefined)[],
  day: string | undefined,
  nextBill: readonly string[] = [],
) =>
  data.accounts.filter(
    (a) =>
      a.kind === 'card' &&
      sources.includes(a.id) &&
      (nextBill.includes(a.id) || Boolean(day && nearClose(a, data.statements, day))),
  )
/** `offered` is whether the card has an open bill, so that the form asks for one. */
export function readStatementCredit(f: SubmittedForm, offered: boolean) {
  const id = offered ? value(f, entryField.creditStatement) : ''
  // The amounts are drawn once a bill is chosen, and stay when it closes, even if no other bill is open.
  must(
    id || ![entryField.creditApplied, entryField.creditMinimum].some((k) => f.drawn.has(k)),
    'Choose the bill for this credit.',
  )
  asks(f, entryField.creditStatement, offered)
  return id
    ? { id, amount: amount(f, entryField.creditApplied), minimum: optionalAmount(f, entryField.creditMinimum) }
    : undefined
}
export async function readReceipt(
  f: SubmittedForm,
  operation: string,
  required = false,
): Promise<Attachment | undefined> {
  const file = sentValue(f, entryField.receipt)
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
