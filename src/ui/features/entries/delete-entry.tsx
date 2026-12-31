import { useState } from 'react'
import type { Entry } from '../../../domain/model'
import { fmt, newId } from '../../../domain/math'
import { Confirm } from '../../shared/components/confirm'
import type { BeginEditorSave, ScreenProps } from '../../shared/types'

export function DeleteEntry({
  ledger,
  day,
  saved,
  entry,
  close,
  beginSave,
}: {
  ledger: ScreenProps['ledger']
  day: ScreenProps['day']
  saved: ScreenProps['saved']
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
        await ledger.command({ id, type: 'delete', entry: entry.id, day: day, label: 'Delete entry' })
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
