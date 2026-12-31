import { parseMoney, remainingMinimum } from '../../../../domain/math'
import type { Command, Id, Statement } from '../../../../domain/model'
import { asks, checkFormFields, fieldText } from '../../../shared/form-data'
import type { SubmittedForm } from '../../../shared/form-data'
import { entryField } from '../field-contract'

export const deleteCommand = (id: Id, entry: Id, day: string): Command => ({
  id,
  type: 'delete',
  entry,
  day,
  label: 'Delete entry',
})

/** The bill that an entry counts towards. Without one, it comes off its bill. */
export type BillChange = Omit<Extract<Command, { type: 'bill-link' }>, 'id' | 'type' | 'day' | 'label' | 'entry'>
export const billLinkCommand = (id: Id, entry: Id, day: string, change: BillChange): Command => ({
  id,
  type: 'bill-link',
  entry,
  day,
  label: 'Change bill',
  ...change,
})

/** What the credit form applies to `bill`. It asks about the minimum only while the bill has some left to pay. */
export function billCreditChange(form: SubmittedForm, bill: Statement): BillChange {
  checkFormFields(form, [entryField.billAmount, entryField.billMinimum])
  const amount = parseMoney(fieldText(form, entryField.billAmount).trim())
  const minimum = asks(form, entryField.billMinimum, remainingMinimum(bill) > 0)
    ? fieldText(form, entryField.billMinimum).trim()
    : ''
  return { statement: bill.id, amount, ...(minimum ? { minimum: parseMoney(minimum) } : {}) }
}
