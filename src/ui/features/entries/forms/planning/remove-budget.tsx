import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { newId } from '../../../../../domain/core/math'
import { Confirm } from '../../../../shared/components/confirm'
import type { BeginEditorSave, ScreenProps } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { removeBudgetCommand } from '../../commands/journal'
import { Button } from '../../../../shared/components/button'

export function RemoveBudget({
  ledger,
  day,
  budget,
  after,
  beginSave,
}: {
  ledger: ScreenProps['ledger']
  day: ScreenProps['day']
  budget: { id: string }
  after: FormProps['after']
  beginSave: BeginEditorSave
}) {
  const [asking, setAsking] = useState(false),
    [id] = useState(newId)
  return (
    <div className="wide withdraw-statement">
      <Button tone="text" onClick={() => setAsking(true)}>
        <Trash2 size={15} /> Remove this budget
      </Button>
      {asking && (
        <Confirm
          title="Remove this budget?"
          action="Remove budget"
          danger
          beginSave={beginSave}
          close={() => setAsking(false)}
          run={async () => {
            await ledger.command(removeBudgetCommand(id, budget.id, day))
            after('Budget removed')
          }}
        >
          <p>Only the target goes. The spending it tracked stays in your book.</p>
        </Confirm>
      )}
    </div>
  )
}
