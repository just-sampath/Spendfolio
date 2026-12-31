import type { Account } from '../../../../domain/core/model'
import { fmt, rupees } from '../../../../domain/core/math'
import { Button } from '../../../shared/components/button'
import { Tick } from '../../../shared/components/inputs'
import { FeedbackField } from '../../../shared/components/inline-validation'

export const owes = (kind: Account['kind'] | undefined) => kind === 'card' || kind === 'loan'
export const signHint = 'Money you owe needs a minus sign: -5000 means you owe ₹5,000.00.'
/** Says what a typed balance means on a card or loan. Banks show what you owe
 * without a sign, so a plus amount is confirmed as money owed to you first. */
export function OwedCheck({
  kind,
  value,
  was,
  flip,
}: {
  kind: Account['kind']
  value?: number
  was?: number
  flip?: (raw: string) => void
}) {
  if (!owes(kind) || !value) return null
  const lender = kind === 'card' ? 'your bank' : 'your lender'
  if (value < 0)
    return (
      <p className="caption wide" role="status">
        You owe {fmt(-value)}.
      </p>
    )
  if (value === was)
    return (
      <p className="caption wide" role="status">
        {fmt(value)} in credit: {lender} owes you.
      </p>
    )
  return (
    <div key={value} className="notice wide owed-check">
      <p role="status">
        Without a minus sign, this says {lender} owes you {fmt(value)}.
      </p>
      {flip && (
        <Button size="compact" onClick={() => flip(rupees(-value))}>
          I owe {fmt(value)}
        </Button>
      )}
      <Tick data-live="" required>
        Yes, {lender} owes me {fmt(value)}
      </Tick>
    </div>
  )
}
/** The same for a change: what a card or loan will show once it is saved. */
export function OwedAfter({ kind, before, change }: { kind: Account['kind']; before: number; change?: number }) {
  if (!owes(kind) || !change) return null
  const after = before + change,
    lender = kind === 'card' ? 'your bank' : 'your lender'
  if (after <= 0)
    return (
      <p className="caption wide" role="status">
        You will owe {fmt(-after)}, {fmt(Math.abs(change))} {change < 0 ? 'more' : 'less'} than now.
      </p>
    )
  return before > 0 ? (
    <p className="caption wide" role="status">
      {fmt(after)} in credit: {lender} will owe you.
    </p>
  ) : (
    <div key={after} className="notice wide owed-check">
      <p role="status">
        After this change, {lender} owes you {fmt(after)}. To add to what you owe, use a minus sign.
      </p>
      <FeedbackField>
        <Tick data-live="" required>
          Yes, {lender} owes me {fmt(after)}
        </Tick>
      </FeedbackField>
    </div>
  )
}
