import { ChevronRight, Plus } from 'lucide-react'
import { monthRolls } from '../../../data/queries'
import { fmt, monthEnd, monthName, sum } from '../../../domain/math'
import { Add, Badge, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { CategoryIcon } from '../../shared/components/category-icon'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { iconStyle } from '../../shared/tint'
import type { ScreenProps } from '../../shared/types'
import { useScreenState } from '../../shared/screen-history'

export function Budgets(p: ScreenProps) {
  const budgets = p.data.budgets.filter((b) => b.month === p.month),
    roll = p.data.months.find((r) => r.month === p.month)
  const setAside = sum(p.data.reserves.map((r) => r.amount))
  const overall = budgets.find((b) => b.category === 'all')
  const monthTargets = overall?.amount ?? sum(budgets.filter((b) => b.category !== 'all').map((b) => b.amount))
  const monthUnavailable = p.workspaceRead?.loading || Boolean(p.workspaceRead?.error)
  const [history, setHistory] = useScreenState('history-open', false),
    [historyLimit, setHistoryLimit] = useScreenState('history-limit', 24)
  const historicMonths = [...new Set(p.data.budgets.map((budget) => budget.month))].sort().reverse(),
    displayMonths = historicMonths.slice(0, historyLimit)
  const historyRead = useRead(history && displayMonths.length ? displayMonths.join(',') : undefined, p.rev, () =>
    monthRolls(p.ledger, displayMonths),
  )
  return (
    <>
      <Section
        eyebrow="GUARDRAILS"
        title="Budgets & reserves."
        description="A budget guides spending. A reserve marks cash set aside without moving it."
        action={<Add label="New budget" click={() => p.open({ kind: 'budget' })} />}
      />
      <div className="number-band halved">
        <div>
          <small>Budgeted for {monthName(p.month, false)}</small>
          {monthUnavailable ? <strong>—</strong> : <Money value={monthTargets} />}
        </div>
        <div>
          <small>Total reserved</small>
          <Money value={setAside} />
        </div>
      </div>
      <div className="overview-grid">
        <Panel title="Monthly budgets">
          {monthUnavailable ? (
            <p className="muted">
              {p.workspaceRead?.error ? 'This month’s budgets are unavailable.' : 'Reading this month’s budgets…'}
            </p>
          ) : budgets.length ? (
            <ul className="budget-list">
              {budgets.map((b) => {
                const c = p.data.catalog.categories.find((c) => c.id === b.category),
                  spent = b.category === 'all' ? (roll?.spend ?? 0) : (roll?.categories[b.category] ?? 0)
                const progress = Math.max(0, Math.min(100, (spent / b.amount) * 100))
                const label = b.category === 'all' ? 'Overall spending' : (c?.name ?? 'Category')
                return (
                  <li key={b.id} className="budget-row">
                    <div className="budget-record">
                      <span className="entry-icon" style={iconStyle(c?.tint)}>
                        <CategoryIcon name={c?.icon} />
                      </span>
                      <div>
                        <strong>{label}</strong>
                        <small>
                          {fmt(spent)} of {fmt(b.amount)}
                        </small>
                      </div>
                    </div>
                    <div
                      className={'progress ' + (spent > b.amount ? 'over' : '')}
                      role="progressbar"
                      aria-label={label}
                      aria-valuenow={Math.round(progress)}
                    >
                      <span style={{ width: progress + '%' }} />
                    </div>
                    <div className="budget-actions">
                      <button
                        className="button small secondary"
                        aria-label={'Edit ' + label + ' budget'}
                        onClick={() => p.open({ kind: 'budget', id: b.id })}
                      >
                        Edit
                      </button>
                      <button
                        className="text-button"
                        aria-label={'View transactions for ' + label}
                        onClick={() =>
                          p.navigate('activity', {
                            from: b.month + '-01',
                            through: monthEnd(b.month),
                            category: b.category === 'all' ? undefined : b.category,
                          })
                        }
                      >
                        View transactions <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <Empty title="No budgets this month" description="Pick a category and enter its spending target." />
          )}
        </Panel>
        <Panel
          title="Reserves"
          action={
            <button className="text-button" onClick={() => p.open({ kind: 'reserve' })}>
              <Plus size={17} /> New reserve
            </button>
          }
        >
          {p.data.reserves.length ? (
            <ul className="simple-list">
              {p.data.reserves.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{r.name}</strong>
                    <small>
                      {p.data.accounts.find((a) => a.id === r.account)?.name}
                      {r.goal ? ' · Goal ' + fmt(r.goal) : ''}
                    </small>
                  </div>
                  <Money value={r.amount} />
                  {r.loanPlan ? (
                    <Badge>Loan contribution</Badge>
                  ) : (
                    <button className="button small plain" onClick={() => p.open({ kind: 'reserve', id: r.id })}>
                      Edit
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Nothing reserved" description="Earmark some of an account balance for a future purpose." />
          )}
        </Panel>
      </div>
      <Panel
        className="separate"
        title="Budget history"
        action={
          <button className="button secondary" onClick={() => setHistory(!history)}>
            {history ? 'Hide history' : 'Show history'}
          </button>
        }
      >
        {history ? (
          <>
            <ReadNotice read={historyRead} loading="Working out totals…" updating="Updating totals…" />
            <ul className="simple-list">
              {displayMonths.map((month) => {
                const rows = p.data.budgets.filter((budget) => budget.month === month),
                  target =
                    rows.find((budget) => budget.category === 'all')?.amount ?? sum(rows.map((budget) => budget.amount))
                const spent =
                  historyRead.value === undefined
                    ? '—'
                    : fmt(historyRead.value.find((rollup) => rollup.month === month)?.spend ?? 0)
                return (
                  <li key={month}>
                    <strong>{monthName(month)}</strong>
                    <span>
                      Spent {spent} · Target {fmt(target)}
                    </span>
                    <button
                      className="text-button"
                      onClick={() => p.navigate('activity', { from: month + '-01', through: monthEnd(month) })}
                    >
                      Journal
                    </button>
                  </li>
                )
              })}
            </ul>
            {historicMonths.length > historyLimit && (
              <button className="button secondary" onClick={() => setHistoryLimit((x) => x + 24)}>
                Load older budget months
              </button>
            )}
          </>
        ) : (
          <p className="muted">Review your budgeted months and their complete recorded spending, 24 at a time.</p>
        )}
      </Panel>
    </>
  )
}
