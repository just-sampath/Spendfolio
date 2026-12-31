import type { StatementImport } from '../../../../domain/statements/statement-import'
import { cycleKeys } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewCycle, StatementReconciliation } from '../../../../domain/statements/statement-reconciliation'
import { Button } from '../../../shared/components/button'
import { day } from './review-labels'

/** The billing dates the review works with, and the way back to change them. */
export function ConfirmedCycle({
  cycle,
  provisional,
  review,
  period,
  disabled,
  edit,
}: {
  cycle: ReviewCycle
  provisional?: boolean
  review?: StatementReconciliation
  period: StatementImport['data']['period']
  disabled: boolean
  edit: () => void
}) {
  return (
    <section className="review-cycle" aria-label="Confirmed cycle">
      <span className="review-step">01</span>
      <div>
        <strong>{provisional ? 'Billing dates from the statement' : 'Billing cycle confirmed'}</strong>
        <p>
          {day(cycle.start)} to {day(cycle.close)} · Due {day(cycle.due)}
        </p>
      </div>
      {provisional && (
        <Button size="compact" disabled={disabled} onClick={edit}>
          Review billing dates
        </Button>
      )}
      {review && !review.bill && !review.decisions.length && cycleKeys.some((k) => !period[k]) && (
        <Button size="compact" onClick={edit} disabled={disabled}>
          Edit dates
        </Button>
      )}
    </section>
  )
}
