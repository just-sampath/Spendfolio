import { isTime } from '../../../domain/math'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDownCircle, ArrowRight, CheckCircle2, CircleHelp, ListFilter, Plus, TriangleAlert } from 'lucide-react'
import { dateName, fmt } from '../../../domain/math'
import type { Catalog, Entry } from '../../../domain/model'
import type { StatementImport, StatementImportRow } from '../../../domain/statement-import'
import { isReviewLink } from '../../../domain/statement-reconciliation'
import { normalizeMerchant, statementTime } from '../../../domain/statement-validation'
import type { ReviewRowProjection } from '../../../domain/statement-reconciliation-work'
import type { BulkStatementRow } from '../../../domain/statement-session'
import type { StatementValidation, ValidationItem } from '../../../domain/statement-validation'
import { Badge, Field } from '../../shared/components/panels'
import { entryNames } from '../../shared/labels'
import { Modal } from '../../shared/components/dialog'
import { useStatementDraft } from './statement-drafts'

const pageSize = 12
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
const rowNumber = (id: string) => id.replace(/^row[-_:]?/, '')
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

type Draft = { checked: boolean; time: string; name: string; category: string; timeFilled: boolean }
function BulkMissing({
  items,
  statement,
  catalog,
  preferences,
  defaultTime,
  warning,
  unlinked,
  manual,
  settlements,
  disabled,
  close,
  add,
}: {
  items: ValidatedRow[]
  statement: StatementImport
  catalog: Catalog
  preferences: StatementValidation['preferences']
  defaultTime?: string
  warning: boolean
  unlinked: number
  manual: number
  settlements: { entry: string; bill: string; amount: number; billName: string }[]
  disabled: boolean
  close: () => void
  add: (rows: BulkStatementRow[], includeMatches: boolean) => Promise<boolean>
}) {
  const activeCategories = catalog.categories.filter((x) => !x.archived && x.id !== 'fees')
  const other = activeCategories.find((x) => x.id === 'other')?.id ?? ''
  const rows = items.flatMap((item) => (item.row ? [{ ...item, row: item.row }] : []))
  const defaults = Object.fromEntries(
    rows.map((item) => {
      const time = printedTime(item.row, statement)
      return [
        item.row.id,
        {
          checked: !warning,
          time: time ?? defaultTime ?? preferences.missingTime,
          name: (item.preset?.name ?? item.row.description).slice(0, 100),
          category: activeCategories.some((category) => category.id === item.preset?.category)
            ? item.preset!.category!
            : other,
          timeFilled: time === undefined,
        },
      ]
    }),
  )
  const [overrides, setOverrides] = useStatementDraft<Record<string, Partial<Draft>>>('bulk', 'rows', {})
  const drafts = Object.fromEntries(rows.map(({ row }) => [row.id, { ...defaults[row.id], ...overrides[row.id] }]))
  const [link, setLink] = useStatementDraft('bulk', 'link', unlinked > 0 && !warning, false)
  const [page, setPage] = useStatementDraft('bulk', 'page', 0, false)
  const at = Math.max(0, Math.min(page, Math.ceil(rows.length / pageSize) - 1)),
    start = at * pageSize
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const selected = rows.filter((x) => drafts[x.row.id].checked)
  const currentSum = selected.reduce((n, x) => n + (x.row.direction === 'credit' ? -x.row.amount : x.row.amount), 0)
  const enabled = !busy && !disabled
  function editRows(ids: string[], edit: Partial<Draft>) {
    setOverrides((previous) => {
      const next = { ...previous }
      for (const row of ids) {
        const changes = { ...previous[row], ...edit }
        for (const field of Object.keys(changes) as (keyof Draft)[])
          if (changes[field] === defaults[row][field]) delete changes[field]
        if (Object.keys(changes).length) next[row] = changes
        else delete next[row]
      }
      return next
    })
  }
  const update = (id: string, edit: Partial<Draft>) => editRows([id], edit)
  const applyCategory = (item: (typeof rows)[number], category: string) => {
    // This is a suggestion for other rows with the same issuer narration, not a merchant rename.
    const merchant = normalizeMerchant(item.row.description)
    editRows(
      rows
        .filter((other) => other.autoKind === 'purchase' && normalizeMerchant(other.row.description) === merchant)
        .map((other) => other.row.id),
      { category },
    )
  }
  const submit = async () => {
    if (!enabled || (!selected.length && !link)) return
    const invalid = selected.find((x) => {
      const d = drafts[x.row.id]
      return !isTime(d.time) || !d.name.trim() || (x.autoKind === 'purchase' && !d.category)
    })
    if (invalid) {
      setPage(Math.floor(rows.findIndex((x) => x.row.id === invalid.row.id) / pageSize))
      setError(
        'Check row ' +
          rowNumber(invalid.row.id) +
          '. Selected entries require a name and time; purchases also need a category.',
      )
      return
    }
    setBusy(true)
    setError('')
    try {
      const rowsToAdd = selected.map((x) => {
        const d = drafts[x.row.id]
        return {
          row: x.row.id,
          time: d.time,
          name: d.name.trim(),
          ...(x.autoKind === 'purchase' ? { category: d.category } : {}),
          ...(d.timeFilled ? { timeFilled: true as const } : {}),
        }
      })
      if (await add(rowsToAdd, link)) close()
      else setError('Nothing was added. Check the review message, then refresh if the book changed.')
    } finally {
      setBusy(false)
    }
  }
  const title = rows.length
    ? 'Add ' + rows.length + ' missing ' + (rows.length === 1 ? 'entry' : 'entries')
    : 'Confirm statement matches'
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close()
      }}
      className="statement-review-dialog validate-bulk-dialog"
    >
      <form
        autoComplete="off"
        className="entry-form validate-bulk"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="caption">
          {rows.length
            ? 'Check the list, then add them all at once. You can undo the whole import later.'
            : 'Confirm the matching rows so the saved statement can show them as verified. No money moves.'}
        </p>
        {warning && (
          <p className="notice" role="status">
            No rows are preselected because the source has a warning. Check each row against the PDF first.
          </p>
        )}
        {!!rows.length && (
          <div role="group" aria-label="Entries to add" className="validate-bulk-rows">
            {rows.slice(start, start + pageSize).map((item) => {
              const row = item.row,
                d = drafts[row.id]
              const sameShop =
                item.autoKind === 'purchase' &&
                rows.some(
                  (x) =>
                    x.row.id !== row.id &&
                    x.autoKind === 'purchase' &&
                    normalizeMerchant(x.row.description) === normalizeMerchant(row.description),
                )
              return (
                <fieldset className="validate-draft" key={row.id}>
                  <legend>
                    {row.description} · Row {rowNumber(row.id)}
                  </legend>
                  <div className="validate-draft-top">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={d.checked}
                        disabled={!enabled}
                        aria-label={'Add row ' + rowNumber(row.id) + ': ' + row.description}
                        onChange={(e) => update(row.id, { checked: e.target.checked })}
                      />{' '}
                      Add row {rowNumber(row.id)}
                    </label>
                    <span>{dateName(row.day, true)}</span>
                    <strong className={'validate-amount' + (row.direction === 'credit' ? ' is-credit' : '')}>
                      {fmt(row.amount)}
                      {row.direction === 'credit' && ' back'}
                    </strong>
                  </div>
                  <div className="validate-draft-fields">
                    <Field
                      label="Time"
                      hint={
                        d.timeFilled
                          ? d.time
                            ? displayTime(d.time) + ', filled in'
                            : 'Time is required'
                          : printedTime(row, statement) === d.time
                            ? 'Printed by the issuer'
                            : 'Edited time'
                      }
                    >
                      <input
                        type="time"
                        aria-label={'Time for ' + row.description + ' on row ' + rowNumber(row.id)}
                        value={d.time}
                        onChange={(e) => update(row.id, { time: e.target.value, timeFilled: false })}
                        disabled={!enabled || !d.checked}
                        required={d.checked}
                      />
                    </Field>
                    <Field label="Name">
                      <input
                        value={d.name}
                        aria-label={'Name for ' + row.description + ' on row ' + rowNumber(row.id)}
                        onChange={(e) => update(row.id, { name: e.target.value })}
                        maxLength={100}
                        disabled={!enabled || !d.checked}
                        required={d.checked}
                      />
                    </Field>
                    {item.autoKind === 'purchase' ? (
                      <Field
                        label="Category"
                        hint={
                          item.preset?.category && item.preset.category !== other
                            ? 'Used last time for this merchant'
                            : undefined
                        }
                      >
                        <select
                          aria-label={'Category for ' + row.description + ' on row ' + rowNumber(row.id)}
                          value={d.category}
                          onChange={(e) => update(row.id, { category: e.target.value })}
                          disabled={!enabled || !d.checked}
                          required={d.checked}
                        >
                          <option value="">Choose a category</option>
                          {activeCategories.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ) : (
                      <div className="validate-draft-kind">
                        <span>Entry type</span>
                        <strong>{item.autoKind === 'fees' ? 'Interest & fees' : 'Cashback'}</strong>
                      </div>
                    )}
                  </div>
                  {sameShop && d.category && (
                    <button
                      type="button"
                      className="button small secondary"
                      disabled={!enabled || !d.checked}
                      onClick={() => applyCategory(item, d.category)}
                    >
                      Use this category on other rows from this shop
                    </button>
                  )}
                </fieldset>
              )
            })}
          </div>
        )}
        {rows.length > pageSize && (
          <div className="review-pagination">
            <button
              type="button"
              className="button small secondary"
              disabled={!at || !enabled}
              onClick={() => setPage(at - 1)}
            >
              Previous preview rows
            </button>
            <span>
              {start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length}
            </span>
            <button
              type="button"
              className="button small secondary"
              disabled={start + pageSize >= rows.length || !enabled}
              onClick={() => setPage(at + 1)}
            >
              Next preview rows
            </button>
          </div>
        )}
        {!!unlinked && (
          <label className="check">
            <input type="checkbox" checked={link} disabled={!enabled} onChange={(e) => setLink(e.target.checked)} />{' '}
            Verify {unlinked} matching {unlinked === 1 ? 'entry' : 'entries'} without changing the ledger
          </label>
        )}
        {link && !!settlements.length && (
          <div className="notice">
            <strong>These existing payments will also apply to earlier bills</strong>
            <ul>
              {settlements.map((x) => (
                <li key={x.entry + ':' + x.bill}>
                  {fmt(x.amount)} to {x.billName}. The printed total is unchanged.
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!manual && (
          <p className="caption">
            {manual} {manual === 1 ? 'row still needs' : 'rows still need'} you.{' '}
            {manual === 1 ? 'It isn’t' : 'They aren’t'} in this list.
          </p>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions validate-bulk-actions">
          {!!selected.length && (
            <p className="caption">
              {selected.length} selected · {fmt(Math.abs(currentSum))} net {currentSum < 0 ? 'credit' : 'charge'}
            </p>
          )}
          <button type="button" className="button secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={!enabled || (!selected.length && !link)}>
            {busy
              ? 'Saving…'
              : selected.length
                ? 'Add ' + selected.length + ' ' + (selected.length === 1 ? 'entry' : 'entries')
                : 'Confirm matches'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
