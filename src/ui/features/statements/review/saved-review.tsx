import { lazy, Suspense } from 'react'
import { Modal } from '../../../shared/components/dialog'
import { loadView } from '../../../shared/components/recovery-boundary'
import type { StatementReviewProps } from './use-statement-review'

const StatementReviewDialog = lazy(() =>
  loadView(async () => ({ default: (await import('./statement-reconciliation')).StatementReviewDialog })),
)

/** The review of a saved statement. Its code loads when the first one opens. */
export function SavedReview(props: StatementReviewProps) {
  return (
    <Suspense
      fallback={
        <Modal title="Saved statement import" close={props.close}>
          <p className="entry-form" role="status">
            Opening the local statement review…
          </p>
        </Modal>
      }
    >
      <StatementReviewDialog {...props} />
    </Suspense>
  )
}
