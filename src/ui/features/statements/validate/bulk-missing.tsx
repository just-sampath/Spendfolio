import { bulkDefaults, sameShop } from '../../../../domain/statements/statement-choices'
import { fmt } from '../../../../domain/core/math'
import { useState } from 'react'
import type { Catalog } from '../../../../domain/core/model'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { normalizeMerchant } from '../../../../domain/statements/statement-validation'
import type { BulkStatementRow } from '../../../../domain/statements/statement-session'
import type { StatementValidation } from '../../../../domain/statements/statement-validation'
import { Modal } from '../../../shared/components/dialog'
import { useStatementDraft } from '../review/statement-drafts'
import { pageSize, rowNumber } from '../review/review-labels'
import type { ValidatedRow } from '../review/review-labels'
import { Button } from '../../../shared/components/button'
import { Tick } from '../../../shared/components/inputs'
import { BulkRow } from './bulk-row'
import { bulkRows } from '../commands/bulk'
import type { BulkDraft } from '../commands/bulk'

export function BulkMissing({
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
  const rows = items.flatMap((item) => (item.row ? [{ ...item, row: item.row }] : []))
  const { defaults, activeCategories, other } = bulkDefaults(
    rows,
    statement,
    catalog,
    warning,
    preferences,
    defaultTime,
  )
  const [overrides, setOverrides] = useStatementDraft<Record<string, Partial<BulkDraft>>>('bulk', 'rows', {})
  const drafts = Object.fromEntries(
    rows.map(({ row }) => {
      const draft = { ...defaults[row.id], ...overrides[row.id] }
      // A category chosen here can be archived before the rows are added. Then it has to be chosen again.
      const offered = activeCategories.some(({ id }) => id === draft.category)
      return [row.id, offered ? draft : { ...draft, category: '' }]
    }),
  )
  const [ticked, setLink] = useStatementDraft('bulk', 'link', unlinked > 0 && !warning, false)
  const link = unlinked > 0 && ticked
  const [page, setPage] = useStatementDraft('bulk', 'page', 0, false)
  const at = Math.max(0, Math.min(page, Math.ceil(rows.length / pageSize) - 1)),
    start = at * pageSize
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const selected = rows.filter((x) => drafts[x.row.id].checked)
  const currentSum = selected.reduce((n, x) => n + (x.row.direction === 'credit' ? -x.row.amount : x.row.amount), 0)
  const enabled = !busy && !disabled
  function editRows(ids: string[], edit: Partial<BulkDraft>) {
    setOverrides((previous) => {
      const next = { ...previous }
      for (const row of ids) {
        const changes = { ...previous[row], ...edit }
        for (const field of Object.keys(changes) as (keyof BulkDraft)[])
          if (changes[field] === defaults[row][field]) delete changes[field]
        if (Object.keys(changes).length) next[row] = changes
        else delete next[row]
      }
      return next
    })
  }
  const update = (id: string, edit: Partial<BulkDraft>) => editRows([id], edit)
  const applyCategory = (item: (typeof rows)[number], category: string) => {
    editRows(sameShop(rows, item.row), { category })
  }
  const submit = async () => {
    if (!enabled || (!selected.length && !link)) return
    const built = bulkRows(selected, drafts)
    if ('invalid' in built) {
      setPage(Math.floor(rows.findIndex((x) => x.row.id === built.invalid) / pageSize))
      setError(
        'Check row ' +
          rowNumber(built.invalid) +
          '. Selected entries require a name and time; purchases also need a category.',
      )
      return
    }
    setBusy(true)
    setError('')
    try {
      if (await add(built.rows, link)) close()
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
        onSubmit={async (e) => {
          e.preventDefault()
          await submit()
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
            {rows.slice(start, start + pageSize).map((item) => (
              <BulkRow
                key={item.row.id}
                item={item}
                draft={drafts[item.row.id]}
                statement={statement}
                categories={activeCategories}
                other={other}
                enabled={enabled}
                shared={
                  item.autoKind === 'purchase' &&
                  rows.some(
                    (x) =>
                      x.row.id !== item.row.id &&
                      x.autoKind === 'purchase' &&
                      normalizeMerchant(x.row.description) === normalizeMerchant(item.row.description),
                  )
                }
                update={update}
                applyCategory={applyCategory}
              />
            ))}
          </div>
        )}
        {rows.length > pageSize && (
          <div className="review-pagination">
            <Button size="compact" disabled={!at || !enabled} onClick={() => setPage(at - 1)}>
              Previous preview rows
            </Button>
            <span>
              {start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length}
            </span>
            <Button
              size="compact"
              disabled={start + pageSize >= rows.length || !enabled}
              onClick={() => setPage(at + 1)}
            >
              Next preview rows
            </Button>
          </div>
        )}
        {!!unlinked && (
          <Tick checked={link} disabled={!enabled} onChange={(e) => setLink(e.target.checked)}>
            Verify {unlinked} matching {unlinked === 1 ? 'entry' : 'entries'} without changing the ledger
          </Tick>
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
              {selected.length} selected for {fmt(Math.abs(currentSum))} net {currentSum < 0 ? 'credit' : 'charge'}
            </p>
          )}
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" tone="primary" disabled={!enabled || (!selected.length && !link)}>
            {busy
              ? 'Saving…'
              : selected.length
                ? 'Add ' + selected.length + ' ' + (selected.length === 1 ? 'entry' : 'entries')
                : 'Confirm matches'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
