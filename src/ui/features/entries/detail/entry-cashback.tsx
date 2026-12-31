import type { Entry } from '../../../../domain/core/model'
import { dateName, fmt } from '../../../../domain/core/math'
import { expectedCashback } from '../../../../domain/cards/rewards'
import { ReadNotice } from '../../../shared/components/reading'
import { Button } from '../../../shared/components/button'
import type { ScreenProps } from '../../../shared/core/types'
import type { EntryRecord } from './use-entry-record'

/** The expected cashback of a purchase, and the credits that were posted for it. */
export function CashbackTracking({
  read,
  current,
  open,
  navigate,
  openEntry,
}: Pick<ScreenProps, 'open' | 'navigate'> & {
  read: EntryRecord['cashbackRead']
  current: Pick<Entry, 'id' | 'amount'>
  openEntry: (id: string) => void
}) {
  const { expectation, actualCredits = [] } = read.value ?? {}
  return (
    <section className="receipt-section">
      <h3>Cashback tracking</h3>
      <ReadNotice read={read} loading="Reading cashback tracking…" updating="Updating cashback tracking…" />
      {read.value && (
        <>
          <p className="caption">
            {expectation?.rateBps !== undefined || expectation?.amount !== undefined
              ? 'Expected (not posted): ' +
                (expectation.rateBps !== undefined ? expectation.rateBps / 100 + '% ' : '') +
                (expectation.amount !== undefined
                  ? fmt(expectation.amount)
                  : expectation.rateBps !== undefined
                    ? ' (approximately ' + fmt(expectedCashback(current.amount, expectation.rateBps)) + ')'
                    : '')
              : 'No expectation recorded'}
          </p>
          <h4 className="reward-history-heading">Actual posted cashback</h4>
          {actualCredits.length === 0 && <p className="muted">No actual cashback linked.</p>}
          {actualCredits.length > 0 && (
            <ul className="simple-list">
              {actualCredits.map((credit) => (
                <li key={credit.id}>
                  <Button tone="text" onClick={() => openEntry(credit.id)}>
                    {credit.label} ({fmt(credit.amount)} on {dateName(credit.day, true)})
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="toolbar inline">
        <Button onClick={() => open({ kind: 'cashback-expectation', purchase: current.id })}>Expected cashback</Button>
        <Button onClick={() => open({ kind: 'link-cashback', purchase: current.id })}>Link existing cashback</Button>
      </div>
      {actualCredits.length >= 50 && (
        <Button tone="text" onClick={() => navigate('activity', { kind: 'cashback', linked: current.id })}>
          All linked credits
        </Button>
      )}
    </section>
  )
}
