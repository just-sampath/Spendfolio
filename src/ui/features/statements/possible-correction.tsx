import { useEffect, useState } from 'react'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import type { Entry } from '../../../domain/model'
import { fmt, sum } from '../../../domain/math'
import { simpleAmountCorrection } from '../../../domain/statement-session'
import type { StatementImportRow } from '../../../domain/statement-import'
import type { ScreenProps } from '../../shared/types'

export function PossibleCorrection({
  ledger,
  view,
  disabled,
  before,
  row,
  correct,
}: {
  ledger: ScreenProps['ledger']
  view: ReviewView
  disabled: boolean
  before: Entry
  row: StatementImportRow
  correct: () => Promise<boolean>
}) {
  const [checked, setChecked] = useState(false),
    [allowed, setAllowed] = useState<boolean>()
  useEffect(() => {
    let live = true
    simpleAmountCorrection(ledger, view.source, before.id)
      .then((entry) => {
        if (live) setAllowed(Boolean(entry))
      })
      .catch(() => {
        if (live) setAllowed(false)
      })
    return () => {
      live = false
    }
  }, [ledger, view.source, before.id, view.revision])
  const amount = Math.abs(sum(before.legs.filter((x) => x.account === view.source.card).map((x) => x.delta)))
  return (
    <div className="notice">
      <strong>Is this the same purchase?</strong>
      <p>
        “{before.label}” was {fmt(amount)} in your book. The issuer printed {fmt(row.amount)}. Review the original
        before changing your entry.
      </p>
      {allowed === undefined ? (
        <p className="caption" role="status">
          Checking whether this purchase can be corrected safely…
        </p>
      ) : allowed ? (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            I checked that this is the same purchase.
          </label>
          <button
            type="button"
            className="button small primary"
            disabled={disabled || !checked}
            onClick={() => void correct()}
          >
            Change entry to {fmt(row.amount)}
          </button>
        </>
      ) : (
        <p className="caption">
          This purchase cannot be corrected here. Review the original entry and any linked refunds, cashback, shared
          funding or EMI in Activity.
        </p>
      )}
    </div>
  )
}
