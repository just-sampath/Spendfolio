import { useState } from 'react'
import type { Entry } from '../../../../domain/core/model'
import { fmt, newId } from '../../../../domain/core/math'
import { Confirm } from '../../../shared/components/confirm'
import type { BeginEditorSave, ScreenProps } from '../../../shared/core/types'
import { deleteCommand } from '../commands/journal'

export function DeleteEntry({
  ledger,
  day,
  saved,
  entry,
  close,
  beginSave,
}: Pick<ScreenProps, 'ledger' | 'day' | 'saved'> & {
  entry: Entry
  close: () => void
  beginSave: BeginEditorSave
}) {
  const [id] = useState(newId)
  return (
    <Confirm
      title="Delete this entry?"
      action="Delete entry"
      danger
      beginSave={beginSave}
      close={close}
      run={async () => {
        await ledger.command(deleteCommand(id, entry.id, day))
        saved('Entry deleted. You can restore it from the end of Activity.')
      }}
    >
      <p>
        {entry.kind === 'purchase'
          ? fmt(entry.amount) + ' goes back to the accounts that paid.'
          : 'Its ' + fmt(entry.amount) + ' is taken out of every balance, bill and total.'}{' '}
        You can restore the entry for 30 days, from the end of Activity.
      </p>
    </Confirm>
  )
}
