import type { Account, Command, Entry, SimpleCommand } from '../../../../domain/model'
import { must, parseMoney } from '../../../../domain/math'
import type { FormBase } from './meta'
import { value, optional, amount, readReceipt } from './read'

export function reconcileCommand(f: FormData, base: FormBase, account?: Account): Command {
  const meta = {
    id: base.operation,
    label: base.label,
    day: value(f, 'day') || base.day,
    time: value(f, 'time'),
    manual: true,
    note: optional(f, 'note'),
  }
  must(account, 'Choose an account.')
  return { ...meta, type: 'reconcile', account: account.id, reported: amount(f, 'reported') }
}
export function batchCommand(f: FormData, base: FormBase, rows: number[]): Command {
  const meta = { id: base.operation, label: base.label, day: value(f, 'day') || base.day, note: optional(f, 'note') }
  const postings: SimpleCommand[] = rows.map((id, i) => {
    const item = {
      id: base.operation + ':' + i,
      day: value(f, 'day-' + id),
      time: value(f, 'time-' + id),
      manual: true,
      label: value(f, 'label-' + id),
    }
    const amount = parseMoney(value(f, 'amount-' + id)),
      account = value(f, 'account-' + id),
      kind = value(f, 'kind-' + id)
    if (kind === 'income') return { ...item, type: 'income', amount, account }
    if (kind === 'transfer') return { ...item, type: 'transfer', amount, from: account, to: value(f, 'to-' + id) }
    return {
      ...item,
      type: 'purchase',
      funding: [{ account, amount }],
      category: value(f, 'category-' + id),
      shares: [],
    }
  })
  return { ...meta, type: 'batch', postings }
}
export async function receiptCommand(f: FormData, base: FormBase, source: Entry) {
  const meta = { id: base.operation, label: base.label, day: value(f, 'day') || base.day, note: optional(f, 'note') }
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
