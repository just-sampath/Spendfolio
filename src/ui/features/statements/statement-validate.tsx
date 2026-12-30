import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDownCircle, ArrowRight, CheckCircle2, CircleHelp, ListFilter, Plus, TriangleAlert } from 'lucide-react'
import { dateName, fmt } from '../../../domain/math'
import type { Catalog, Entry } from '../../../domain/model'
import type { StatementImport, StatementImportRow } from '../../../domain/statement-import'
import { isReviewLink } from '../../../domain/statement-reconciliation'
import { statementTime } from '../../../domain/statement-validation'
import type { ReviewRowProjection } from '../../../domain/statement-reconciliation-work'
import type { BulkStatementRow } from '../../../domain/statement-session'
import type { StatementValidation, ValidationItem } from '../../../domain/statement-validation'
import { Badge } from '../../shared/components/panels'
import { entryNames } from '../../shared/labels'
import { BulkMissing } from './bulk-missing'

export const pageSize = 12
type Status = ValidationItem['status']
const statuses: { id: Status; name: string; icon: typeof CheckCircle2; tone: 'green' | 'amber' | 'soft' }[] = [
  { id: 'matched', name: 'Matched', icon: CheckCircle2, tone: 'green' },
  { id: 'missing', name: 'Missing', icon: Plus, tone: 'amber' },
  { id: 'possible', name: 'Possible match', icon: CircleHelp, tone: 'amber' },
  { id: 'needs-you', name: 'Needs you', icon: TriangleAlert, tone: 'amber' },
  { id: 'book-only', name: 'Only in your book', icon: ArrowDownCircle, tone: 'soft' },
]
const reviewStates: Record<ReviewRowProjection['status'], string> = {
  open: 'Unreviewed',
  deferred: 'Deferred',
  skipped: 'Skipped',
  linked: 'Linked',
  posted: 'Posted',
  'movement-changed': 'Link needs review',
}
const statusNames = Object.fromEntries(statuses.map((s) => [s.id, s])) as Record<Status, (typeof statuses)[number]>
export const rowNumber = (id: string) => id.replace(/^row[-_:]?/, '')
export type ValidatedRow = Omit<ValidationItem, 'row'> & { row?: StatementImportRow }
const rowKey = (item: ValidatedRow) => (item.row ? 'statement:' + item.row.id : 'book:' + item.entry?.id)
const rowWhen = (item: ValidatedRow, statement: StatementImport) =>
  item.row
    ? item.row.day + (printedTime(item.row, statement) ?? '')
    : item.entry
      ? item.entry.day + (item.entry.time ?? '')
      : ''
export const displayTime = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number)
  return Number.isInteger(hours) && Number.isInteger(minutes)
    ? (hours % 12 || 12) + ':' + String(minutes).padStart(2, '0') + (hours >= 12 ? ' PM' : ' AM')
    : time
}
export const printedTime = statementTime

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
export type ReviewPosition = { filter: Status | 'all'; page: number; active?: string }
export function StatementValidate({
  statement,
  validation,
  projections,
  catalog,
  disabled,
  reviewDisabled,
  position,
  setPosition,
  editor,
  bookAction,
  add,
}: {
  statement: StatementImport
  validation: StatementValidation
  projections: ReviewRowProjection[]
  catalog: Catalog
  disabled: boolean
  reviewDisabled: boolean
  position: ReviewPosition
  setPosition: (position: ReviewPosition) => void
  editor: (item: ValidatedRow, projection: ReviewRowProjection) => ReactNode
  bookAction?: (item: ValidatedRow) => ReactNode
  add: (rows: BulkStatementRow[], includeMatches: boolean) => Promise<boolean>
}) {
  const { filter, page, active } = position
  const [preview, setPreview] = useState(false)
  const editorEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) editorEl.current?.querySelector<HTMLElement>('.review-edit-title')?.focus({ preventScroll: true })
  }, [active])
  const items = useMemo(() => {
    const byId = new Map(statement.data.rows.map((x) => [x.id, x]))
    return validation.items
      .map((x) => ({ ...x, row: x.row ? byId.get(x.row) : undefined }))
      .sort((a, b) => rowWhen(a, statement).localeCompare(rowWhen(b, statement)))
  }, [statement, validation.items])
  const shown = filter === 'all' ? items : items.filter((x) => x.status === filter)
  const counts = Object.fromEntries(
    statuses.map((s) => [s.id, items.filter((x) => x.status === s.id).length]),
  ) as Record<Status, number>
  const eligible = items.filter((x) => x.status === 'missing' && x.row && x.autoKind)
  const unlinked = items.filter((x) => x.status === 'matched' && !x.committed).length
  const complete = !validation.warning && items.length > 0 && items.every((x) => x.status === 'matched')
  const linked = projections.filter((x) => x.status === 'linked' || x.status === 'posted').length
  const projectionsByRow = new Map(projections.map((x) => [x.row, x]))
  const at = Math.max(0, Math.min(page, Math.ceil(shown.length / pageSize) - 1)),
    start = at * pageSize
  const changePage = (nextPage: number) => {
    setPosition({ filter, page: nextPage })
    document.getElementById('validate-transactions')?.focus({ preventScroll: true })
  }
  const status = (item: ValidatedRow) => statusNames[item.status]
  const warnedPages = [
    ...new Set([
      ...statement.data.pages.flatMap((x, i) => (x === 'unreadable' ? [i + 1] : [])),
      ...statement.data.issues.map((x) => x.page),
    ]),
  ].sort((a, b) => a - b)
  const choose = (id: string) => setPosition({ filter, page: at, active: active === id ? undefined : id })
  return (
    <section className="review-section validate-board" aria-labelledby="validate-transactions">
      <header className="review-section-head">
        <span className="review-step">02</span>
        <div>
          <h3 id="validate-transactions" tabIndex={-1}>
            Review transactions
          </h3>
          <p>
            Compare the issuer’s statement with entries on this card. {linked} of {statement.data.rows.length} statement{' '}
            {statement.data.rows.length === 1 ? 'row verified' : 'rows verified'}.
          </p>
        </div>
      </header>
      <div
        className="review-progress"
        role="progressbar"
        aria-label="Rows linked to the ledger"
        aria-valuemin={0}
        aria-valuemax={statement.data.rows.length}
        aria-valuenow={linked}
      >
        <span style={{ width: (statement.data.rows.length ? (linked / statement.data.rows.length) * 100 : 0) + '%' }} />
      </div>
      <div className="validate-cta">
        <div>
          <strong>
            {complete
              ? 'Everything on this statement is in your book.'
              : eligible.length
                ? 'Review missing transactions before adding'
                : 'Review the differences below'}
          </strong>
          <p className="caption">
            {eligible.length || unlinked
              ? 'Nothing is added until you review and confirm this list.'
              : 'Validation does not add, change or delete entries.'}
          </p>
        </div>
        {(eligible.length > 0 || unlinked > 0) && (
          <button type="button" className="button primary" disabled={disabled} onClick={() => setPreview(true)}>
            {eligible.length > 0 ? (
              <>
                <Plus size={17} /> Add missing ({eligible.length})
              </>
            ) : (
              <>
                <CheckCircle2 size={17} /> Confirm matches ({unlinked})
              </>
            )}
          </button>
        )}
      </div>
      {validation.warning && (
        <div className="review-alert" role="status">
          <TriangleAlert size={17} />
          <p>
            {typeof validation.warning === 'string'
              ? validation.warning
              : 'Some pages or printed figures could not be verified. Check the source evidence before adding rows.'}
            {warnedPages.length
              ? ' Check ' + (warnedPages.length === 1 ? 'page ' : 'pages ') + warnedPages.join(', ') + '.'
              : ''}
          </p>
        </div>
      )}
      <div className="validate-filters" aria-label="Filter transaction comparisons">
        <ListFilter size={16} aria-hidden="true" />
        <button
          className={'button small ' + (filter === 'all' ? 'primary' : 'secondary')}
          aria-pressed={filter === 'all'}
          onClick={() => setPosition({ filter: 'all', page: 0 })}
        >
          All rows <span>{items.length}</span>
        </button>
        {statuses.map((s) => (
          <button
            className={'button small ' + (filter === s.id ? 'primary' : 'secondary')}
            key={s.id}
            aria-pressed={filter === s.id}
            onClick={() => setPosition({ filter: s.id, page: 0 })}
          >
            {s.name} <span>{counts[s.id]}</span>
          </button>
        ))}
      </div>
      {!shown.length && <p className="caption">No rows in this view.</p>}
      <ol className="validate-list">
        {shown.slice(start, start + pageSize).map((item) => {
          const key = rowKey(item),
            expanded = active === key,
            projection = item.row ? projectionsByRow.get(item.row.id) : undefined
          const config = status(item),
            Icon = config.icon
          const ambiguous = item.status === 'needs-you' && Boolean(item.candidates && item.candidates.length > 1)
          const previewEntry = ambiguous
            ? undefined
            : (item.entry ?? (item.candidates?.length === 1 ? item.candidates[0] : undefined))
          const canReview = Boolean(item.row && projection)
          return (
            <li
              key={key}
              className={'validate-comparison' + (expanded ? ' is-active' : '')}
              data-review-row={item.row?.id}
            >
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
                    Verify to apply {fmt(item.settlement.amount)} from this payment to {item.settlement.billName}. This
                    will not add a second payment.
                  </span>
                )}
                {canReview && item.row && (
                  <button
                    type="button"
                    className="button small secondary validate-row-action"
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
                    onClick={() => choose(key)}
                  >
                    {expanded ? 'Close details' : 'Review'}
                    {!expanded && <ArrowRight size={14} />}
                    <span className="validate-sr-only">{projection && reviewStates[projection.status]}</span>
                  </button>
                )}
                {item.status === 'book-only' && bookAction?.(item)}
              </div>
              {expanded && projection && (
                <div className="review-editor" ref={editorEl}>
                  {editor(item, projection)}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {shown.length > pageSize && (
        <div className="review-pagination">
          <button type="button" className="button small secondary" disabled={!at} onClick={() => changePage(at - 1)}>
            Previous rows
          </button>
          <span>
            {start + 1}–{Math.min(start + pageSize, shown.length)} of {shown.length}
          </span>
          <button
            type="button"
            className="button small secondary"
            disabled={start + pageSize >= shown.length}
            onClick={() => changePage(at + 1)}
          >
            Next rows
          </button>
        </div>
      )}
      {preview && (
        <BulkMissing
          items={eligible}
          statement={statement}
          catalog={catalog}
          preferences={validation.preferences}
          defaultTime={statement.reviewed.defaultTime}
          warning={Boolean(validation.warning)}
          unlinked={unlinked}
          manual={counts.possible + counts['needs-you']}
          settlements={validation.bulkSettlements ?? []}
          disabled={disabled}
          close={() => setPreview(false)}
          add={add}
        />
      )}
    </section>
  )
}
