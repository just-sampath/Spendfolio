import { ListChecks } from 'lucide-react'
import { dateName, fmt } from '../../../../domain/core/math'
import { issuerNames } from '../../../../domain/statements/statement-import'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import type { ReviewCycle, StatementReconciliation } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import { Badge } from '../../../shared/components/panels'
import { statusNames, format, signed } from './review-labels'

/** The statement's status and how its figures compare with the book. */
export function ReviewSummary({
  statement,
  cardName,
  report,
  cycle,
  undone,
  provisional,
}: {
  statement: StatementImport
  cardName: string
  report?: ReviewView['report']
  cycle?: ReviewCycle
  undone?: StatementReconciliation['undone']
  provisional?: boolean
}) {
  return (
    <header className="review-deck">
      <div className="review-deck-context">
        <span className="eyebrow">
          <ListChecks size={15} /> STATEMENT REVIEW
        </span>
        <Badge tone={report?.status === 'reconciled' ? 'green' : 'amber'}>
          {undone ? 'Undone' : provisional ? 'Validate' : report ? statusNames[report.status] : 'Staged only'}
        </Badge>
      </div>
      <h3>{issuerNames[statement.data.issuer]}</h3>
      <p>
        {cardName} <span aria-hidden="true">·</span>{' '}
        {cycle
          ? dateName(cycle.start) + ' – ' + dateName(cycle.close, true)
          : statement.data.rows.length + ' source rows'}
      </p>
      <dl className="review-meters">
        <div>
          <dt>Printed total due</dt>
          <dd>{format(statement.data.printed.totalDue)}</dd>
        </div>
        <div>
          <dt>Ledger due at close</dt>
          <dd>{report?.ledger ? fmt(Math.max(0, -report.ledger.closingSigned)) : 'Not checked'}</dd>
        </div>
        <div>
          <dt>Closing difference</dt>
          <dd>
            {report?.ledger?.closingDifference !== undefined ? signed(report.ledger.closingDifference) : 'Not checked'}
          </dd>
        </div>
        <div>
          <dt>Left to pay</dt>
          <dd>{report?.bill?.remaining !== undefined ? fmt(report.bill.remaining) : 'Bill not attached'}</dd>
        </div>
      </dl>
    </header>
  )
}
