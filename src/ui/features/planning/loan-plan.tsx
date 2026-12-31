import type { ScheduleRevision } from '../../../domain/core/model'
import { dateName, fmt, installmentDue, principalLeft, sum } from '../../../domain/core/math'
import { earmarkedFor, financeLeft, installmentPaid, offersPlanCancel } from '../../../domain/planning/loans'
import { Badge, Money, Panel } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { CancelPlan } from './cancel-plan'
import { PlanParticipants } from './plan-participants'

export function LoanPlan({
  ledger,
  rev,
  todayForAction,
  open,
  navigate,
  saved,
  accounts,
  reserves,
  plan,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'todayForAction' | 'open' | 'navigate' | 'saved'> &
  Pick<ScreenProps['data'], 'accounts' | 'reserves'> & { plan: ScreenProps['data']['plans'][number] }) {
  return (
    <>
      <Panel
        title={plan.name}
        eyebrow="REPAYMENT SCHEDULE"
        action={
          <Badge tone={plan.certainty === 'exact' ? 'green' : 'amber'}>
            {plan.certainty === 'exact' ? 'Exact · entered manually' : 'Estimated'}
          </Badge>
        }
      >
        <div className="plan-totals">
          <div>
            <small>Principal left</small>
            <Money value={principalLeft(plan)} />
          </div>
          <div>
            <small>Interest &amp; fees left</small>
            <Money value={financeLeft(plan)} />
          </div>
        </div>
        <p className="muted">
          {accounts.find((a) => a.id === plan.debt)?.name} ·{' '}
          {plan.installments.filter((i) => !installmentDue(i)).length} of {plan.installments.length} paid
          {plan.noCost ? ' · No-cost EMI · ' + fmt(plan.subsidy) + ' interest offset recorded' : ''}
        </p>
        {accounts.find((a) => a.id === plan.debt)?.kind === 'loan' && !plan.noCost && (
          <>
            <div className="inline-actions">
              <Button size="compact" onClick={() => open({ kind: 'loan-revise', id: plan.id })}>
                Update rate / forecast
              </Button>
              <Button size="compact" onClick={() => open({ kind: 'loan-contribution', id: plan.id })}>
                Receive contribution
              </Button>
              {plan.loanTerms && (
                <Button size="compact" onClick={() => open({ kind: 'loan-payment', id: plan.id })}>
                  Record actual / part payment
                </Button>
              )}
            </div>
            {plan.loanTerms && (
              <p className="muted">
                Monthly estimate · {(plan.loanTerms.aprBps / 100).toFixed(2)}% APR · EMI {fmt(plan.loanTerms.emi)} ·
                rate effective {dateName(plan.loanTerms.effective, true)}
                {plan.loanTerms.asOf && plan.loanTerms.asOf !== plan.loanTerms.effective
                  ? ' · Forecast as of ' + dateName(plan.loanTerms.asOf, true)
                  : ''}
              </p>
            )}
            <p className="muted">Earmarked contributions remaining: {fmt(earmarkedFor(reserves, plan.id))}</p>
            <Button tone="text" onClick={() => navigate('activity', { linked: plan.id })}>
              Loan contributions and repayment history
            </Button>
          </>
        )}
        <PlanParticipants ledger={ledger} rev={rev} navigate={navigate} accounts={accounts} plan={plan} />
        {offersPlanCancel(plan) && (
          <div className="inline-actions">
            <CancelPlan key={plan.id} ledger={ledger} todayForAction={todayForAction} saved={saved} plan={plan} />
          </div>
        )}
      </Panel>
      <LoanSchedule ledger={ledger} rev={rev} open={open} plan={plan} />
    </>
  )
}
function LoanSchedule({
  ledger,
  rev,
  open,
  plan,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'open'> & { plan: ScreenProps['data']['plans'][number] }) {
  const loanHistoryRead = useRead(plan.id, rev, () =>
    ledger.related<ScheduleRevision>('schedule-revision', 'plan', plan.id),
  )
  const loanHistory = loanHistoryRead.value
  return (
    <Panel
      className="separate schedule-panel"
      title="Installments"
      eyebrow="PLANNED AND ACTUAL"
      action={<Badge>{plan.installments.length} total</Badge>}
    >
      <div className="schedule-table" role="table" aria-label="Installment schedule">
        <div className="schedule-cols schedule-heading" role="row">
          {['Due date', 'Principal', 'Interest', 'Fees', 'Outstanding', 'Status'].map((x) => (
            <span key={x} role="columnheader">
              {x}
            </span>
          ))}
        </div>
        {plan.installments.map((i) => (
          <div className="schedule-cols" role="row" key={i.id}>
            <strong role="cell">
              {dateName(i.due, true)}
              <small>{fmt(installmentPaid(i))} paid</small>
            </strong>
            <span role="cell" data-label="Principal">
              <Money value={i.principal} />
            </span>
            <span role="cell" data-label="Interest">
              <Money value={i.interest} />
            </span>
            <span role="cell" data-label="Fees">
              <Money value={i.fee} />
            </span>
            <span role="cell" data-label="Outstanding">
              <Money value={installmentDue(i)} />
            </span>
            <span role="cell">
              {installmentDue(i) ? (
                <Button
                  size="compact"
                  aria-label={'Pay installment due ' + dateName(i.due, true)}
                  onClick={() =>
                    open({
                      kind: plan.loanTerms ? 'loan-payment' : 'installment',
                      id: plan.id,
                      schedule: i.id,
                    })
                  }
                >
                  Record
                </Button>
              ) : (
                <Badge tone="green">Paid</Badge>
              )}
            </span>
          </div>
        ))}
      </div>
      <ReadNotice
        read={loanHistoryRead}
        loading="Reading previous loan schedules…"
        updating="Updating previous loan schedules…"
      />
      {loanHistory && loanHistory.length > 0 && (
        <details className="form-details schedule-history" aria-busy={loanHistoryRead.updating || undefined}>
          <summary>Previous loan schedules ({loanHistory.length})</summary>
          {loanHistory
            .toSorted((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id))
            .map((h) => (
              <details key={h.id} className="schedule-history-item">
                <summary>
                  {dateName(h.day, true)} ·{' '}
                  {h.previousLoanTerms
                    ? (h.previousLoanTerms.aprBps / 100).toFixed(2) + '% prior APR'
                    : 'Prior manual schedule'}{' '}
                  · {h.previous.length} rows
                </summary>
                <ul className="simple-list">
                  {h.previous.map((i) => (
                    <li key={i.id}>
                      <span>
                        {dateName(i.due, true)} · {installmentDue(i) ? 'Forecast at revision' : 'Paid at revision'}
                      </span>
                      <span>
                        Principal {fmt(i.principal)} · Interest {fmt(i.interest)} · Fees {fmt(i.fee)} · Paid{' '}
                        {fmt(sum([i.paidPrincipal, i.paidInterest, i.paidFee]))}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
        </details>
      )}
    </Panel>
  )
}
