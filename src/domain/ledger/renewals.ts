import type { Entry, Id, Subscription, Deletion, Holding, Day } from '../core/model'
import { addMonths, dueDay, must } from '../core/math'
import type { Write } from './write'

const cadenceMonths = { monthly: 1, quarterly: 3, yearly: 12 }
const monthsBetween = (d: Subscription | Holding) => (d.cadence && d.cadence !== 'once' ? cadenceMonths[d.cadence] : 0)
/** Write down the day a schedule keeps, once its next date no longer shows it. */
const keepDay = (d: Subscription | Holding, day: number) => {
  if (d.anchorDay !== undefined || (d.next && dueDay(d.next) !== day)) d.anchorDay = day
}
/** The due date that follows one, on the schedule's own rhythm. */
const dueAfter = (d: Subscription | Holding, due: Day): Day | undefined =>
  monthsBetween(d) ? addMonths(due, monthsBetween(d), dueDay(due, d.anchorDay)) : undefined
/** The date that becomes due again when this renewal or premium is taken back.
 * Undefined when it paid no due date, or a later one was recorded since, so the
 * schedule stays as it is. */
export function renewalDue(paid: Entry, d: Subscription | Holding): Day | undefined {
  const occurrence = paid.occurrence
  if (!occurrence || d.lastPaid !== paid.day) return undefined
  return d.next === (occurrence.next ?? dueAfter(d, occurrence.due)) ? occurrence.due : undefined
}
/** Taking back the latest renewal makes that date due again. An older one leaves
 * the schedule where it is. */
export const rewindRenewal = async (write: Write, original: Entry, reversal: Entry) => {
  const d = await requireRecurring(write, original.linked!),
    due = renewalDue(original, d)
  if (!due) return
  const day = dueDay(due, d.anchorDay)
  d.next = due
  keepDay(d, day)
  d.lastPaid = original.occurrence?.lastPaid
  write.put(d)
  reversal.occurrence = { due, ...(original.occurrence?.lastPaid ? { lastPaid: original.occurrence.lastPaid } : {}) }
}
/** Mark one due date as paid and move the schedule on. A date that is not the
 * pending one was paid out of turn, so the schedule stays where it is. */
export const payDue = async (
  write: Write,
  d: Subscription | Holding,
  due: Day | undefined,
): Promise<Entry['occurrence']> => {
  if (!due || d.next !== due) return write.was?.occurrence ?? (due ? { due, next: dueAfter(d, due) } : undefined)
  const paid = { due, lastPaid: d.lastPaid, next: write.was?.occurrence?.next ?? dueAfter(d, due) }
  const day = dueDay(due, d.anchorDay)
  d.next = paid.next as Day
  keepDay(d, day)
  d.lastPaid = write.command.day
  // A later date restored before this one counts as soon as the gap closes.
  const restored = await Promise.all(
    (await write.reader.list<Deletion>('deletion')).flatMap((x) =>
      x.restored ? [write.reader.entry(x.restored)] : [],
    ),
  )
  const later = restored
    .flatMap((x) => (x && !x.voided && x.linked === d.id && x.occurrence ? [{ day: x.day, ...x.occurrence }] : []))
    .sort((a, b) => a.due.localeCompare(b.due))
  for (const x of later)
    if (x.due === d.next) {
      d.next = (x.next ?? dueAfter(d, x.due)) as Day
      d.lastPaid = x.day
    }
  write.put(d)
  return paid
}
export const requireRecurring = async (write: Write, id: Id) => {
  const d = await write.reading<Subscription | Holding>(id)
  must(d?.type === 'subscription' || d?.type === 'holding', 'The linked schedule is no longer available.')
  return d
}
