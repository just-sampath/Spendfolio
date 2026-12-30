import { useState } from 'react'
import { CircleAlert } from 'lucide-react'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import { entryNames } from '../../shared/labels'
import { flags, format, signed, day } from './review-labels'
import type { Save } from './review-labels'

export function BillBox({ view, disabled, save }: { view: ReviewView; disabled: boolean; save: Save }) {
  const [checked, setChecked] = useState(false),
    [rounding, setRounding] = useState(false),
    [unlink, setUnlink] = useState(false)
  const r = view.report,
    bill = r.bill,
    option = view.billOption
  const can = option && option.state !== 'blocked' && !view.review?.bill
  const reasons = [
    ...new Set(
      r.flags.filter((x) => x !== 'bill-unlinked' && !(can && x === 'unresolved-rows' && option.state === 'attach')),
    ),
  ]
  const attach = option?.state === 'attach'
  const adjust = option?.rounding
  const action = () => {
    if (disabled || !checked || !can) return
    const round = rounding && adjust !== undefined ? { rounding: adjust } : {}
    void save(
      attach ? { type: 'attach-bill', bill: option.id!, ...round } : { type: 'record-bill', ...round },
      attach
        ? 'Existing bill attached. No journal changes.'
        : adjust !== undefined
          ? 'Bill recorded with its separately confirmed issuer rounding.'
          : 'Bill recorded. No statement movements were reposted.',
    )
  }
  return (
    <section className="review-section review-bill" aria-labelledby="review-bill-title">
      <header className="review-section-head">
        <span className="review-step">03</span>
        <div>
          <h3 id="review-bill-title">Check the bill</h3>
          <p>Printed amounts are not the balance left to pay.</p>
        </div>
      </header>
      <dl className="review-bill-grid">
        <div>
          <dt>Previous balance (printed)</dt>
          <dd>{format(r.source.printed.previousBalance)}</dd>
        </div>
        <div>
          <dt>Minimum due (printed)</dt>
          <dd>{format(r.source.printed.minimumDue)}</dd>
        </div>
        <div>
          <dt>Payments counted on this bill</dt>
          <dd>{format(bill?.paid)}</dd>
        </div>
        <div>
          <dt>Issuer credits applied</dt>
          <dd>{format(bill?.creditsApplied)}</dd>
        </div>
        {r.ledger?.previousDifference !== undefined && (
          <div>
            <dt>Previous balance difference</dt>
            <dd>{signed(r.ledger.previousDifference)}</dd>
          </div>
        )}
        {r.ledger?.closingDifference !== undefined && (
          <div>
            <dt>Closing difference</dt>
            <dd>{signed(r.ledger.closingDifference)}</dd>
          </div>
        )}
        {bill?.roundingApplied !== undefined && (
          <div>
            <dt>Issuer adjustment posted</dt>
            <dd>{signed(bill.roundingApplied)}</dd>
          </div>
        )}
      </dl>
      {!!reasons.length && (
        <div className="review-alert">
          <CircleAlert size={17} />
          <ul>
            {reasons.map((x) => (
              <li key={x}>
                {flags[x]}
                {x === 'unmatched-ledger' && ' (' + r.ledger?.unmatched.length + ' movements)'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!r.ledger?.unmatched.length && (
        <details className="review-extra">
          <summary>See unmatched ledger movements</summary>
          <ul>
            {r.ledger.unmatched.slice(0, 30).map((e) => (
              <li key={e.entry}>
                {day(e.day)} · {entryNames[e.kind]} · {signed(e.delta)}
              </li>
            ))}
          </ul>
          {r.ledger.unmatched.length > 30 && (
            <p className="caption">First 30 shown. Review the full cycle in Credit cards.</p>
          )}
        </details>
      )}
      {view.review?.bill ? (
        <div className="review-bill-action">
          <p className="caption">
            {bill?.status === 'attached'
              ? 'This review is attached to the saved bill. The paid amount and amount left reflect the live ledger.'
              : 'Remove this stale association before attaching a different bill.'}
          </p>
          <label className="check">
            <input type="checkbox" checked={unlink} disabled={disabled} onChange={(e) => setUnlink(e.target.checked)} />{' '}
            Remove only the association. Keep the bill, postings and rounding in the ledger.
          </label>
          <button
            className="button small secondary"
            disabled={!unlink || disabled}
            onClick={() =>
              void save({ type: 'detach-bill' }, 'Bill association removed. The saved bill was not changed.')
            }
          >
            Detach bill
          </button>
        </div>
      ) : can ? (
        <div className="review-bill-action">
          <p className="caption">
            {attach
              ? 'A bill already exists for this card, cycle and printed amount. Attaching it will not change it.'
              : 'Save the printed bill once. Existing rows stay as they are; any subsequent payments remain separate.'}
          </p>
          {adjust !== undefined && (
            <label className="check">
              <input
                type="checkbox"
                checked={rounding}
                disabled={disabled}
                onChange={(e) => {
                  setRounding(e.target.checked)
                  setChecked(false)
                }}
              />{' '}
              I verified that {signed(adjust)} is issuer rounding{' '}
              {attach ? 'already posted on this bill.' : 'and want one separate adjustment on the closing date.'}
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {attach
              ? 'Attach this existing bill without changing its amounts or payments.'
              : 'I checked the original figures and want to record this bill.'}
          </label>
          <button
            className="button primary"
            disabled={disabled || !checked || (!attach && adjust !== undefined && !rounding)}
            onClick={action}
          >
            {attach ? 'Attach existing bill' : 'Record statement bill'}
          </button>
        </div>
      ) : (
        <p className="caption">
          Nothing will be recorded while there are unexplained differences. Check the rows and the original PDF, or use
          the existing manual bill flow to record a snapshot without claiming reconciliation.
        </p>
      )}
    </section>
  )
}
