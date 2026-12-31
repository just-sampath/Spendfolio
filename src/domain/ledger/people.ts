import { liquidKinds } from '../core/model'
import { money } from '../core/math'
import type { CommandOf, Write, Planned } from './write'
import { add } from './write'
import { addObligation, settle } from './debts'

export async function planPersonMovement(
  write: Write,
  command: CommandOf<'borrow' | 'lend' | 'settle-in' | 'settle-out'>,
): Planned {
  const p = await write.account(command.person, ['person'])
  await write.account(command.account, liquidKinds)
  const n = money(command.amount)
  const incoming = command.type === 'settle-in' || command.type === 'borrow'
  const e = write.record(command.type, n)
  e.person = p.id
  if (command.type === 'settle-in' || command.type === 'settle-out')
    await settle(write, p.id, n, incoming, command.obligation, command.purchase, e)
  else
    await addObligation(write, {
      type: 'obligation',
      id: 'obligation:' + command.id,
      person: p.id,
      source: command.id,
      day: command.day,
      label: command.label,
      kind: command.type,
      original: incoming ? -n : n,
      remaining: incoming ? -n : n,
    })
  add(e, command.account, incoming ? n : -n)
  add(e, p.id, incoming ? -n : n)
}
