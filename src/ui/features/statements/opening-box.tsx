import { useState } from 'react'
import { CircleAlert } from 'lucide-react'
import type { LaterOpening } from '../../../domain/statement-reconciliation-work'
import { fmt } from '../../../domain/math'
import { signed, day } from './review-labels'

export function OpeningBox({
  opening,
  disabled,
  move,
}: {
  opening: LaterOpening
  disabled: boolean
  move: (opening: LaterOpening) => Promise<void>
}) {
  const [checked, setChecked] = useState(false),
    { before } = opening
  return (
    <section className="review-section review-opening" aria-labelledby="review-opening-title">
      <header className="review-section-head">
        <CircleAlert size={18} aria-hidden="true" />
        <div>
          <h3 id="review-opening-title">Move the opening balance first</h3>
          <p>{opening.days.map((x) => fmt(x.amount) + ' on ' + day(x.day)).join(', ')}</p>
        </div>
      </header>
      <p>
        This card was added with its balance on that day, which may already include what this statement printed.
        Recording these rows as well would count them twice.
      </p>
      {before ? (
        <>
          <p>
            The card will start at {fmt(before.balance)} on {day(before.day)} instead, the balance before this
            statement.
            {before.derived &&
              ' The statement does not print that balance. It is the total due less every row on it.'}{' '}
            Then record every row here, and add anything newer than the statement yourself.
          </p>
          {!!opening.corrections.length && (
            <p className="caption">
              You also corrected this card’s balance on{' '}
              {opening.corrections.map((x) => day(x.day) + ' (' + signed(x.delta) + ')').join(', ')}. Delete that
              correction in Activity, because it was measured against the old opening balance.
            </p>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {before.derived
              ? 'I checked that this was the balance before the statement.'
              : 'I checked the previous balance on the statement.'}
          </label>
          <button
            type="button"
            className="button primary small"
            disabled={disabled || !checked}
            onClick={() => void move(opening)}
          >
            Move opening balance
          </button>
        </>
      ) : (
        <p className="caption">
          The balance before this statement could not be read, or its figures do not add up. In Activity, add two
          balance corrections: one that cancels the opening balance on its own date, and one dated the day before this
          cycle with the balance the bank shows.
        </p>
      )}
    </section>
  )
}
