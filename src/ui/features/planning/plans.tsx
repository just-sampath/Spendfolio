import { CalendarDays } from 'lucide-react'
import { principalLeft } from '../../../domain/core/math'
import { Add, Empty, Money, Panel, Section } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'
import { CardPlan } from './card-plan'
import { LoanPlan } from './loan-plan'

export function Plans(p: ScreenProps) {
  const [id, setId] = useScreenState('plan', '')
  const plan = p.data.plans.find((x) => x.id === id) ?? p.data.plans[0]
  return (
    <>
      <Section
        eyebrow="REPAYMENTS"
        title="Plans & EMIs."
        description="Separate the amount you bought from the amount you’re still repaying."
        action={<Add label="New repayment plan" click={() => p.open({ kind: 'plan' })} />}
      />
      {!plan ? (
        <Panel>
          <Empty
            title="No repayment schedules"
            description="Record a card purchase or draw a loan first, then add its lender schedule."
          />
        </Panel>
      ) : (
        <div className="detail-grid review-detail-grid">
          <Panel title="Your plans" className="side-panel">
            <ul className="switch-list">
              {p.data.plans.map((a) => (
                <li key={a.id}>
                  <Button tone="bare" aria-pressed={a.id === plan.id} onClick={() => setId(a.id)}>
                    <span className="squared">
                      <CalendarDays size={18} />
                    </span>
                    <span>
                      <strong>{a.name}</strong>
                      <small>
                        {a.staleQuote
                          ? 'Needs updated schedule'
                          : a.certainty === 'exact'
                            ? 'Lender schedule'
                            : 'Estimate'}
                      </small>
                    </span>
                    <Money value={principalLeft(a)} />
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
          <div className="plan-main">
            {plan.cardTerms ? (
              <CardPlan
                ledger={p.ledger}
                rev={p.rev}
                todayForAction={p.todayForAction}
                open={p.open}
                navigate={p.navigate}
                saved={p.saved}
                accounts={p.data.accounts}
                statements={p.data.statements}
                plan={plan}
              />
            ) : (
              <LoanPlan
                ledger={p.ledger}
                rev={p.rev}
                todayForAction={p.todayForAction}
                open={p.open}
                navigate={p.navigate}
                saved={p.saved}
                accounts={p.data.accounts}
                reserves={p.data.reserves}
                plan={plan}
              />
            )}
          </div>
        </div>
      )}
    </>
  )
}
