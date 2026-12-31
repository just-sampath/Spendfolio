import { Check } from 'lucide-react'
import type { ReviewLink } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewRowProjection } from '../../../../domain/statements/statement-reconciliation-work'
import { Button } from '../../../shared/components/button'
import { Tick } from '../../../shared/components/inputs'
import { entryNames } from '../../../shared/core/labels'
import { day } from '../review/review-labels'

export function LinkedDecision({
  changed,
  link,
  accept,
  setAccept,
  disabled,
  clear,
}: {
  changed: ReviewRowProjection['changed']
  link: ReviewLink
  accept: boolean
  setAccept: (accept: boolean) => void
  disabled: boolean
  clear: () => Promise<boolean>
}) {
  return (
    <div className="review-linked">
      {changed === 'unsupported-type' ? (
        <p className="notice">
          The old posting stays in Activity until you correct it. This line no longer counts as matched.
        </p>
      ) : changed ? (
        <p className="notice">
          The original movement was{' '}
          {changed === 'replaced'
            ? 'replaced or restored'
            : changed === 'cancelled'
              ? 'taken back'
              : changed === 'cycle'
                ? 'moved to another cycle'
                : 'changed'}
          . Its old link remains in history but no longer counts as matched.
        </p>
      ) : (
        <p>
          <Check size={16} /> {link.mode === 'post' ? 'Recorded and linked' : 'Linked to an existing entry'}
          {': '}
          {entryNames[link.movement.kind]} on {day(link.movement.day)}
        </p>
      )}
      {link.rows.length > 1 && (
        <p className="caption">
          This is one posting using {link.rows.length} source rows. Clearing it reopens the whole group.
        </p>
      )}
      <Tick checked={accept} onChange={(e) => setAccept(e.target.checked)} disabled={disabled}>
        Remove only this review decision. Do not take back or change the journal entry.
      </Tick>
      <Button size="compact" disabled={disabled || !accept} onClick={() => clear()}>
        Clear decision
      </Button>
    </div>
  )
}
