import { useMemo } from 'react'
import { ArrowDownToLine } from 'lucide-react'
import type { Filters } from '../../../data/core/queries'
import { allMeasures, reportCsv, reportTotals } from '../../../data/reports/report-scope'
import type { ReportMeasure } from '../../../data/reports/report-scope'
import { dateName, dayInRange, monthEnd, trailingSixMonths } from '../../../domain/core/math'
import { download } from '../../shared/device/download'
import { Section } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { useRollupRead } from '../../shared/components/rollup-read'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'
import { BalanceBreakdown, MonthReport } from './report-breakdowns'
import { CashFlow, CategorySpending, ReportFigures, RewardBenefits } from './report-figures'
import { ReportScopeForm } from './report-scope-form'

const reportDateLabel = (date: string, emptyLabel: string) =>
  date ? (dayInRange(date) ? dateName(date, true) : 'Date incomplete') : emptyLabel

/** One month of the report range. A blank From or Through does not narrow the month. */
export function journalRange(month: string, range: { from: string; through: string }) {
  const first = month + '-01',
    last = monthEnd(month)
  return {
    from: first > range.from ? first : range.from,
    through: range.through && range.through < last ? range.through : last,
  }
}

export function Reports(p: ScreenProps) {
  const [view, setView] = useScreenState<'spending' | 'cash' | 'report'>('view', 'report')
  const [range, setRange] = useScreenState('report-range', () => ({
    from: trailingSixMonths(p.month)[0] + '-01',
    through: monthEnd(p.month),
  }))
  const throughValid = dayInRange(range.through)
  const incompleteDate = Boolean((range.from && !dayInRange(range.from)) || (range.through && !throughValid))
  const chartMonth = throughValid ? range.through.slice(0, 7) : p.month
  const [accountIds, setAccountIds] = useScreenState<string[]>('report-accounts', []),
    [measures, setMeasures] = useScreenState<ReportMeasure[]>('report-measures', allMeasures),
    [merchant, setMerchant] = useScreenState('report-merchant', '')
  const filters = useMemo<Filters>(
    () => ({ ...range, accounts: accountIds, report: true, measures, merchant: merchant || undefined }),
    [range, accountIds, measures, merchant],
  )
  const read = useRollupRead(p.ledger, incompleteDate ? undefined : JSON.stringify(filters), p.rev, filters)
  const rolls = read.value
  const figures = rolls ? reportTotals(rolls) : undefined
  const exportTotals = () => {
    if (!rolls || read.updating) return
    download(new Blob([reportCsv(rolls)], { type: 'text/csv' }), 'spendfolio-report.csv')
  }
  return (
    <>
      <Section
        eyebrow="THE BIG PICTURE"
        title="Insights"
        description="Look back over your cash flow, category spending and account composition."
        action={
          <Button disabled={!rolls?.length || read.updating} onClick={exportTotals}>
            <ArrowDownToLine size={17} /> Export totals CSV
          </Button>
        }
      />
      <div className="segmented insights-tabs" role="group" aria-label="Insight view">
        {(['spending', 'cash', 'report'] as const).map((v, i) => (
          <Button tone="bare" key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {['Spending', 'Cash flow', 'Report builder'][i]}
          </Button>
        ))}
      </div>
      {view !== 'report' && (
        <p className="caption insights-scope">
          {reportDateLabel(range.from, 'Start')} – {reportDateLabel(range.through, 'End')} ·{' '}
          {accountIds.length ? accountIds.length + ' selected accounts' : 'All accounts'}
          {merchant ? ' · ' + merchant : ''}. Change the scope in Report builder.
        </p>
      )}
      {view === 'report' && (
        <ReportScopeForm
          range={range}
          setRange={setRange}
          merchant={merchant}
          setMerchant={setMerchant}
          accountIds={accountIds}
          setAccountIds={setAccountIds}
          measures={measures}
          setMeasures={setMeasures}
          merchants={p.data.catalog.merchants}
          accounts={p.data.accounts}
          monthsCovered={rolls && !read.updating ? rolls.length : undefined}
        />
      )}
      {incompleteDate ? (
        <p className="notice error" role="status">
          Choose a valid date.
        </p>
      ) : (
        <ReadNotice read={read} loading="Preparing report on this device…" updating="Updating totals…" />
      )}
      {view !== 'cash' && figures && <ReportFigures totals={figures} />}
      <div className="insights-results">
        {view !== 'cash' && figures && (
          <RewardBenefits savings={figures.rewardSavings} credits={figures.rewardCredits} />
        )}
        {view !== 'spending' && (
          <CashFlow
            rolls={rolls}
            month={chartMonth}
            fromMonth={dayInRange(range.from) ? range.from.slice(0, 7) : undefined}
            totals={view === 'cash' ? figures : undefined}
          />
        )}
        {view !== 'cash' && rolls && (
          <CategorySpending
            rolls={rolls}
            categories={p.data.catalog.categories}
            updating={read.updating}
            openCategory={(category) =>
              p.navigate('activity', { ...range, accounts: accountIds, merchant: merchant || undefined, category })
            }
          />
        )}
      </div>
      {view === 'report' && !incompleteDate && (
        <>
          {rolls && (
            <MonthReport
              rolls={rolls}
              openMonth={(month) =>
                p.navigate('activity', {
                  accounts: accountIds,
                  merchant: merchant || undefined,
                  ...journalRange(month, range),
                })
              }
            />
          )}
          <BalanceBreakdown accounts={p.data.accounts} />
        </>
      )}
    </>
  )
}
