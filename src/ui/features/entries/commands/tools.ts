import { batchField, batchRowFields, checkEditorSubmission, entryField } from '../field-contract'
import type { Account, Command, Entry, SimpleCommand } from '../../../../domain/model'
import { must, parseMoney, validTime } from '../../../../domain/math'
import type { FormBase } from './meta'
import { submittedDate } from './meta'
import { value, optional, amount, readReceipt } from './read'

export function reconcileCommand(f: FormData, base: FormBase, account?: Account): Command {
  const meta = {
    id: base.operation,
    label: base.label,
    day: submittedDate(f),
    time: validTime(value(f, entryField.time)),
    manual: true,
    note: optional(f, entryField.note),
  }
  must(account, 'Choose an account.')
  return { ...meta, type: 'reconcile', account: account.id, reported: amount(f, entryField.reported) }
}
export function batchCommand(f: FormData, base: FormBase, rows: number[]): Command {
  checkEditorSubmission(f, 'batch', undefined, rows.flatMap(batchRowFields))
  const meta = {
    id: base.operation,
    label: base.label,
    day: value(f, entryField.day) || base.day,
    note: optional(f, entryField.note),
  }
  const postings: SimpleCommand[] = rows.map((id, i) => {
    const item = {
      id: base.operation + ':' + i,
      day: value(f, batchField('day', id)),
      time: value(f, batchField('time', id)),
      manual: true,
      label: value(f, batchField('label', id)),
    }
    const amount = parseMoney(value(f, batchField('amount', id))),
      account = value(f, batchField('account', id)),
      kind = value(f, batchField('kind', id))
    must(kind === 'purchase' || kind === 'income' || kind === 'transfer', 'Choose a type for each batch row.')
    if (kind === 'income') return { ...item, type: 'income', amount, account }
    if (kind === 'transfer')
      return { ...item, type: 'transfer', amount, from: account, to: value(f, batchField('to', id)) }
    return {
      ...item,
      type: 'purchase',
      funding: [{ account, amount }],
      category: value(f, batchField('category', id)),
      shares: [],
    }
  })
  return { ...meta, type: 'batch', postings }
}
export async function receiptCommand(f: FormData, base: FormBase, source: Entry) {
  const meta = {
    id: base.operation,
    label: base.label,
    day: value(f, entryField.day) || base.day,
    note: optional(f, entryField.note),
  }
  const attachment = (await readReceipt(f, base.operation, true))!
  const command: Command = {
    ...meta,
    type: 'receipt-add',
    entry: source.id,
    attachment: attachment.id,
    receipt: attachment.id,
  }
  return { command, attachment }
}
