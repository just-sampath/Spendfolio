import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { Statement } from '../../../../domain/model'
import { newId } from '../../../../domain/math'
import { Confirm } from '../../../shared/components/confirm'
import type { BeginEditorSave, ScreenProps } from '../../../shared/types'
import type { FormProps } from './form-shell'
import { Button } from '../../../shared/components/button'

export function WithdrawStatement({
  ledger,
  day,
  statement,
  after,
  beginSave,
}: {
  ledger: ScreenProps['ledger']
  day: ScreenProps['day']
  statement: Statement
  after: FormProps['after']
  beginSave: BeginEditorSave
}) {
  const [asking, setAsking] = useState(false),
    [id] = useState(newId)
  return (
    <div className="wide withdraw-statement">
      <Button tone="text" onClick={() => setAsking(true)}>
        <Trash2 size={15} /> Withdraw this statement
      </Button>
      {asking && (
        <Confirm
          title="Withdraw this statement?"
          action="Withdraw statement"
          danger
          beginSave={beginSave}
          close={() => setAsking(false)}
          run={async () => {
            await ledger.command({
              id,
              type: 'statement-withdraw',
              statement: statement.id,
              day: day,
              label: 'Withdraw statement',
            })
            after('Statement withdrawn')
          }}
        >
          <p>
            {statement.name} leaves every total and its dates become free for the right statement. Your purchases and
            payments stay as they are, and any rounding it posted is taken back.
            {statement.creditApplied || statement.sameDayPayment
              ? ' Credits and closing-day payments that you counted towards it come off, so count them again from their own pages once the right statement is in.'
              : ''}
          </p>
        </Confirm>
      )}
    </div>
  )
}
