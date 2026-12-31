import type { Installment, Plan, ScheduleRevision } from '../../../domain/core/model'
import { dateName, fmt, installmentDue, principalLeft, sum } from '../../../domain/core/math'
import { earmarkedFor, financeLeft, installmentPaid, offersPlanCancel } from '../../../domain/planning/loans'
import { Badge, Money, Panel } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { CancelPlan } from './cancel-plan'
import { PlanParticipants } from './plan-participants'
import { RepaymentSchedule } from './repayment-schedule'
import type { RepaymentRow } from './repayment-schedule'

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
  const debt = accounts.find((a) => a.id === plan.debt)
  return (
    <>
      <Panel
        title={plan.name}
        action={
          <Badge tone={plan.certainty === 'exact' ? 'green' : 'amber'}>
            {plan.certainty === 'exact' ? 'Exact (entered manually)' : 'Estimated'}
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
          {plan.installments.filter((i) => !installmentDue(i)).length} of {plan.installments.length} instalments paid
          {debt ? ' on ' + debt.name : ''}.
        </p>
        {plan.noCost && <p className="muted">No-cost EMI: {fmt(plan.subsidy)} interest offset recorded.</p>}
        {debt?.kind === 'loan' && !plan.noCost && (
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
                Estimated EMI: {fmt(plan.loanTerms.emi)} a month. APR: {(plan.loanTerms.aprBps / 100).toFixed(2)}%,
                effective {dateName(plan.loanTerms.effective, true)}.
                {plan.loanTerms.asOf && plan.loanTerms.asOf !== plan.loanTerms.effective
                  ? ' Forecast as of ' + dateName(plan.loanTerms.asOf, true) + '.'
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
function loanRepayment(row: Installment, plan: Plan, open: ScreenProps['open']): RepaymentRow {
  const paid = installmentPaid(row)
  const due = installmentDue(row)
  return {
    id: row.id,
    due: row.due,
    total: sum([paid, due]),
    dates: paid > 0 ? [fmt(paid) + ' paid'] : undefined,
    parts: [
      { label: 'Principal', amount: row.principal },
      { label: 'Interest', amount: row.interest },
      { label: 'Fees', amount: row.fee },
      { label: 'Outstanding', amount: due },
    ],
    settled: due === 0,
    status: due === 0 ? 'Paid' : paid > 0 ? 'Part paid' : 'To pay',
    action:
      due > 0 ? (
        <Button
          size="compact"
          aria-label={'Pay instalment due ' + dateName(row.due, true)}
          onClick={() =>
            open({
              kind: plan.loanTerms ? 'loan-payment' : 'installment',
              id: plan.id,
              schedule: row.id,
            })
          }
        >
          Record
        </Button>
      ) : undefined,
  }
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
      title="Instalments"
      action={<Badge>{plan.installments.length} total</Badge>}
    >
      <RepaymentSchedule key={plan.id} rows={plan.installments.map((row) => loanRepayment(row, plan, open))} />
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
                  {dateName(h.day, true)}: {h.previous.length} instalments
                  {h.previousLoanTerms
                    ? ' at ' + (h.previousLoanTerms.aprBps / 100).toFixed(2) + '% prior APR'
                    : ' from the prior manual schedule'}
                </summary>
                <ul className="simple-list">
                  {h.previous.map((i) => (
                    <li key={i.id}>
                      <span>
                        {dateName(i.due, true)} ({installmentDue(i) ? 'Forecast at revision' : 'Paid at revision'})
                      </span>
                      <span>
                        Principal {fmt(i.principal)}, interest {fmt(i.interest)}, fees {fmt(i.fee)}. Paid{' '}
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
