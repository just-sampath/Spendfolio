import { dateName, fmt } from '../../../../domain/core/math'
import type { Catalog } from '../../../../domain/core/model'
import type { StatementImport, StatementImportRow } from '../../../../domain/statements/statement-import'
import { Button } from '../../../shared/components/button'
import { Select, TextInput, Tick, TimeInput } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import type { BulkDraft } from '../commands/bulk'
import { rowNumber, displayTime, printedTime } from '../review/review-labels'
import type { ValidatedRow } from '../review/review-labels'

export type MissingRow = ValidatedRow & { row: StatementImportRow }

export function BulkRow({
  item,
  draft: d,
  statement,
  categories,
  other,
  enabled,
  shared,
  update,
  applyCategory,
}: {
  item: MissingRow
  draft: BulkDraft
  statement: StatementImport
  categories: Catalog['categories']
  other: string
  enabled: boolean
  /** Another purchase on this list is from the same shop. */
  shared: boolean
  update: (id: string, edit: Partial<BulkDraft>) => void
  applyCategory: (item: MissingRow, category: string) => void
}) {
  const row = item.row
  return (
    <fieldset className="validate-draft">
      <legend>
        {row.description} (row {rowNumber(row.id)})
      </legend>
      <div className="validate-draft-top">
        <Tick
          checked={d.checked}
          disabled={!enabled}
          aria-label={'Add row ' + rowNumber(row.id) + ': ' + row.description}
          onChange={(e) => update(row.id, { checked: e.target.checked })}
        >
          Add row {rowNumber(row.id)}
        </Tick>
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
          <TimeInput
            aria-label={'Time for ' + row.description + ' on row ' + rowNumber(row.id)}
            value={d.time}
            onChange={(e) => update(row.id, { time: e.target.value, timeFilled: false })}
            disabled={!enabled || !d.checked}
            required={d.checked}
          />
        </Field>
        <Field label="Name">
          <TextInput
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
              item.preset?.category && item.preset.category !== other ? 'Used last time for this merchant' : undefined
            }
          >
            <Select
              aria-label={'Category for ' + row.description + ' on row ' + rowNumber(row.id)}
              value={d.category}
              onChange={(e) => update(row.id, { category: e.target.value })}
              disabled={!enabled || !d.checked}
              required={d.checked}
            >
              <option value="">Choose a category</option>
              {categories.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <div className="validate-draft-kind">
            <span>Entry type</span>
            <strong>{item.autoKind === 'fees' ? 'Interest & fees' : 'Cashback'}</strong>
          </div>
        )}
      </div>
      {shared && d.category && (
        <Button size="compact" disabled={!enabled || !d.checked} onClick={() => applyCategory(item, d.category)}>
          Use this category on other rows from this shop
        </Button>
      )}
    </fieldset>
  )
}
