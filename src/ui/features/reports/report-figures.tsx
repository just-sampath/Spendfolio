import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import type { ReportRollup, reportTotals } from '../../../data/reports/report-scope'
import { sum } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'
import { Bars } from '../../shared/components/cash-chart'
import { CategoryIcon } from '../../shared/components/category-icon'
import { Empty, LedgerSum, Money, Panel } from '../../shared/components/panels'
import { iconStyle } from '../../shared/components/tint'
import type { ScreenProps } from '../../shared/core/types'

type ReportTotals = ReturnType<typeof reportTotals>

export function ReportFigures({ totals }: { totals: ReportTotals }) {
  return (
    <>
      <div className="number-band">
        <div>
          <small>Income in period</small>
          <Money value={totals.income} />
        </div>
        <div>
          <small>Personal spending</small>
          <Money value={totals.spend} />
        </div>
        <div>
          <small>Cashback</small>
          <Money value={totals.cashback} />
        </div>
        <div>
          <small>Refunds</small>
          <Money value={totals.refund} />
        </div>
      </div>
      <div className="number-band">
        <div>
          <small>Purchase reimbursements</small>
          <Money value={totals.reimbursements} />
        </div>
        <div>
          <small>Net income less personal spending</small>
          <Money value={totals.net} />
        </div>
        <div>
          <small>Loan contributions (not income)</small>
          <Money value={totals.loanContributions} />
        </div>
        <div>
          <small>Net liquid cash flow</small>
          <Money value={totals.cashFlow} />
        </div>
      </div>
      <p className="caption">
        Reimbursements are collections of purchase shares, not income or a second reduction of personal spending. Net
        income less personal spending includes only the checked income and spending measures; the cash flow shows actual
        liquid account movements of matching entries, excluding opening balances and adjustments. Earmarked external
        loan contributions are reported separately and never as salary or ordinary income.
      </p>
    </>
  )
}

export function RewardBenefits({ savings, credits }: { savings: number; credits: number }) {
  return (
    <Panel title="Realised reward benefits" className="separate">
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
    <Panel title="Cash flow" eyebrow="LAST SIX MONTHS IN RANGE" className="chart-panel">
      <Bars rolls={rolls} month={month} fromMonth={fromMonth} large />
      <p className="caption">
        <ArrowDownLeft size={15} /> Green: cash in <ArrowUpRight size={15} /> Slate: cash out
      </p>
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
    <Panel title="Where you spent" eyebrow="PERSONAL SHARE, NET OF REFUNDS">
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
