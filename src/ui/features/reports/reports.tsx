import { useMemo } from 'react'
import { ArrowDownToLine } from 'lucide-react'
import type { Filters } from '../../../data/core/queries'
import { allMeasures, reportCsv, reportHas, reportTotals } from '../../../data/reports/report-scope'
import type { ReportMeasure } from '../../../data/reports/report-scope'
import { dateName, dayInRange, monthEnd, trailingSixMonths } from '../../../domain/core/math'
import { download } from '../../shared/device/download'
import { Section } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import { rangeProblem } from '../../shared/core/errors'
import type { ScreenProps } from '../../shared/core/types'
import { useRollupRead } from '../../shared/components/rollup-read'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'
import { BalanceBreakdown, MonthReport } from './report-breakdowns'
import { CashFlow, CategorySpending, OtherFigures, ReportFigures, RewardBenefits } from './report-figures'
import { ReportScopeForm } from './report-scope-form'

const reportDateLabel = (date: string, emptyLabel: string) =>
  date ? (dayInRange(date) ? dateName(date, true) : 'Date incomplete') : emptyLabel

export type ReportRange = { from: string; through: string }
/** The dates of a view that nobody has changed: this month, or the six months up to its end. */
export const usualRange = (month: string, months: 1 | 6): ReportRange => ({
  from: (months === 1 ? month : trailingSixMonths(month)[0]) + '-01',
  through: monthEnd(month),
})

/** One month of the report range. A blank From or Through does not narrow the month. */
export function journalRange(month: string, range: ReportRange) {
  const first = month + '-01',
    last = monthEnd(month)
  return {
    from: first > range.from ? first : range.from,
    through: range.through && range.through < last ? range.through : last,
  }
}

export function Reports(p: ScreenProps) {
  const [view, setView] = useScreenState<'spending' | 'cash' | 'report'>('view', 'spending')
  // The month on Today and Activity is not shown here, so only a link that names one brings it along.
  const openedMonth = (p.initialFilters?.from || p.day).slice(0, 7)
  // Dates chosen in Report builder apply to every view. Until then each view has its own.
  const [chosen, setChosen] = useScreenState<ReportRange | undefined>('report-range', undefined)
  const range = useMemo(
    () => chosen ?? usualRange(openedMonth, view === 'spending' ? 1 : 6),
    [chosen, openedMonth, view],
  )
  const dateProblem = rangeProblem(range)
  const [accountIds, setAccountIds] = useScreenState<string[]>('report-accounts', []),
    [measures, setMeasures] = useScreenState<ReportMeasure[]>('report-measures', allMeasures),
    [merchant, setMerchant] = useScreenState('report-merchant', '')
  // Only Report builder shows what is ticked, so only its own figures follow it.
  const counted = view === 'report' ? measures : allMeasures
  const filters = useMemo<Filters>(
    () => ({
      ...range,
      accounts: accountIds,
      report: true,
      measures: counted,
      merchant: merchant || undefined,
    }),
    [range, accountIds, counted, merchant],
  )
  const read = useRollupRead(p.ledger, dateProblem ? undefined : JSON.stringify(filters), p.rev, filters)
  const rolls = read.value
  const figures = rolls ? reportTotals(rolls) : undefined
  const hasSpending = reportHas('spend', counted)
  // With no Through the range runs to the last month that has entries.
  const chartMonth = range.through
    ? range.through.slice(0, 7)
    : [range.from.slice(0, 7), rolls?.at(-1)?.month ?? '', openedMonth].sort()[2]
  const exportTotals = () => {
    if (dateProblem || !rolls?.length || read.updating) return
    download(new Blob([reportCsv(rolls, counted)], { type: 'text/csv' }), 'spendfolio-report.csv')
  }
  const dateNotice = (
    <p className="notice error" role="status">
      {dateProblem}
    </p>
  )
  return (
    <>
      <Section
        title="Insights"
        description={
          reportDateLabel(range.from, 'Start') +
          ' – ' +
          reportDateLabel(range.through, 'End') +
          (accountIds.length
            ? ', ' + accountIds.length + (accountIds.length === 1 ? ' account' : ' accounts')
            : ', all accounts') +
          (merchant ? ', ' + merchant : '')
        }
        action={
          <Button disabled={Boolean(dateProblem) || !rolls?.length || read.updating} onClick={exportTotals}>
            <ArrowDownToLine size={17} /> Export totals CSV
          </Button>
        }
      />
      <div className="toolbar">
        <div className="segmented insights-tabs" role="group" aria-label="Insight view">
          {(['spending', 'cash', 'report'] as const).map((v, i) => (
            <Button tone="bare" key={v} aria-pressed={view === v} onClick={() => setView(v)}>
              {['Spending', 'Cash flow', 'Report builder'][i]}
            </Button>
          ))}
        </div>
        {view !== 'report' && (
          <Button tone="text" onClick={() => setView('report')}>
            Change dates or accounts
          </Button>
        )}
      </div>
      {view === 'report' && (
        <ReportScopeForm
          range={range}
          problem={dateProblem && dateNotice}
          setRange={setChosen}
          resetRange={chosen && (() => setChosen(undefined))}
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
      {dateProblem ? (
        view !== 'report' && dateNotice
      ) : (
        <ReadNotice read={read} loading="Preparing report on this device…" updating="Updating totals…" />
      )}
      {view !== 'cash' && figures && <ReportFigures totals={figures} measures={counted} />}
      <div className="insights-results">
        {view !== 'cash' && rolls && hasSpending && (
          <CategorySpending
            rolls={rolls}
            categories={p.data.catalog.categories}
            updating={read.updating}
            openCategory={(category) =>
              p.navigate('activity', { ...range, accounts: accountIds, merchant: merchant || undefined, category })
            }
          />
        )}
        <div className="collection">
          {view !== 'spending' && !dateProblem && (
            <CashFlow
              rolls={rolls}
              month={chartMonth}
              fromMonth={dayInRange(range.from) ? range.from.slice(0, 7) : undefined}
              totals={view === 'cash' ? figures : undefined}
            />
          )}
          {view !== 'cash' && figures && <OtherFigures totals={figures} measures={counted} />}
          {view !== 'cash' && figures && hasSpending && (
            <RewardBenefits savings={figures.rewardSavings} credits={figures.rewardCredits} />
          )}
        </div>
      </div>
      {view === 'report' && !dateProblem && (
        <>
          {rolls && (
            <MonthReport
              rolls={rolls}
              spending={hasSpending}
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
