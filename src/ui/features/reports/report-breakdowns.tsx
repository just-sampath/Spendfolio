import { Globe2 } from 'lucide-react'
import { balances } from '../../../data/core/queries'
import type { ReportRollup } from '../../../data/reports/report-scope'
import { monthName } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { Money, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function MonthReport({
  rolls,
  spending,
  openMonth,
}: {
  rolls: ReportRollup[]
  /** Whether the report counts personal spending. */
  spending: boolean
  openMonth: (month: string) => void
}) {
  return (
    <Panel className="separate" title="Report by month">
      <ul className={spending ? 'simple-list aligned' : 'simple-list'}>
        {rolls.map((r) => (
          <li key={r.month}>
            <strong>{monthName(r.month)}</strong>
            {spending && <Money value={r.spend} />}
            <Button tone="text" onClick={() => openMonth(r.month)}>
              View entries
            </Button>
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
          ['Bank, cash and wallets', b.cash],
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
