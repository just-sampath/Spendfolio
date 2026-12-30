import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { newId } from '../../../../domain/math'
import { Confirm } from '../entry-parts'
import type { BeginEditorSave, ScreenProps } from '../../../shared/types'
import type { FormProps } from './form-shell'

export function RemoveBudget({
  p,
  budget,
  after,
  beginSave,
}: {
  p: ScreenProps
  budget: { id: string }
  after: FormProps['after']
  beginSave: BeginEditorSave
}) {
  const [asking, setAsking] = useState(false),
    [id] = useState(newId)
  return (
    <div className="wide withdraw-statement">
      <button type="button" className="text-button" onClick={() => setAsking(true)}>
        <Trash2 size={15} /> Remove this budget
      </button>
      {asking && (
        <Confirm
          title="Remove this budget?"
          action="Remove budget"
          danger
          beginSave={beginSave}
          close={() => setAsking(false)}
          run={async () => {
            await p.ledger.command({ id, type: 'remove-budget', budget: budget.id, day: p.day, label: 'Remove budget' })
            after('Budget removed')
          }}
        >
          <p>Only the target goes. The spending it tracked stays in your book.</p>
        </Confirm>
      )}
    </div>
  )
}
