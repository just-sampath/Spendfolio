import { useId, useMemo } from 'react'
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
import './reports.css'

type ReportRange = { from: string; through: string }

function describeRange(range: ReportRange) {
  const { from, through } = range
  if (!from && !through) return 'All dates'
  if (!from) return 'Through ' + dateName(through, true)
  if (!through) return 'From ' + dateName(from, true)
  return from === through ? dateName(from, true) : dateName(from, true) + ' to ' + dateName(through, true)
}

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
  const [view, setView] = useScreenState<'spending' | 'cash' | 'report'>('view', 'spending')
  const [customRange, setCustomRange] = useScreenState<ReportRange | undefined>('report-range', undefined)
  // Insights has its own dates. A global month selected elsewhere is not this report's scope.
  const currentMonth = p.day.slice(0, 7)
  const range = useMemo<ReportRange>(
    () =>
      customRange ?? {
        from: (view === 'spending' ? currentMonth : trailingSixMonths(currentMonth)[0]) + '-01',
        through: monthEnd(currentMonth),
      },
    [customRange, currentMonth, view],
  )
  const dateError =
    (range.from && !dayInRange(range.from)) || (range.through && !dayInRange(range.through))
      ? 'Choose a valid date.'
      : range.from && range.through && range.from > range.through
        ? 'Through must be on or after From.'
        : ''
  const scopeId = useId()
  const [accountIds, setAccountIds] = useScreenState<string[]>('report-accounts', []),
    [measures, setMeasures] = useScreenState<ReportMeasure[]>('report-measures', allMeasures),
    [merchant, setMerchant] = useScreenState('report-merchant', '')
  const filters = useMemo<Filters>(
    () => ({ ...range, accounts: accountIds, report: true, measures, merchant: merchant || undefined }),
    [range, accountIds, measures, merchant],
  )
  const read = useRollupRead(p.ledger, dateError ? undefined : JSON.stringify(filters), p.rev, filters)
  const rolls = read.value
  const figures = rolls ? reportTotals(rolls) : undefined
  const chartMonth = range.through
    ? range.through.slice(0, 7)
    : [range.from.slice(0, 7), rolls?.at(-1)?.month ?? '', currentMonth].sort()[2]
  const exportTotals = () => {
    if (dateError || !rolls?.length || read.updating) return
    download(new Blob([reportCsv(rolls)], { type: 'text/csv' }), 'spendfolio-report.csv')
  }
  return (
    <>
      <Section title="Insights" />
      <div className="segmented insights-tabs" role="group" aria-label="Insight view">
        {(['spending', 'cash', 'report'] as const).map((v, i) => (
          <Button tone="bare" key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {['Spending', 'Cash flow', 'Report builder'][i]}
          </Button>
        ))}
      </div>
      <div className="insights-scope">
        <div>
          <p id={scopeId}>{dateError ? 'Report dates need attention' : describeRange(range)}</p>
          <small>
            {accountIds.length ? accountIds.length + ' selected accounts' : 'All accounts'}
            {merchant ? ' with ' + merchant : ''}
            {view !== 'report' && '. Change scope in Report builder.'}
          </small>
        </div>
        <Button
          disabled={Boolean(dateError) || !rolls?.length || read.updating}
          onClick={exportTotals}
          aria-describedby={scopeId}
        >
          <ArrowDownToLine size={17} aria-hidden="true" /> Export totals CSV
        </Button>
      </div>
      {view === 'report' && (
        <ReportScopeForm
          range={range}
          setRange={setCustomRange}
          resetRange={customRange ? () => setCustomRange(undefined) : undefined}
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
      {dateError ? (
        <p className="notice error" role="status">
          {dateError}
        </p>
      ) : (
        <ReadNotice read={read} loading="Preparing report on this device…" updating="Updating totals…" />
      )}
      {view !== 'cash' && figures && <ReportFigures totals={figures} />}
      <div className="insights-results">
        {view !== 'cash' && figures && (
          <RewardBenefits savings={figures.rewardSavings} credits={figures.rewardCredits} />
        )}
        {view !== 'spending' && !dateError && (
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
      {view === 'report' && !dateError && (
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
