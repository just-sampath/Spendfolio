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
  laterCharge?: { amount: number; day: string }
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
        className="schedule-table repayment-schedule"
        role="region"
        aria-label="Instalment schedule, scroll to see all columns"
        tabIndex={0}
      >
        <table className="repayment-columns" aria-label="Instalment schedule">
          <thead>
            <tr>
              <th scope="col">{card ? 'Due / posted' : 'Due date'}</th>
              {rows[0].parts.map(({ label }) => (
                <th className="schedule-amount" scope="col" key={label}>
                  {label}
                </th>
              ))}
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <time dateTime={row.due}>{dateName(row.due, true)}</time>
                  {row.dates?.map((detail) => (
                    <small key={detail}>{detail}</small>
                  ))}
                </th>
                {row.parts.map((part, index) => (
                  <td className="schedule-amount" key={part.label}>
                    <Money value={part.amount} />
                    {part.detail && <small>{part.detail}</small>}
                    {index === row.parts.length - 1 && row.laterCharge && (
                      <small className="schedule-later-charge">
                        GST on later bill <Money value={row.laterCharge.amount} />
                        <small>Expense dated {dateName(row.laterCharge.day, true)}</small>
                      </small>
                    )}
                  </td>
                ))}
                <td>
                  <div className="repayment-actions">
                    <Badge tone={row.settled ? 'green' : 'soft'}>{row.status}</Badge>
                    {row.action}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-repayments" aria-label="Instalment schedule">
        {rows.map((row) => (
          <details className="repayment-disclosure" key={row.id}>
            <summary>
              <time dateTime={row.due}>{dateName(row.due, true)}</time>
              <Money value={row.total} />
              <Badge tone={row.settled ? 'green' : 'soft'}>{row.status}</Badge>
              {row.laterCharge && (
                <span className="repayment-later-charge">
                  GST on later bill <Money value={row.laterCharge.amount} />
                </span>
              )}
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
              {row.laterCharge && <p>Later-bill GST expense dated {dateName(row.laterCharge.day, true)}.</p>}
              {row.action}
            </div>
          </details>
        ))}
      </div>
    </>
  )
}
