import { ArrowDownLeft, ArrowRight, ArrowUpRight } from 'lucide-react'
import { addMonths, FIRST_MONTH, monthName, sum, trailingSixMonths } from '../../../domain/core/math'
import { changeInPercent } from '../../../domain/planning/upcoming'
import { Button } from '../../shared/components/button'
import { Bars } from '../../shared/components/cash-chart'
import { Money, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

/** A month that is still being read, or failed, has no figure to show. */
const MonthAmount = ({ missing, value }: { missing: boolean; value: number }) =>
  missing ? '—' : <Money value={value} />

export function MonthReview({
  months,
  month,
  missingMonth,
  navigate,
  open,
}: {
  months: ScreenProps['data']['months']
  month: string
  missingMonth: boolean
  navigate: ScreenProps['navigate']
  open: ScreenProps['open']
}) {
  const previousMonth = month > FIRST_MONTH ? addMonths(month + '-01', -1).slice(0, 7) : undefined
  const roll = months.find((r) => r.month === month),
    old = months.find((r) => r.month === previousMonth)
  const compare = missingMonth ? null : changeInPercent(roll?.spend, old?.spend)
  const plottedMonths = new Set(trailingSixMonths(month))
  const emptyCashFlow =
    !missingMonth && !months.some((row) => plottedMonths.has(row.month) && (row.cashIn !== 0 || row.cashOut !== 0))
  return (
    <div className="today-trends">
      <div className="today-metrics">
        <div className="today-section-head">
          <h2>Month in review</h2>
          <Button tone="text" onClick={() => navigate('reports')}>
            See insights <ArrowRight size={15} />
          </Button>
        </div>
        <p className="muted">Personal spending and income for {monthName(month)}</p>
        <div className="summary-rail">
          <div>
            <span>Personal spending</span>
            <strong>
              <MonthAmount missing={missingMonth} value={roll?.spend ?? 0} />
            </strong>
            {compare !== null && (
              <small>
                {compare === 0 ? 'Flat vs prior month' : (compare > 0 ? '+' : '') + compare + '% vs prior month'}
              </small>
            )}
          </div>
          <div>
            <span>Income</span>
            <strong>
              <MonthAmount missing={missingMonth} value={roll?.income ?? 0} />
            </strong>
            <small>Excludes reimbursements</small>
          </div>
          <div>
            <span>Refunds &amp; cashback</span>
            <strong>
              <MonthAmount missing={missingMonth} value={sum([roll?.refund ?? 0, roll?.cashback ?? 0])} />
            </strong>
            <small>Tracked separately</small>
          </div>
        </div>
      </div>
      <Panel
        className="chart-panel today-list"
        title="Cash flow"
        action={
          <Button tone="icon" className="plain" aria-label="Open reports" onClick={() => navigate('reports')}>
            <ArrowUpRight size={20} />
          </Button>
        }
      >
        {emptyCashFlow ? (
          <div className="cash-flow-empty">
            <p>No cash moved in these months.</p>
            <Button onClick={() => open({ kind: 'entry' })}>Add an entry</Button>
          </div>
        ) : (
          <>
            <div className="flow-totals">
              <div>
                <small>
                  <ArrowDownLeft size={14} /> In
                </small>
                <strong>
                  <MonthAmount missing={missingMonth} value={roll?.cashIn ?? 0} />
                </strong>
              </div>
              <div>
                <small>
                  <ArrowUpRight size={14} /> Out
                </small>
                <strong>
                  <MonthAmount missing={missingMonth} value={roll?.cashOut ?? 0} />
                </strong>
              </div>
            </div>
            <Bars rolls={missingMonth ? undefined : months} month={month} />
            <div className="chart-foot">
              <span>
                <span className="dot green-dot" /> Cash in
              </span>
              <span>
                <span className="dot violet-dot" /> Cash out
              </span>
              <small>{monthName(month)}</small>
            </div>
          </>
        )}
      </Panel>
    </div>
  )
}
