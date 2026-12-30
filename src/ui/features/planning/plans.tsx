import { useEffect, useState } from 'react'
import { CalendarDays, ChevronRight } from 'lucide-react'
import type { Claim, ScheduleRevision } from '../../../domain/model'
import { dateName, fmt, installmentDue, newId, principalLeft, remainingBill, sum } from '../../../domain/math'
import { billTotal, cardQuote, expectedRow, offerNames } from '../../../domain/card-emi'
import { openShare } from '../../../domain/obligations'
import { Add, Badge, Empty, LedgerSum, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { Confirm } from '../entries/entry-parts'
import type { ScreenProps } from '../../shared/types'
import { useScreenState } from '../../shared/screen-history'

function PlanParticipants({ p, plan }: { p: ScreenProps; plan: ScreenProps['data']['plans'][number] }) {
  const [result, setResult] = useState<{ purchase: string; rev: number; claim?: Claim; error?: boolean }>()
  const purchase = plan.purchase
  useEffect(() => {
    if (!purchase) return
    let alive = true
    p.ledger
      .document<Claim>(purchase)
      .then((claim) => {
        if (alive) setResult({ purchase, rev: p.rev, claim })
      })
      .catch(() => {
        if (alive) setResult({ purchase, rev: p.rev, error: true })
      })
    return () => {
      alive = false
    }
  }, [p.ledger, purchase, p.rev])
  if (!purchase) return null
  const current = result?.purchase === purchase && result.rev === p.rev ? result : undefined
  if (!current)
    return (
      <p className="caption" role="status">
        Reading purchase shares…
      </p>
    )
  const claim = current.claim
  if (current.error || !claim)
    return (
      <p className="notice" role="status">
        Linked purchase shares are unavailable. The repayment schedule still shows issuer amounts.
      </p>
    )
  if (claim.reversed) return <p className="caption">The linked purchase has been reversed.</p>
  if (!claim.shares.length)
    return (
      <p className="plan-owner">
        <UsersLabel /> Personal purchase · no friend shares recorded
      </p>
    )
  return (
    <section className="plan-participants" aria-label="Linked purchase ownership">
      <div className="today-section-head">
        <h3>Who shares the purchase?</h3>
        <button className="text-button" onClick={() => p.navigate('people')}>
          Shared money <ChevronRight size={14} />
        </button>
      </div>
      <p className="caption">
        These are purchase shares after allocated refunds, not individual installment amounts. Issuer payment and friend
        settlements are independent.
      </p>
      <ul className="participant-list">
        <li className="participant">
          <span className="avatar person-self">Y</span>
          <div>
            <strong>You</strong>
            <small>Your net purchase share</small>
          </div>
          <Money value={claim.own - claim.ownRefunded} />
        </li>
        {claim.shares.map((s) => {
          const name = p.data.accounts.find((a) => a.id === s.person)?.name ?? 'Friend',
            pending = openShare(s)
          return (
            <li className="participant" key={s.person}>
              <span className="avatar">{name.slice(0, 1)}</span>
              <div>
                <strong>{name}</strong>
                <small>
                  Share {fmt(s.amount - s.refunded)} · Settled {fmt(s.settled)}
                </small>
              </div>
              <div className="participant-status">
                <Badge tone={pending === 0 ? 'green' : 'amber'}>
                  {pending > 0 ? 'Friend payment pending' : pending < 0 ? 'You owe refund' : 'Settled'}
                </Badge>
                {pending !== 0 && <Money value={Math.abs(pending)} />}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
function UsersLabel() {
  return (
    <span className="mini-owner" aria-hidden="true">
      Y
    </span>
  )
}

/** For a plan that nothing has been posted against yet. */
function CancelPlan({
  ledger,
  day,
  saved,
  plan,
  quote = false,
}: {
  ledger: ScreenProps['ledger']
  day: ScreenProps['day']
  saved: ScreenProps['saved']
  plan: ScreenProps['data']['plans'][number]
  quote?: boolean
}) {
  const [asking, setAsking] = useState(false),
    [id] = useState(newId),
    noun = quote ? 'quote' : 'plan'
  return (
    <>
      <button className={'button secondary ' + (quote ? '' : 'small')} onClick={() => setAsking(true)}>
        Cancel this {noun}
      </button>
      {asking && (
        <Confirm
          title={'Cancel this ' + noun + '?'}
          action={'Cancel ' + noun}
          danger
          close={() => setAsking(false)}
          run={async () => {
            await ledger.command({ id, type: 'plan-cancel', plan: plan.id, day: day, label: 'Cancel ' + noun })
            saved(quote ? 'EMI quote cancelled' : 'Plan cancelled')
          }}
        >
          <p>
            {plan.name} leaves your plans.{' '}
            {quote
              ? 'The purchase stays on the card in full, and you can add another quote for it later.'
              : 'What you owe stays as it is, and you can add the right plan for it later.'}
          </p>
        </Confirm>
      )}
    </>
  )
}
function CardPlan({ p, plan }: { p: ScreenProps; plan: ScreenProps['data']['plans'][number] }) {
  const t = plan.cardTerms!
  const quote = cardQuote(plan)
  const card = p.data.accounts.find((a) => a.id === plan.debt)
  const terms = p.data.statements.filter((s) => s.card === card?.id).toSorted((a, b) => b.close.localeCompare(a.close))
  const last = terms[0]
  const unbilled = plan.emiAccount ? principalLeft(plan) : 0
  const historyRead = useRead(plan.id, p.rev, () =>
    p.ledger.related<ScheduleRevision>('schedule-revision', 'plan', plan.id),
  )
  const history = historyRead.value
  const show = (mode: 'convert' | 'bill' | 'offset' | 'close', schedule?: string) =>
    p.open({ kind: 'card-emi-post', id: plan.id, entryKind: mode, schedule })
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
            <Money value={last ? remainingBill(last) : 0} />
          </div>
        </div>
        <PlanParticipants p={p} plan={plan} />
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
            <button className="button secondary" onClick={() => p.open({ kind: 'requote', id: plan.id })}>
              {plan.emiAccount ? 'Update remaining schedule' : 'Change instalments'}
            </button>
          )}
          {!plan.emiAccount && !plan.closed && (
            <button className="button primary" onClick={() => show('convert')}>
              Confirm issuer conversion
            </button>
          )}
          {!plan.emiAccount && !plan.closed && (
            <CancelPlan ledger={p.ledger} day={p.day} saved={p.saved} plan={plan} quote />
          )}
          {t.offer === 'cashback' && (
            <button className="button secondary" onClick={() => show('offset')}>
              Post cashback or clawback
            </button>
          )}
          {plan.emiAccount && !plan.closed && unbilled > 0 && (
            <button className="button secondary" onClick={() => show('close')}>
              Post issuer closure
            </button>
          )}
          {plan.closed && <Badge tone="green">Closed {dateName(plan.closed, true)}</Badge>}
        </div>
      </Panel>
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
            const linked = terms.find((s) => s.id === actual?.statement),
              delayedTax = actual?.laterTax?.amount ?? 0
            return (
              <div className="schedule-cols" role="row" key={i.id}>
                <strong role="cell">
                  {dateName(i.due, true)}
                  <small>
                    {actual
                      ? 'Posted ' + dateName(actual.issuerDay ?? actual.day, true)
                      : plan.closed
                        ? 'Closed before posting'
                        : i.roundingDelta
                          ? 'Final rounding ' + fmt(i.roundingDelta)
                          : 'Scheduled'}
                  </small>
                  {actual?.issuerDay && actual.issuerDay !== actual.day && (
                    <small>Counts on {dateName(actual.day, true)}</small>
                  )}
                </strong>
                <span role="cell">
                  <Money value={row.principal} />
                  {i.prior && i.prior.principal !== row.principal && <small>Previously {fmt(i.prior.principal)}</small>}
                </span>
                <span role="cell">
                  <Money value={row.interest} />
                  <small>
                    +{fmt(sum([row.interestGst, delayedTax]))}
                    {actual?.laterTax
                      ? ' · includes ' + fmt(delayedTax) + ' billed separately on a later statement'
                      : ''}
                  </small>
                </span>
                <span role="cell">
                  <Money value={row.fee} />
                  <small>+{fmt(row.feeGst)}</small>
                </span>
                <span role="cell">
                  <Money value={sum([billTotal(row), delayedTax])} />
                  {row.adjustment !== 0 && <small>{fmt(row.adjustment)} rounding</small>}
                </span>
                <span role="cell">
                  {actual ? (
                    <Badge tone={linked && remainingBill(linked) === 0 ? 'green' : 'soft'}>
                      {linked && remainingBill(linked) === 0 ? (linked.creditApplied ? 'Cleared' : 'Paid') : 'Posted'}
                    </Badge>
                  ) : plan.emiAccount && !plan.closed ? (
                    <>
                      <Badge>Scheduled</Badge>
                      <button
                        className="button small secondary"
                        onClick={() => show('bill', i.id)}
                        aria-label={'Post installment due ' + dateName(i.due, true)}
                      >
                        Record posting
                      </button>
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
    </>
  )
}
export function Plans(p: ScreenProps) {
  const [id, setId] = useScreenState('plan', '')
  const plan = p.data.plans.find((x) => x.id === id) ?? p.data.plans[0]
  const loanHistoryRead = useRead(plan && !plan.cardTerms ? plan.id : undefined, p.rev, () =>
    plan ? p.ledger.related<ScheduleRevision>('schedule-revision', 'plan', plan.id) : Promise.resolve([]),
  )
  const loanHistory = loanHistoryRead.value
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
                  <button aria-pressed={a.id === plan.id} onClick={() => setId(a.id)}>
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
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
          <div className="plan-main">
            {plan.cardTerms ? (
              <CardPlan p={p} plan={plan} />
            ) : (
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
                      <Money
                        value={sum(plan.installments.map((i) => i.interest + i.fee - i.paidInterest - i.paidFee))}
                      />
                    </div>
                  </div>
                  <p className="muted">
                    {p.data.accounts.find((a) => a.id === plan.debt)?.name} ·{' '}
                    {plan.installments.filter((i) => !installmentDue(i)).length} of {plan.installments.length} paid
                    {plan.noCost ? ' · No-cost EMI · ' + fmt(plan.subsidy) + ' interest offset recorded' : ''}
                  </p>
                  {p.data.accounts.find((a) => a.id === plan.debt)?.kind === 'loan' && !plan.noCost && (
                    <>
                      <div className="inline-actions">
                        <button
                          className="button small secondary"
                          onClick={() => p.open({ kind: 'loan-revise', id: plan.id })}
                        >
                          Update rate / forecast
                        </button>
                        <button
                          className="button small secondary"
                          onClick={() => p.open({ kind: 'loan-contribution', id: plan.id })}
                        >
                          Receive contribution
                        </button>
                        {plan.loanTerms && (
                          <button
                            className="button small secondary"
                            onClick={() => p.open({ kind: 'loan-payment', id: plan.id })}
                          >
                            Record actual / part payment
                          </button>
                        )}
                      </div>
                      {plan.loanTerms && (
                        <p className="muted">
                          Monthly estimate · {(plan.loanTerms.aprBps / 100).toFixed(2)}% APR · EMI{' '}
                          {fmt(plan.loanTerms.emi)} · rate effective {dateName(plan.loanTerms.effective, true)}
                          {plan.loanTerms.asOf && plan.loanTerms.asOf !== plan.loanTerms.effective
                            ? ' · Forecast as of ' + dateName(plan.loanTerms.asOf, true)
                            : ''}
                        </p>
                      )}
                      <p className="muted">
                        Earmarked contributions remaining:{' '}
                        {fmt(sum(p.data.reserves.filter((r) => r.loanPlan === plan.id).map((r) => r.amount)))}
                      </p>
                      <button className="text-button" onClick={() => p.navigate('activity', { linked: plan.id })}>
                        Loan contributions and repayment history
                      </button>
                    </>
                  )}
                  <PlanParticipants p={p} plan={plan} />
                  {!plan.loanTerms &&
                    !plan.closed &&
                    plan.installments.every((i) => !i.paidPrincipal && !i.paidInterest && !i.paidFee) && (
                      <div className="inline-actions">
                        <CancelPlan ledger={p.ledger} day={p.day} saved={p.saved} plan={plan} />
                      </div>
                    )}
                </Panel>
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
                          <small>{fmt(i.paidPrincipal + i.paidInterest + i.paidFee)} paid</small>
                        </strong>
                        <span role="cell">
                          <Money value={i.principal} />
                        </span>
                        <span role="cell">
                          <Money value={i.interest} />
                        </span>
                        <span role="cell">
                          <Money value={i.fee} />
                        </span>
                        <span role="cell">
                          <Money value={installmentDue(i)} />
                        </span>
                        <span role="cell">
                          {installmentDue(i) ? (
                            <button
                              className="button small secondary"
                              aria-label={'Pay installment due ' + dateName(i.due, true)}
                              onClick={() =>
                                p.open({
                                  kind: plan.loanTerms ? 'loan-payment' : 'installment',
                                  id: plan.id,
                                  schedule: i.id,
                                })
                              }
                            >
                              Record
                            </button>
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
                    <details
                      className="form-details schedule-history"
                      aria-busy={loanHistoryRead.updating || undefined}
                    >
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
                                    {dateName(i.due, true)} ·{' '}
                                    {installmentDue(i) ? 'Forecast at revision' : 'Paid at revision'}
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
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
