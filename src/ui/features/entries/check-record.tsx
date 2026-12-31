import type { Reconciliation } from '../../../domain/model'
import { entryNow } from '../../../data/queries'
import { Badge, Money } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { voidedNames } from '../../shared/labels'
import type { ScreenProps } from '../../shared/types'

/** A saved balance check or valuation, marked when its posting no longer counts. */
export function CheckRecord({
  p,
  record,
  title,
  detail,
  open,
}: {
  p: ScreenProps
  record: Reconciliation
  title: string
  detail: string
  open: string
}) {
  const read = useRead(record.entry, p.rev, () => entryNow(p.ledger, record.entry!))
  const entry = read.value
  const gone = entry?.voided?.how
  return (
    <li className={gone ? 'voided' : undefined}>
      <div>
        <strong>{title}</strong>
        <small>
          {gone && <Badge>{voidedNames[gone]}</Badge>} {detail}
        </small>
        <ReadNotice read={read} loading="Reading the balance check…" updating="Updating the balance check…" />
      </div>
      <Money value={record.change} />
      {entry && (
        <button className="text-button" onClick={() => p.inspect(entry)}>
          {open}
        </button>
      )}
    </li>
  )
}
