import type { ScheduleRevision } from '../../../domain/core/model'
import { dateName, fmt, principalLeft, remainingBill, sum } from '../../../domain/core/math'
import { billTotal, cardQuote, expectedRow, offerNames, offersQuoteCancel } from '../../../domain/cards/card-emi'
import { Badge, LedgerSum, Money, Panel } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { CancelPlan } from './cancel-plan'
import { PlanParticipants } from './plan-participants'

export function CardPlan({
  ledger,
  rev,
  todayForAction,
  open,
  navigate,
  saved,
  accounts,
  statements,
  plan,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'todayForAction' | 'open' | 'navigate' | 'saved'> &
  Pick<ScreenProps['data'], 'accounts' | 'statements'> & { plan: ScreenProps['data']['plans'][number] }) {
  const t = plan.cardTerms!
  const quote = cardQuote(plan)
  const card = accounts.find((a) => a.id === plan.debt)
  const terms = statements.filter((s) => s.card === card?.id).toSorted((a, b) => b.close.localeCompare(a.close))
  const last = terms[0]
  const unbilled = plan.emiAccount ? principalLeft(plan) : 0
  const show = (mode: 'convert' | 'bill' | 'offset' | 'close', schedule?: string) =>
    open({ kind: 'card-emi-post', id: plan.id, entryKind: mode, schedule })
  return (
    <>
      <Panel
        title={plan.name}
        eyebrow="INDIAN CREDIT CARD EMI"
        action={
          <Badge tone={plan.staleQuote || plan.certainty !== 'exact' ? 'amber' : 'green'}>
            {plan.staleQuote
              ? 'Needs updated lender rows'
              : plan.certainty === 'exact'
                ? 'Exact · entered manually'
                : 'Estimated offer'}
          </Badge>
        }
      >
        <div className="plan-kind">
          <Badge>{offerNames[t.offer]}</Badge>
          <span>
            {(t.aprBps / 100).toFixed(2)}% APR · {(t.gstBps / 100).toFixed(2)}% GST setting
          </span>
        </div>
        <div className="plan-totals">
          <div>
            <small>Unbilled plan principal</small>
            <Money value={unbilled} />
          </div>
          <div>
            <small>Latest card statement due</small>
            {last ? <Money value={remainingBill(last)} /> : <span className="money">No bill yet</span>}
          </div>
        </div>
        <PlanParticipants ledger={ledger} rev={rev} navigate={navigate} accounts={accounts} plan={plan} />
        <section className="plan-cost" aria-label="Estimated plan cost">
          <h3>What this EMI costs</h3>
          <LedgerSum
            label="Compared with paying in full"
            lines={[
              { label: plan.staleQuote ? 'Revised estimate' : 'All-in projected', value: quote.expected },
              { label: 'Pay in full', value: t.payInFull, operator: '−' },
              {
                label: 'Extra vs paying in full',
                value: quote.expectedExtra,
                operator: '=',
                detail: 'Finance costs incl. GST: ' + fmt(quote.fees),
              },
            ]}
          />
        </section>
        <p className="caption">
          {fmt(t.checkout)} eligible checkout · {fmt(t.down)} down · {fmt(t.booked)} booked
          {t.offer === 'upfront'
            ? ' · ' + fmt(t.offset) + ' offset built into checkout'
            : t.offer === 'cashback'
              ? ' · ' + fmt(t.offset) + ' promised cashback, ' + fmt(quote.credited) + ' posted'
              : ''}
          .{t.offerDate ? ' Offer date ' + dateName(t.offerDate, true) + '.' : ''}
          {t.offer === 'cashback'
            ? ' Projected cost without unposted cashback: ' + fmt(quote.realizedEstimate) + '.'
            : ''}
        </p>
        {plan.staleQuote && (
          <p className="notice">
            Actual principal differed from the quote. Remaining principal has been reconciled exactly. Future interest
            and fees are a revised estimate; enter the lender’s updated rows to confirm them.
          </p>
        )}
        <p className="caption">
          Billed to the card so far: {fmt(quote.billed)}. Card repayments settle that posted amount, never unbilled
          principal.
        </p>
        <div className="toolbar inline">
          {!plan.closed && principalLeft(plan) > 0 && plan.installments.some((i) => !i.actual) && (
            <Button onClick={() => open({ kind: 'requote', id: plan.id })}>
              {plan.emiAccount ? 'Update remaining schedule' : 'Change instalments'}
            </Button>
          )}
          {!plan.emiAccount && !plan.closed && (
            <Button tone="primary" onClick={() => show('convert')}>
              Confirm issuer conversion
            </Button>
          )}
          {offersQuoteCancel(plan) && (
            <CancelPlan key={plan.id} ledger={ledger} todayForAction={todayForAction} saved={saved} plan={plan} quote />
          )}
          {t.offer === 'cashback' && <Button onClick={() => show('offset')}>Post cashback or clawback</Button>}
          {plan.emiAccount && !plan.closed && unbilled > 0 && (
            <Button onClick={() => show('close')}>Post issuer closure</Button>
          )}
          {plan.closed && <Badge tone="green">Closed {dateName(plan.closed, true)}</Badge>}
        </div>
      </Panel>
      <CardSchedule ledger={ledger} rev={rev} plan={plan} bills={terms} post={(schedule) => show('bill', schedule)} />
    </>
  )
}
function CardSchedule({
  ledger,
  rev,
  plan,
  bills,
  post,
}: Pick<ScreenProps, 'ledger' | 'rev'> & {
  plan: ScreenProps['data']['plans'][number]
  bills: ScreenProps['data']['statements']
  post: (schedule: string) => void
}) {
  const historyRead = useRead(plan.id, rev, () =>
    ledger.related<ScheduleRevision>('schedule-revision', 'plan', plan.id),
  )
  const history = historyRead.value
  return (
    <Panel
      className="separate"
      title="Installments"
      eyebrow="ISSUER · SCHEDULED VS ACTUAL"
      action={<Badge>{plan.installments.length} rows</Badge>}
    >
      <div className="schedule-table card-schedule" role="table" aria-label="Installment schedule">
        <div className="schedule-cols schedule-heading" role="row">
          {['Due / posted', 'Principal', 'Interest + GST', 'Fees + GST', 'Card charge', 'Issuer status'].map((x) => (
            <span key={x} role="columnheader">
              {x}
            </span>
          ))}
        </div>
        {plan.installments.map((i) => {
          const actual = i.actual,
            row = actual ?? expectedRow(i)
          const linked = bills.find((s) => s.id === actual?.statement),
            delayedTax = actual?.laterTax?.amount ?? 0
          return (
            <div className="schedule-cols" role="row" key={i.id}>
              <strong role="cell">
                {dateName(i.due, true)}
                <small>
                  {actual ? (
                    'Posted ' + dateName(actual.issuerDay ?? actual.day, true)
                  ) : plan.closed ? (
                    'Closed before posting'
                  ) : i.roundingDelta ? (
                    <>
                      Final rounding <Money value={i.roundingDelta} />
                    </>
                  ) : (
                    'Scheduled'
                  )}
                </small>
                {actual?.issuerDay && actual.issuerDay !== actual.day && (
                  <small>Counts on {dateName(actual.day, true)}</small>
                )}
              </strong>
              <span role="cell" data-label="Principal">
                <Money value={row.principal} />
                {i.prior && i.prior.principal !== row.principal && <small>Previously {fmt(i.prior.principal)}</small>}
              </span>
              <span role="cell" data-label="Interest + GST">
                <Money value={row.interest} />
                <small>
                  +{fmt(sum([row.interestGst, delayedTax]))}
                  {actual?.laterTax ? ' · includes ' + fmt(delayedTax) + ' billed separately on a later statement' : ''}
                </small>
              </span>
              <span role="cell" data-label="Fees + GST">
                <Money value={row.fee} />
                <small>+{fmt(row.feeGst)}</small>
              </span>
              <span role="cell" data-label="Card charge">
                <Money value={sum([billTotal(row), delayedTax])} />
                {row.adjustment !== 0 && (
                  <small>
                    <Money value={row.adjustment} /> rounding
                  </small>
                )}
              </span>
              <span role="cell">
                {actual ? (
                  <Badge tone={linked && remainingBill(linked) === 0 ? 'green' : 'soft'}>
                    {linked && remainingBill(linked) === 0 ? (linked.creditApplied ? 'Cleared' : 'Paid') : 'Posted'}
                  </Badge>
                ) : plan.emiAccount && !plan.closed ? (
                  <>
                    <Badge>Scheduled</Badge>
                    <Button
                      size="compact"
                      onClick={() => post(i.id)}
                      aria-label={'Post installment due ' + dateName(i.due, true)}
                    >
                      Record posting
                    </Button>
                  </>
                ) : (
                  <Badge>{plan.closed ? 'Closed' : 'Forecast'}</Badge>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <ReadNotice
        read={historyRead}
        loading="Reading previous lender schedules…"
        updating="Updating previous lender schedules…"
      />
      {history && history.length > 0 && (
        <details className="form-details schedule-history" aria-busy={historyRead.updating || undefined}>
          <summary>Previous lender schedules ({history.length})</summary>
          {history
            .toSorted((a, b) => b.day.localeCompare(a.day))
            .map((h) => (
              <details key={h.id} className="schedule-history-item">
                <summary>
                  {dateName(h.day, true)} · {h.previous.length} prior rows
                </summary>
                <ul className="simple-list">
                  {h.previous.map((i) => (
                    <li key={i.id}>
                      <span>
                        {dateName(i.due, true)} · {i.actual ? 'Posted' : 'Forecast at revision'}
                      </span>
                      <span>
                        Principal {fmt((i.actual ?? expectedRow(i)).principal)} · Total{' '}
                        {fmt(billTotal(i.actual ?? expectedRow(i)))}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
        </details>
      )}
      <p className="caption">
        Statements and actual lender amounts supersede any forecast. A separate bank-to-card payment clears the card
        balance, not this plan’s unbilled principal.
      </p>
    </Panel>
  )
}
