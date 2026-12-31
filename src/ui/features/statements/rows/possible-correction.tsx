import { ReadNotice, useRead } from '../../../shared/components/reading'
import { useState } from 'react'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import type { Entry } from '../../../../domain/core/model'
import { fmt, sum } from '../../../../domain/core/math'
import { simpleAmountCorrection } from '../../../../domain/statements/statement-session'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import type { ScreenProps } from '../../../shared/core/types'
import { Button } from '../../../shared/components/button'
import { Tick } from '../../../shared/components/inputs'

export function PossibleCorrection({
  ledger,
  view,
  disabled,
  before,
  row,
  correct,
}: {
  ledger: ScreenProps['ledger']
  view: ReviewView
  disabled: boolean
  before: Entry
  row: StatementImportRow
  correct: () => Promise<boolean>
}) {
  const [checked, setChecked] = useState(false)
  const read = useRead(before.id, view.revision, async () =>
    Boolean(await simpleAmountCorrection(ledger, view.source, before.id)),
  )
  const allowed = read.updating ? undefined : read.value
  const amount = Math.abs(sum(before.legs.filter((x) => x.account === view.source.card).map((x) => x.delta)))
  return (
    <div className="notice">
      <strong>Is this the same purchase?</strong>
      <p>
        “{before.label}” was {fmt(amount)} in your book. The issuer printed {fmt(row.amount)}. Review the original
        before changing your entry.
      </p>
      {allowed === undefined ? (
        <ReadNotice read={read} loading="Checking whether this purchase can be corrected safely…" />
      ) : allowed ? (
        <>
          <Tick checked={checked} disabled={disabled} onChange={(e) => setChecked(e.target.checked)}>
            I checked that this is the same purchase.
          </Tick>
          <Button tone="primary" size="compact" disabled={disabled || !checked} onClick={() => correct()}>
            Change entry to {fmt(row.amount)}
          </Button>
        </>
      ) : (
        <p className="caption">
          This purchase cannot be corrected here. Review the original entry and any linked refunds, cashback, shared
          funding or EMI in Activity.
        </p>
      )}
    </div>
  )
}
