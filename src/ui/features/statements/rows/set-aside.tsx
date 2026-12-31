import type { Dispatch, SetStateAction } from 'react'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import { Button } from '../../../shared/components/button'
import { Select, TextInput } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import type { Save } from '../review/review-labels'

export function SetAside({
  row,
  later,
  setLater,
  reason,
  setReason,
  disabled,
  save,
}: {
  row: StatementImportRow
  later: 'defer' | 'skip'
  setLater: Dispatch<SetStateAction<'defer' | 'skip'>>
  reason: string
  setReason: Dispatch<SetStateAction<string>>
  disabled: boolean
  save: Save
}) {
  return (
    <form
      autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!disabled && reason.trim())
          await save({ type: 'dismiss', row: row.id, mode: later, reason }, 'Review decision saved. No money moved.')
      }}
      className="review-later"
    >
      <Field label="Review decision">
        <Select value={later} disabled={disabled} onChange={(e) => setLater(e.target.value as 'defer' | 'skip')}>
          <option value="defer">Defer until I have more details</option>
          <option value="skip">Skip this line with a reason</option>
        </Select>
      </Field>
      <Field label="Reason">
        <TextInput
          maxLength={260}
          required
          value={reason}
          disabled={disabled}
          onChange={(e) => setReason(e.target.value)}
          placeholder="For example, issuer type is unclear"
        />
      </Field>
      <p className="caption">
        Skipped and deferred rows remain unresolved. Neither action posts or makes a bill reconciled.
      </p>
      <div className="form-actions">
        <Button type="submit" tone="primary" disabled={disabled || !reason.trim()}>
          {later === 'defer' ? 'Defer row' : 'Skip row'}
        </Button>
      </div>
    </form>
  )
}
