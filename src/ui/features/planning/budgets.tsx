import { budgetOverage, budgetSpent, monthTarget } from '../../../domain/planning/budgets'
import { ChevronRight, Plus } from 'lucide-react'
import { fmt, monthEnd, monthName, sum } from '../../../domain/core/math'
import { Add, Badge, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { CategoryIcon } from '../../shared/components/category-icon'
import { iconStyle } from '../../shared/components/tint'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { BudgetHistory } from './budget-history'
import './budgets.css'

export function Budgets(p: ScreenProps) {
  const budgets = p.data.budgets.filter((b) => b.month === p.month),
    roll = p.data.months.find((r) => r.month === p.month)
  const setAside = sum(p.data.reserves.map((r) => r.amount))
  const monthTargets = monthTarget(budgets)
  const monthUnavailable = p.workspaceRead?.loading || Boolean(p.workspaceRead?.error)
  return (
    <>
      <Section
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
      <div className="overview-grid budgets-reserves">
        <Panel title="Monthly budgets">
          {monthUnavailable ? (
            <p className="muted">
              {p.workspaceRead?.error ? 'This month’s budgets are unavailable.' : 'Reading this month’s budgets…'}
            </p>
          ) : budgets.length ? (
            <ul className="budget-list">
              {budgets.map((b) => {
                const c = p.data.catalog.categories.find((c) => c.id === b.category),
                  spent = budgetSpent(b, roll)
                const overage = budgetOverage(b, spent)
                const progress = Math.max(0, Math.min(100, (spent / b.amount) * 100))
                const label = b.category === 'all' ? 'Overall spending' : (c?.name ?? 'Category')
                return (
                  <li key={b.id} className="budget-row">
                    <div className="budget-row-main">
                      <div className="budget-record">
                        <span className="entry-icon" style={iconStyle(c?.tint)}>
                          <CategoryIcon name={c?.icon} />
                        </span>
                        <div>
                          <strong>{label}</strong>
                          <small>
                            <Money value={spent} /> of <Money value={b.amount} />
                          </small>
                        </div>
                      </div>
                      <div className="budget-actions">
                        <Button
                          size="compact"
                          aria-label={'Edit ' + label + ' budget'}
                          onClick={() => p.open({ kind: 'budget', id: b.id })}
                        >
                          Edit
                        </Button>
                        <Button
                          tone="text"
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
                        </Button>
                      </div>
                    </div>
                    {overage > 0 && (
                      <p className="budget-overage">
                        <Money value={overage} /> over budget
                      </p>
                    )}
                    <div
                      className={'progress ' + (overage > 0 ? 'over' : '')}
                      role="progressbar"
                      aria-label={label}
                      aria-valuetext={overage > 0 ? fmt(overage) + ' over budget' : fmt(spent) + ' of ' + fmt(b.amount)}
                      aria-valuenow={Math.round(progress)}
                    >
                      <span style={{ width: progress + '%' }} />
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
            <Button tone="text" onClick={() => p.open({ kind: 'reserve' })}>
              <Plus size={17} /> New reserve
            </Button>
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
                      {r.goal ? ', goal ' + fmt(r.goal) : ''}
                    </small>
                  </div>
                  <Money value={r.amount} />
                  {r.loanPlan ? (
                    <Badge>Loan contribution</Badge>
                  ) : (
                    <Button tone="plain" size="compact" onClick={() => p.open({ kind: 'reserve', id: r.id })}>
                      Edit
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Nothing reserved" description="Earmark some of an account balance for a future purpose." />
          )}
        </Panel>
      </div>
      <BudgetHistory ledger={p.ledger} rev={p.rev} navigate={p.navigate} budgets={p.data.budgets} />
    </>
  )
}
