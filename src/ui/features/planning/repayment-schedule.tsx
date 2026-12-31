import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { dateName } from '../../../domain/core/math'
import { Badge, Money } from '../../shared/components/panels'
import './repayment-schedule.css'

type AmountPart = { label: string; amount: number; detail?: string }

export type RepaymentRow = {
  id: string
  due: string
  total: number
  dates?: string[]
  parts: AmountPart[]
  status: string
  settled: boolean
  action?: ReactNode
}

/**
 * The wide table and compact disclosures use the same amounts and actions.
 * CSS exposes just one layout at a time, including to assistive technology.
 */
export function RepaymentSchedule({ rows, card = false }: { rows: RepaymentRow[]; card?: boolean }) {
  if (!rows.length) return <p className="muted">No scheduled instalments.</p>
  return (
    <>
      <div
        className={'schedule-table repayment-schedule' + (card ? ' card-schedule' : '')}
        role="table"
        aria-label="Instalment schedule"
      >
        <div className="schedule-cols schedule-heading" role="row">
          <span role="columnheader">{card ? 'Due / posted' : 'Due date'}</span>
          {rows[0].parts.map(({ label }) => (
            <span className="schedule-amount" key={label} role="columnheader">
              {label}
            </span>
          ))}
          <span role="columnheader">Status</span>
        </div>
        {rows.map((row) => (
          <div className="schedule-cols" role="row" key={row.id}>
            <strong role="cell">
              <time dateTime={row.due}>{dateName(row.due, true)}</time>
              {row.dates?.map((detail) => (
                <small key={detail}>{detail}</small>
              ))}
            </strong>
            {row.parts.map((part) => (
              <span className="schedule-amount" role="cell" key={part.label}>
                <Money value={part.amount} />
                {part.detail && <small>{part.detail}</small>}
              </span>
            ))}
            <span className="repayment-actions" role="cell">
              <Badge tone={row.settled ? 'green' : 'soft'}>{row.status}</Badge>
              {row.action}
            </span>
          </div>
        ))}
      </div>
      <div className="mobile-repayments" aria-label="Instalment schedule">
        {rows.map((row) => (
          <details className="repayment-disclosure" key={row.id}>
            <summary>
              <time dateTime={row.due}>{dateName(row.due, true)}</time>
              <Money value={row.total} />
              <Badge tone={row.settled ? 'green' : 'soft'}>{row.status}</Badge>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="repayment-details">
              {row.dates?.map((detail) => (
                <p key={detail}>{detail}</p>
              ))}
              <dl>
                {row.parts.map((part) => (
                  <div key={part.label}>
                    <dt>
                      {part.label}
                      {part.detail && <small>{part.detail}</small>}
                    </dt>
                    <dd>
                      <Money value={part.amount} />
                    </dd>
                  </div>
                ))}
              </dl>
              {row.action}
            </div>
          </details>
        ))}
      </div>
    </>
  )
}
