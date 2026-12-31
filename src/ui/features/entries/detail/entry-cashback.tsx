import type { Entry } from '../../../../domain/core/model'
import { dateName, fmt } from '../../../../domain/core/math'
import { expectedCashback } from '../../../../domain/cards/rewards'
import { Money } from '../../../shared/components/panels'
import { ReadNotice } from '../../../shared/components/reading'
import { Button } from '../../../shared/components/button'
import type { ScreenProps } from '../../../shared/core/types'
import type { EntryRecord } from './use-entry-record'

/** The expected cashback of a purchase, and the credits that were posted for it. Without either there is nothing to show. */
export function CashbackTracking({
  read,
  current,
  navigate,
  openEntry,
}: Pick<ScreenProps, 'navigate'> & {
  read: EntryRecord['cashbackRead']
  current: Pick<Entry, 'id' | 'amount'>
  openEntry: (id: string) => void
}) {
  const { expectation, actualCredits = [] } = read.value ?? {}
  const rate = expectation?.rateBps
  const amount = expectation?.amount ?? (rate === undefined ? undefined : expectedCashback(current.amount, rate))
  if (read.value && !read.updating && amount === undefined && !actualCredits.length) return null
  return (
    <section className="receipt-section">
      <h3>Cashback</h3>
      <ReadNotice read={read} loading="Reading cashback…" updating="Updating cashback…" />
      {amount !== undefined && (
        <p className="caption">
          Expected, not posted: {rate === undefined ? '' : rate / 100 + '%, '}
          {expectation?.amount === undefined ? 'about ' : ''}
          {fmt(amount)}
        </p>
      )}
      {actualCredits.length > 0 && (
        <ul className="simple-list">
          {actualCredits.map((credit) => (
            <li key={credit.id}>
              <Button tone="text" onClick={() => openEntry(credit.id)}>
                {credit.label}, {dateName(credit.day, true)}
              </Button>
              <Money value={credit.amount} />
            </li>
          ))}
        </ul>
      )}
      {actualCredits.length >= 50 && (
        <Button tone="text" onClick={() => navigate('activity', { kind: 'cashback', linked: current.id })}>
          All linked credits
        </Button>
      )}
    </section>
  )
}
