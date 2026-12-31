import type { ReportRollup, reportTotals } from '../../../data/reports/report-scope'
import { sum } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { Bars, CashChartLegend } from '../../shared/components/cash-chart'
import { CategoryIcon } from '../../shared/components/category-icon'
import { Empty, LedgerSum, Money, Panel } from '../../shared/components/panels'
import { iconStyle } from '../../shared/components/tint'
import type { ScreenProps } from '../../shared/core/types'

type ReportTotals = ReturnType<typeof reportTotals>

export function ReportFigures({ totals }: { totals: ReportTotals }) {
  return (
    <>
      <dl className="report-lead-figures">
        <div>
          <dt>Income</dt>
          <dd>
            <Money value={totals.income} />
          </dd>
        </div>
        <div>
          <dt>Personal spending</dt>
          <dd>
            <Money value={totals.spend} />
          </dd>
        </div>
        <div>
          <dt>Income less personal spending</dt>
          <dd>
            <Money value={totals.net} />
          </dd>
        </div>
      </dl>
      <dl className="report-secondary-figures">
        {[
          { label: 'Cashback', value: totals.cashback },
          { label: 'Refunds', value: totals.refund },
          { label: 'Purchase reimbursements', value: totals.reimbursements },
          { label: 'Earmarked loan contributions', value: totals.loanContributions },
          { label: 'Net liquid cash flow', value: totals.cashFlow },
        ].map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Money value={value} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="caption">
        Purchase reimbursements collect shares already excluded from personal spending. Earmarked loan contributions are
        not income. Income less personal spending uses the selected measures. Cash flow counts actual liquid-account
        movements, excluding opening balances and adjustments.
      </p>
    </>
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
      {rolls && <CashChartLegend />}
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
              <Button tone="bare" onClick={() => openCategory(c.id)} aria-label={'View journal for ' + c.name}>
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
