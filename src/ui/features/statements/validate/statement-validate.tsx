import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckCircle2, ListFilter, Plus, TriangleAlert } from 'lucide-react'
import type { Catalog } from '../../../../domain/core/model'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import type { ReviewRowProjection } from '../../../../domain/statements/statement-reconciliation-work'
import type { BulkStatementRow } from '../../../../domain/statements/statement-session'
import type { StatementValidation } from '../../../../domain/statements/statement-validation'
import { BulkMissing } from './bulk-missing'
import { ComparisonRow, statuses } from './comparison-row'
import type { Status } from './comparison-row'
import { pageSize, printedTime } from '../review/review-labels'
import type { ValidatedRow } from '../review/review-labels'
import { Button } from '../../../shared/components/button'

const rowKey = (item: ValidatedRow) => (item.row ? 'statement:' + item.row.id : 'book:' + item.entry?.id)
const rowWhen = (item: ValidatedRow, statement: StatementImport) =>
  item.row
    ? item.row.day + (printedTime(item.row, statement) ?? '')
    : item.entry
      ? item.entry.day + (item.entry.time ?? '')
      : ''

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
  const { counts } = validation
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
          <Button tone="primary" disabled={disabled} onClick={() => setPreview(true)}>
            {eligible.length > 0 ? (
              <>
                <Plus size={17} /> Add missing ({eligible.length})
              </>
            ) : (
              <>
                <CheckCircle2 size={17} /> Confirm matches ({unlinked})
              </>
            )}
          </Button>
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
        <Button
          tone={filter === 'all' ? 'primary' : 'secondary'}
          size="compact"
          aria-pressed={filter === 'all'}
          onClick={() => setPosition({ filter: 'all', page: 0 })}
        >
          All rows <span>{items.length}</span>
        </Button>
        {statuses.map((s) => (
          <Button
            tone={filter === s.id ? 'primary' : 'secondary'}
            size="compact"
            key={s.id}
            aria-pressed={filter === s.id}
            onClick={() => setPosition({ filter: s.id, page: 0 })}
          >
            {s.name} <span>{counts[s.id]}</span>
          </Button>
        ))}
      </div>
      {!shown.length && <p className="caption">No rows in this view.</p>}
      <ol className="validate-list">
        {shown.slice(start, start + pageSize).map((item) => {
          const key = rowKey(item),
            expanded = active === key
          return (
            <ComparisonRow
              key={key}
              item={item}
              statement={statement}
              projection={item.row ? projectionsByRow.get(item.row.id) : undefined}
              expanded={expanded}
              toggle={() => choose(key)}
              editorRef={editorEl}
              reviewDisabled={reviewDisabled}
              editor={editor}
              bookAction={bookAction}
            />
          )
        })}
      </ol>
      {shown.length > pageSize && (
        <div className="review-pagination">
          <Button size="compact" disabled={!at} onClick={() => changePage(at - 1)}>
            Previous rows
          </Button>
          <span>
            {start + 1}–{Math.min(start + pageSize, shown.length)} of {shown.length}
          </span>
          <Button size="compact" disabled={start + pageSize >= shown.length} onClick={() => changePage(at + 1)}>
            Next rows
          </Button>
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
