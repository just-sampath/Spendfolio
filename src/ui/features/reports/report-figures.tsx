import { reportHas } from '../../../data/reports/report-scope'
import type { ReportMeasure, ReportRollup, ReportTotals } from '../../../data/reports/report-scope'
import { sum } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { Bars } from '../../shared/components/cash-chart'
import { CategoryIcon } from '../../shared/components/category-icon'
import { Empty, LedgerSum, Money, Panel } from '../../shared/components/panels'
import { iconStyle } from '../../shared/components/tint'
import type { ScreenProps } from '../../shared/core/types'

/** The three figures that answer where the money went, less any that the report leaves out. */
export function ReportFigures({ totals, measures }: { totals: ReportTotals; measures: ReportMeasure[] }) {
  const shown = (
    [
      ['Income', 'income'],
      ['Personal spending', 'spend'],
      ['Income less personal spending', 'net'],
    ] as const
  ).filter(([, figure]) => reportHas(figure, measures))
  if (!shown.length) return null
  return (
    <div className="number-band">
      {shown.map(([label, figure]) => (
        <div key={figure}>
          <small>{label}</small>
          <Money value={totals[figure]} />
        </div>
      ))}
    </div>
  )
}

export function OtherFigures({ totals, measures }: { totals: ReportTotals; measures: ReportMeasure[] }) {
  return (
    <Panel title="Also in this period">
      <ul className="simple-list">
        {(
          [
            ['Refunds', 'refund'],
            ['Cashback', 'cashback'],
            ['Purchase reimbursements', 'reimbursements'],
            ['Loan contributions', 'loanContributions'],
            ['Net liquid cash flow', 'cashFlow'],
          ] as const
        )
          .filter(([, figure]) => reportHas(figure, measures))
          .map(([label, figure]) => (
            <li key={figure}>
              <span>{label}</span>
              <Money value={totals[figure]} />
            </li>
          ))}
      </ul>
      <p className="caption">
        Reimbursements and loan contributions are not income, and reimbursements do not lower your spending a second
        time. Cash flow leaves out opening balances and adjustments.
      </p>
    </Panel>
  )
}

export function RewardBenefits({ savings, credits }: { savings: number; credits: number }) {
  return (
    <Panel title="Rewards received" className="separate">
      <div className="number-band halved">
        <div>
          <small>Checkout reward savings</small>
          <Money value={savings} />
        </div>
        <div>
          <small>Issuer reward statement credits</small>
          <Money value={credits} />
        </div>
      </div>
      <p className="caption">
        Checkout savings are already reflected in net actual spending and are not new income or cash movements. Issuer
        reward credits are actual posted card benefits, not direct cashback.
      </p>
    </Panel>
  )
}

export function CashFlow({
  rolls,
  month,
  fromMonth,
  totals,
}: {
  rolls: ReportRollup[] | undefined
  month: string
  fromMonth: string | undefined
  /** Given only to the view that also writes the sum out. */
  totals: ReportTotals | undefined
}) {
  return (
    <Panel title="Cash flow" caption="Last six months of the range" className="chart-panel">
      <Bars rolls={rolls} month={month} fromMonth={fromMonth} large />
      {totals && (
        <LedgerSum
          label="Net liquid cash flow"
          lines={[
            { label: 'Cash in', value: totals.cashIn },
            { label: 'Cash out', value: totals.cashOut, operator: '−' },
            { label: 'Net liquid cash flow', value: totals.cashFlow, operator: '=' },
          ]}
        />
      )}
    </Panel>
  )
}

export function CategorySpending({
  rolls,
  categories,
  updating,
  openCategory,
}: {
  rolls: ReportRollup[]
  categories: ScreenProps['data']['catalog']['categories']
  updating: boolean
  openCategory: (category: string) => void
}) {
  const totals = categories
    .map((c) => ({ ...c, amount: sum(rolls.map((r) => r.categories[c.id] ?? 0)) }))
    .filter((c) => c.amount !== 0)
    .sort((a, b) => b.amount - a.amount)
  const maximum = Math.max(1, ...totals.map((c) => Math.abs(c.amount)))
  return (
    <Panel title="Where you spent" caption="Your share, after refunds">
      {totals.length ? (
        <ul className="budget-list report-cats">
          {totals.map((c) => (
            <li key={c.id}>
              <Button tone="bare" onClick={() => openCategory(c.id)} aria-label={'View entries for ' + c.name}>
                <span className="entry-icon" style={iconStyle(c.tint)}>
                  <CategoryIcon name={c.icon} />
                </span>
                <strong>{c.name}</strong>
                <Money value={c.amount} />
              </Button>
              <div className="progress">
                <span style={{ width: (Math.abs(c.amount) / maximum) * 100 + '%', background: c.tint }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        !updating && <Empty title="No category spending here" description="Try a range with expense entries." />
      )}
    </Panel>
  )
}
