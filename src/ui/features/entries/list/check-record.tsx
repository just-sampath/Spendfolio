import type { Reconciliation } from '../../../../domain/core/model'
import { entryNow } from '../../../../data/core/queries'
import { Badge, Money } from '../../../shared/components/panels'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import { voidedNames } from '../../../shared/core/labels'
import type { ScreenProps } from '../../../shared/core/types'
import { Button } from '../../../shared/components/button'

/** A saved balance check or valuation, marked when its posting no longer counts. */
export function CheckRecord({
  ledger,
  rev,
  inspect,
  record,
  title,
  detail,
  open,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'inspect'> & {
  record: Reconciliation
  title: string
  detail: string
  open: string
}) {
  const read = useRead(record.entry, rev, () => entryNow(ledger, record.entry!))
  const entry = read.value
  const gone = entry?.voided?.how
  const recordName = record.mode === 'valuation' ? 'valuation entry' : 'balance check'
  return (
    <li className={gone ? 'voided' : undefined}>
      <div>
        <strong>{title}</strong>
        <small>
          {gone && <Badge>{voidedNames[gone]}</Badge>} {detail}
        </small>
        <ReadNotice
          read={read}
          loading={'Reading the ' + recordName + '…'}
          updating={'Updating the ' + recordName + '…'}
        />
      </div>
      <Money value={record.change} />
      {entry && (
        <Button tone="text" onClick={() => inspect(entry)}>
          {open}
        </Button>
      )}
    </li>
  )
}
