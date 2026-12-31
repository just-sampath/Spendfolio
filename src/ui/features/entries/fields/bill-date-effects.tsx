import { ChevronRight } from 'lucide-react'
import type { Entry, Statement } from '../../../../domain/core/model'
import { offBill } from '../../../../data/cards/card-activity'
import { entryNow } from '../../../../data/core/queries'
import { dateName, fmt, remainingBill } from '../../../../domain/core/math'
import { canPostNextCycle, isPayment } from '../../../../domain/statements/statements'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import type { ScreenProps } from '../../../shared/core/types'
import { Button } from '../../../shared/components/button'

/** Payments made on the day a bill closed count only once confirmed. */
export function ClosingDayPayments({
  ledger,
  rev,
  inspect,
  bill,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'inspect'> & { bill: Statement }) {
  const read = useRead(
    remainingBill(bill) > 0 ? JSON.stringify([bill.id, bill.card, bill.close]) : undefined,
    rev,
    async () => {
      const entries = await ledger.movements(bill.card, bill.close, bill.close)
      return entries.filter(
        (entry) =>
          entry.kind !== 'reversal' &&
          !entry.voided &&
          isPayment(entry) &&
          !entry.statementAllocations?.some((allocation) => allocation.id === bill.id),
      )
    },
  )
  if (read.loading || read.error) return <ReadNotice read={read} loading="Reading closing-day payments…" />
  const found = read.value ?? []
  if (!found.length) return null
  return (
    <div className="notice closing-payments">
      <ReadNotice read={read} updating="Updating closing-day payments…" />
      <p>
        {found.length === 1 ? 'A payment' : 'These payments'} on the closing day {found.length === 1 ? 'is' : 'are'} not
        counted towards this bill yet.
      </p>
      {found.map((e) => (
        <Button key={e.id} tone="text" onClick={() => inspect(e)}>
          {e.label} ({fmt(e.amount)}) <ChevronRight size={14} />
        </Button>
      ))}
    </div>
  )
}
const EntryLinks = ({ inspect, entries }: { inspect: ScreenProps['inspect']; entries: Entry[] }) =>
  entries.map((e) => (
    <Button key={e.id} tone="text" onClick={() => inspect(e)}>
      {e.label} ({fmt(e.amount)} on {dateName(e.day)}) <ChevronRight size={14} />
    </Button>
  ))
/** Payments and credits that a changed closing date took off this bill. */
export function ReleasedFromBill({
  ledger,
  rev,
  inspect,
  bill,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'inspect'> & { bill: Statement }) {
  const ids = (bill.released ?? []).map((record) => record.entry)
  const read = useRead(
    ids.length && remainingBill(bill) > 0 ? JSON.stringify([bill.id, bill.close, ids]) : undefined,
    rev,
    async () => {
      const entries = await Promise.all(ids.map((id) => entryNow(ledger, id)))
      return entries.flatMap((entry) =>
        entry &&
        !entry.voided &&
        !entry.statementCredit &&
        !canPostNextCycle(entry.kind) &&
        !(isPayment(entry) && entry.day > bill.close)
          ? [entry]
          : [],
      )
    },
  )
  if (read.loading || read.error)
    return (
      <div className="wide">
        <ReadNotice read={read} loading="Reading entries taken off this bill…" />
      </div>
    )
  const found = read.value ?? []
  if (!found.length) return null
  const inside = found.filter((e) => e.day < bill.close),
    left = found.filter((e) => e.day >= bill.close)
  return (
    <div className="notice wide closing-payments">
      <ReadNotice read={read} updating="Updating entries taken off this bill…" />
      {inside.length > 0 && (
        <>
          <p>
            {inside.length === 1 ? 'This' : 'These'} came off the bill when its dates changed. With the closing date of{' '}
            {dateName(bill.close, true)}, the bank’s total should already include {inside.length === 1 ? 'it' : 'them'}.
            If that date is wrong, correct it and {inside.length === 1 ? 'it counts' : 'they count'} again.
          </p>
          <EntryLinks inspect={inspect} entries={inside} />
        </>
      )}
      {left.length > 0 && (
        <>
          <p>
            {left.length === 1 ? 'This' : 'These'} came off the bill when it was changed. Open{' '}
            {left.length === 1 ? 'it' : 'each one'} to count it towards the bill again.
          </p>
          <EntryLinks inspect={inspect} entries={left} />
        </>
      )}
    </div>
  )
}
/** Before a changed closing date is saved: what will no longer count towards the bill. */
export function ClosingDateEffect({
  ledger,
  rev,
  bill,
  closing,
}: Pick<ScreenProps, 'ledger' | 'rev'> & { bill: Statement; closing: string }) {
  const read = useRead(
    closing > bill.close ? JSON.stringify([bill.id, bill.card, bill.close, closing]) : undefined,
    rev,
    async () => {
      const entries = await ledger.movements(bill.card, bill.close, closing)
      return entries.filter((entry) => !entry.voided && offBill(entry, bill, closing))
    },
  )
  if (read.loading || read.error)
    return (
      <div className="wide">
        <ReadNotice read={read} loading="Reading the effect of this closing date…" />
      </div>
    )
  const found = read.value ?? []
  if (!found.length) return null
  return (
    <div className="notice wide closing-payments" role="status">
      <ReadNotice read={read} updating="Updating the effect of this closing date…" />
      <p>
        With this closing date, {found.length === 1 ? 'this no longer counts' : 'these no longer count'} towards the
        bill, because the bank’s total should already include {found.length === 1 ? 'it' : 'them'}. Putting the date
        back counts {found.length === 1 ? 'it' : 'them'} again.
      </p>
      <ul>
        {found.map((e) => (
          <li key={e.id}>
            {e.label} ({fmt(e.amount)} on {dateName(e.day)})
          </li>
        ))}
      </ul>
    </div>
  )
}
