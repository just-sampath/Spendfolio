import type { ReactNode, Ref } from 'react'
import { ArrowDownCircle, ArrowRight, CheckCircle2, CircleHelp, Plus, TriangleAlert } from 'lucide-react'
import { dateName, fmt } from '../../../../domain/core/math'
import type { Entry } from '../../../../domain/core/model'
import type { StatementImport, StatementImportRow } from '../../../../domain/statements/statement-import'
import { isReviewLink } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewRowProjection } from '../../../../domain/statements/statement-reconciliation-work'
import type { ValidationItem } from '../../../../domain/statements/statement-validation'
import { Button } from '../../../shared/components/button'
import { Badge } from '../../../shared/components/panels'
import { entryNames } from '../../../shared/core/labels'
import { rowNames, rowNumber, displayTime, printedTime } from '../review/review-labels'
import type { ValidatedRow } from '../review/review-labels'

export type Status = ValidationItem['status']
export const statuses: { id: Status; name: string; icon: typeof CheckCircle2; tone: 'green' | 'amber' | 'soft' }[] = [
  { id: 'matched', name: 'Matched', icon: CheckCircle2, tone: 'green' },
  { id: 'missing', name: 'Missing', icon: Plus, tone: 'amber' },
  { id: 'possible', name: 'Possible match', icon: CircleHelp, tone: 'amber' },
  { id: 'needs-you', name: 'Needs you', icon: TriangleAlert, tone: 'amber' },
  { id: 'book-only', name: 'Only in your book', icon: ArrowDownCircle, tone: 'soft' },
]
const statusNames = Object.fromEntries(statuses.map((s) => [s.id, s])) as Record<Status, (typeof statuses)[number]>

function When({ day, time, filled }: { day: string; time?: string; filled?: boolean }) {
  return (
    <span className="validate-when">
      {dateName(day, true)} <span aria-hidden="true">·</span>{' '}
      {time ? (
        <>
          {time === '00:00' && !filled ? time : displayTime(time)}
          {filled && <span className="validate-filled">, filled in</span>}
        </>
      ) : (
        'Time not printed'
      )}
    </span>
  )
}
function SourceLine({ row, statement }: { row?: StatementImportRow; statement: StatementImport }) {
  if (!row) return <span className="validate-empty">Not on this statement</span>
  return (
    <>
      <div className="validate-row-head">
        <strong>{row.description}</strong>
        <span className={'validate-amount' + (row.direction === 'credit' ? ' is-credit' : '')}>
          {fmt(row.amount)}
          {row.direction === 'credit' && ' back'}
        </span>
      </div>
      <When day={row.day} time={printedTime(row, statement)} />
      <small className="validate-note">
        Row {rowNumber(row.id)} · PDF page {row.page}
        {row.postedDay && ' · Posted ' + dateName(row.postedDay)}
      </small>
    </>
  )
}
function BookLine({
  row,
  entry,
  projection,
  card,
  suggested,
  ambiguous,
}: {
  row?: StatementImportRow
  entry?: Entry
  projection?: ReviewRowProjection
  card: string
  suggested: boolean
  ambiguous: boolean
}) {
  if (ambiguous) return <span className="validate-empty">Multiple possible entries. Review to choose.</span>
  if (!entry) return <span className="validate-empty">Not in your book</span>
  const total = entry.legs.filter((x) => x.account === card).reduce((a, x) => a + x.delta, 0)
  const decision = projection?.decision
  const component = row && decision && isReviewLink(decision) && decision.rows.length > 1 ? row.amount : undefined
  const amount = component ?? Math.abs(total)
  return (
    <>
      <div className="validate-row-head">
        <strong>{entry.label}</strong>
        <span className={'validate-amount' + (total > 0 ? ' is-credit' : '')}>
          {fmt(amount)}
          {total > 0 && ' back'}
        </span>
      </div>
      <When day={entry.issuerDay ?? entry.day} time={entry.time} filled={entry.timeFilled} />
      {entry.issuerDay && entry.issuerDay !== entry.day && (
        <small className="validate-note">Counts in your book on {dateName(entry.day, true)}</small>
      )}
      <small className="validate-note">
        {suggested ? 'Suggested · ' : ''}
        {entryNames[entry.kind]}
        {component !== undefined
          ? ' · linked component; ' + fmt(Math.abs(total)) + ' total card movement'
          : amount !== entry.amount
            ? ' · ' + fmt(entry.amount) + ' full transaction'
            : ''}
      </small>
    </>
  )
}
/** One statement line beside what the book has for it. */
export function ComparisonRow({
  item,
  statement,
  projection,
  expanded,
  toggle,
  editorRef,
  reviewDisabled,
  editor,
  bookAction,
}: {
  item: ValidatedRow
  statement: StatementImport
  projection?: ReviewRowProjection
  expanded: boolean
  toggle: () => void
  editorRef: Ref<HTMLDivElement>
  reviewDisabled: boolean
  editor: (item: ValidatedRow, projection: ReviewRowProjection) => ReactNode
  bookAction?: (item: ValidatedRow) => ReactNode
}) {
  const config = statusNames[item.status],
    Icon = config.icon
  const ambiguous = item.status === 'needs-you' && Boolean(item.candidates && item.candidates.length > 1)
  const previewEntry = ambiguous
    ? undefined
    : (item.entry ?? (item.candidates?.length === 1 ? item.candidates[0] : undefined))
  const canReview = Boolean(item.row && projection)
  return (
    <li className={'validate-comparison' + (expanded ? ' is-active' : '')} data-review-row={item.row?.id}>
      <div className="validate-columns">
        <div>
          <span className="validate-column-label">Statement</span>
          <SourceLine row={item.row} statement={statement} />
        </div>
        <div>
          <span className="validate-column-label">Your book</span>
          <BookLine
            row={item.row}
            entry={previewEntry}
            projection={projection}
            card={statement.card}
            suggested={Boolean(previewEntry) && (item.status === 'possible' || item.status === 'needs-you')}
            ambiguous={ambiguous}
          />
        </div>
      </div>
      <div className="validate-row-foot">
        <Badge tone={config.tone}>
          <Icon size={14} aria-hidden="true" /> {config.name}
          {item.committed && item.status === 'matched' ? ' · verified' : ''}
        </Badge>
        {item.reason && <span className="validate-note">{item.reason}</span>}
        {item.settlement && (
          <span className="validate-note">
            Verify to apply {fmt(item.settlement.amount)} from this payment to {item.settlement.billName}. This will not
            add a second payment.
          </span>
        )}
        {canReview && item.row && (
          <Button
            size="compact"
            className="validate-row-action"
            aria-expanded={expanded}
            disabled={reviewDisabled}
            aria-label={
              'Review row ' +
              rowNumber(item.row.id) +
              ': ' +
              item.row.description +
              ', ' +
              (item.row.direction === 'charge' ? 'charge ' : 'credit ') +
              fmt(item.row.amount) +
              ', ' +
              config.name
            }
            onClick={toggle}
          >
            {expanded ? 'Close details' : 'Review'}
            {!expanded && <ArrowRight size={14} />}
            <span className="validate-sr-only">{projection && rowNames[projection.status]}</span>
          </Button>
        )}
        {item.status === 'book-only' && bookAction?.(item)}
      </div>
      {expanded && projection && (
        <div className="review-editor" ref={editorRef}>
          {editor(item, projection)}
        </div>
      )}
    </li>
  )
}
