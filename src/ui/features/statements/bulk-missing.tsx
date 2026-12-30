import { isTime, dateName, fmt } from '../../../domain/math'
import { useState } from 'react'
import type { Catalog } from '../../../domain/model'
import type { StatementImport } from '../../../domain/statement-import'
import { normalizeMerchant } from '../../../domain/statement-validation'
import type { BulkStatementRow } from '../../../domain/statement-session'
import type { StatementValidation } from '../../../domain/statement-validation'
import { Field } from '../../shared/components/panels'
import { Modal } from '../../shared/components/dialog'
import { useStatementDraft } from './statement-drafts'
import { pageSize, rowNumber, displayTime, printedTime } from './statement-validate'
import type { ValidatedRow } from './statement-validate'

type Draft = { checked: boolean; time: string; name: string; category: string; timeFilled: boolean }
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
