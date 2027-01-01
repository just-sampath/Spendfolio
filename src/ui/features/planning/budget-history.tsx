import { monthTarget } from '../../../domain/planning/budgets'
import { fmt, monthEnd, monthName } from '../../../domain/core/math'
import { monthRolls } from '../../../data/core/queries'
import { Panel } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'

/** What each budgeted month spent against its target. Its months are read only while it is open. */
export function BudgetHistory({
  ledger,
  rev,
  navigate,
  budgets,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'navigate'> & { budgets: ScreenProps['data']['budgets'] }) {
  const [history, setHistory] = useScreenState('history-open', false),
    [historyLimit, setHistoryLimit] = useScreenState('history-limit', 24)
  const historicMonths = [...new Set(budgets.map((budget) => budget.month))].sort().reverse(),
    displayMonths = historicMonths.slice(0, historyLimit)
  const historyRead = useRead(history && displayMonths.length ? displayMonths.join(',') : undefined, rev, () =>
    monthRolls(ledger, displayMonths),
  )
  return (
    <Panel
      className="separate"
      title="Budget history"
      action={<Button onClick={() => setHistory(!history)}>{history ? 'Hide history' : 'Show history'}</Button>}
    >
      {history ? (
        <>
          <ReadNotice read={historyRead} loading="Working out totals…" updating="Updating totals…" />
          <ul className="simple-list">
            {displayMonths.map((month) => {
              const rows = budgets.filter((budget) => budget.month === month),
                target = monthTarget(rows)
              const spent =
                historyRead.value === undefined
                  ? '—'
                  : fmt(historyRead.value.find((rollup) => rollup.month === month)?.spend ?? 0)
              return (
                <li key={month}>
                  <div>
                    <strong>{monthName(month)}</strong>
                    <small>
                      Spent {spent}, target {fmt(target)}
                    </small>
                  </div>
                  <Button
                    tone="text"
                    onClick={() => navigate('activity', { from: month + '-01', through: monthEnd(month) })}
                  >
                    View entries
                  </Button>
                </li>
              )
            })}
          </ul>
          {historicMonths.length > historyLimit && (
            <Button onClick={() => setHistoryLimit((x) => x + 24)}>Load older budget months</Button>
          )}
        </>
      ) : (
        <p className="muted">Review your budgeted months and their complete recorded spending, 24 at a time.</p>
      )}
    </Panel>
  )
}
