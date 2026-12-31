import { Globe2 } from 'lucide-react'
import { balances } from '../../../data/core/queries'
import type { ReportRollup } from '../../../data/reports/report-scope'
import { monthName } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { Money, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function MonthReport({ rolls, openMonth }: { rolls: ReportRollup[]; openMonth: (month: string) => void }) {
  return (
    <Panel className="separate aligned-panel" title="Report by month">
      <ul className="simple-list aligned-list">
        {rolls.map((r) => (
          <li key={r.month}>
            <strong className="aligned-name">{monthName(r.month)}</strong>
            <Money value={r.spend} className="aligned-amount" />
            <div className="aligned-actions">
              <Button
                tone="text"
                aria-label={'View all entry types in ' + monthName(r.month)}
                onClick={() => openMonth(r.month)}
              >
                View all entry types
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function BalanceBreakdown({ accounts }: { accounts: ScreenProps['data']['accounts'] }) {
  const b = balances(accounts)
  return (
    <Panel
      className="separate"
      title="Balance breakdown"
      caption="Balances today, not at the end of the range"
      action={<Globe2 className="subtle-icon" size={22} />}
    >
      <ul className="simple-list">
        {[
          ['Liquid accounts', b.cash],
          ['Holdings', b.holdings],
          ['Credit card balances', b.cards],
          ['Loan balances', b.loans],
          ['People owe you', b.receivable],
          ['You owe people', -b.payable],
          ['Net worth', b.net],
        ].map(([name, v]) => (
          <li key={name}>
            <strong>{name}</strong>
            <Money value={Number(v)} />
          </li>
        ))}
      </ul>
    </Panel>
  )
}
