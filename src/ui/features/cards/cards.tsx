import { CardStatementImports } from '../statements/statement-import'
import { CardClosingPreference } from '../statements/statement-settings'
import { useMemo } from 'react'
import { ArrowUpRight, BarChart3, CreditCard, FileText } from 'lucide-react'
import { cardMovementSelection } from '../../../data/card-activity'
import {
  dateName,
  fmt,
  principalLeft,
  remainingBill,
  remainingMinimum,
  roundingAccepted,
  statementDifference,
  sum,
} from '../../../domain/math'
import { balanceAt } from '../../../domain/ledger/rollup'
import { billTotals } from '../../../domain/statements'
import {
  movedIssuerCharges,
  placedClosingLedger,
  placedMovements,
  sourcePlacements,
} from '../../../domain/statement-attribution'
import { Add, Badge, Empty, Field, LedgerSum, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { ClosingDayPayments, ReleasedFromBill } from '../entries/entry-parts'
import type { ScreenProps } from '../../shared/types'
import { MonthInput } from '../../shared/components/month-control'
import { QueryRows } from '../entries/entry-list'
import { useScreenState } from '../../shared/screen-history'

function CardCycle({
  p,
  card,
  bills,
  mode,
  setMode,
}: {
  p: ScreenProps
  card: string
  bills: ScreenProps['data']['statements']
  mode: 'bill' | 'calendar'
  setMode: (mode: 'bill' | 'calendar') => void
}) {
  const latest = bills[0]
  const [savedCycle, setCycle] = useScreenState('card-cycle', () => ({
    card,
    bill: latest?.id ?? 'all',
    calendar: p.month,
  }))
  const cycle = savedCycle.card === card ? savedCycle : { card, bill: latest?.id ?? 'all', calendar: p.month }
  if (cycle !== savedCycle) setCycle(cycle)
  const { calendar } = cycle
  const choice = mode === 'calendar' ? 'calendar' : cycle.bill
  const setChoice = (next: string) => {
    if (next === 'calendar') setMode('calendar')
    else {
      setCycle({ ...cycle, bill: next })
      setMode('bill')
    }
  }
  const { filters, movementCycle } = cardMovementSelection(card, bills, choice, calendar, p.day)
  return (
    <Panel title="Card activity by cycle" eyebrow="ACTUAL POSTED MOVEMENTS" className="card-activity-panel">
      <div className="cycle-control">
        <Field label="Statement or cycle">
          <select value={choice} onChange={(e) => setChoice(e.target.value)}>
            {bills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {dateName(b.close, true)}
              </option>
            ))}
            {latest && <option value="unbilled">Since latest close</option>}
            <option value="calendar">Calendar month</option>
            <option value="all">All recorded card activity</option>
          </select>
        </Field>
        {choice === 'calendar' && (
          <div className="toolbar report-controls">
            <Field label="Card calendar month">
              <MonthInput month={calendar} onMonthChange={(calendar) => setCycle({ ...cycle, calendar })} />
            </Field>
          </div>
        )}
      </div>
      <p className="caption">
        {choice === 'calendar'
          ? 'Calendar month groups movements by their actual local transaction date, independent of the statement close. It is not the amount due.'
          : 'Actual card-account movements only. Charges are negative; issuer credits and payments are positive. Compare these dated amounts to the issuer’s records; movements confirmed after the close belong to the following cycle and keep their actual date.'}{' '}
        Points used at checkout don't create an extra posting.
      </p>
      <QueryRows
        p={p}
        filters={filters}
        empty={choice === 'calendar' ? 'No card movements in this calendar month' : 'No card movements in this cycle'}
        movementAccount={card}
        movementCycle={movementCycle}
      />
    </Panel>
  )
}

export function Cards(p: ScreenProps) {
  const billsDue = (id: string) =>
    remainingBill(
      p.data.statements.filter((b) => b.card === id).toSorted((a, b) => b.close.localeCompare(a.close))[0] ??
        ({ total: 0, paid: 0 } as (typeof p.data.statements)[number]),
    )
  const cards = p.data.accounts
    .filter((a) => a.kind === 'card' && !a.archived)
    .sort((a, b) => billsDue(b.id) - billsDue(a.id) || a.name.localeCompare(b.name))
  // Paying or withdrawing a bill changes the order; the card on screen stays.
  const [selection, setSelection] = useScreenState('card', () => p.initialFilters?.account ?? cards[0]?.id ?? '')
  const [mode, setMode] = useScreenState<'bill' | 'calendar'>('cycle-mode', 'bill')
  const card = cards.find((a) => a.id === selection) ?? cards[0]
  const bills = p.data.statements.filter((s) => s.card === card?.id)
  const main = bills[0]
  const points = sum(p.data.rewards.filter((r) => r.card === card?.id).map((r) => r.points))
  const liveBills = bills.slice(0, 8) // bounded live recalculation; historical snapshots remain preserved
  const closingVersion = useMemo(
    () => ({ revision: p.rev, bills: p.data.statements, months: p.data.catalog.months }),
    [p.rev, p.data.statements, p.data.catalog.months],
  )
  const closingRead = useRead(
    card && liveBills.length ? card.id : undefined,
    closingVersion,
    async (): Promise<Record<string, number>> => {
      if (!card || !liveBills.length) return {}
      const known = new Map(bills.map((statement) => [statement.id, statement]))
      const [{ placement }, oldMoved] = await Promise.all([
        sourcePlacements(p.ledger, card.id),
        movedIssuerCharges(p.ledger, card.id, known, liveBills[0].close, liveBills.at(-1)!.close),
      ])
      const closingRows = await Promise.all(
        liveBills.map(async (statement) => {
          const [raw, moves] = await Promise.all([
            balanceAt(p.ledger, p.data.catalog.months, card.id, statement.close),
            placedMovements(p.ledger, card.id, placement, statement.start, statement.close),
          ])
          const scoped = [...new Map([...oldMoved, ...moves].map((entry) => [entry.id, entry])).values()]
          return [
            statement.id,
            placedClosingLedger(raw, billTotals(statement, scoped), statement, scoped, known, placement),
          ] as const
        }),
      )
      return Object.fromEntries(closingRows)
    },
  )
  const now = Math.max(0, -(card?.balance ?? 0)),
    limit = card?.limit ?? 0
  const unbilled = sum(
    p.data.plans.filter((x) => x.debt === card?.id && x.cardTerms && x.emiAccount).map(principalLeft),
  )
  const use = limit ? Math.round(((now + unbilled) / limit) * 100) : 0
  const summary = card ? (
    <div key="bill-summary" className="card-command">
      <article className="folio-hero card-due" aria-label="Latest card bill">
        <div className="card-due-identity">
          <span>
            <CreditCard size={19} /> {card.name}
          </span>
          <span>•••• {card.lastFour ?? '••••'}</span>
        </div>
        <div className="card-due-main">
          <div>
            <p className="hero-label">{main ? 'Statement left to pay' : 'Statement not recorded'}</p>
            {main ? <Money value={remainingBill(main)} className="net" /> : <p className="card-no-bill">No bill yet</p>}
          </div>
          {main && (
            <div className="card-due-date">
              <span>Due date</span>
              <strong>{dateName(main.due, true)}</strong>
              {remainingBill(main) === 0 && <span className="bill-cleared">Statement cleared</span>}
            </div>
          )}
        </div>
        {main && (
          <>
            <div
              className="bill-progress"
              role="progressbar"
              aria-label="Statement settlement progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                main.total
                  ? Math.min(100, Math.round(((main.paid + (main.creditApplied ?? 0)) / main.total) * 100))
                  : 100
              }
            >
              <span
                style={{
                  width:
                    (main.total ? Math.min(100, ((main.paid + (main.creditApplied ?? 0)) / main.total) * 100) : 100) +
                    '%',
                }}
              />
            </div>
            <div className="card-bill-note">
              <span>
                {fmt(main.paid)} paid · {fmt(main.creditApplied ?? 0)} issuer credit of {fmt(main.total)}
              </span>
              <span>
                {dateName(main.start)} – {dateName(main.close, true)}
              </span>
            </div>
          </>
        )}
        {main && (
          <LedgerSum
            label="Statement reconciliation"
            lines={[
              { label: 'Printed statement total', value: main.total },
              { label: 'Recorded payments', value: main.paid, operator: '−' },
              { label: 'Issuer credit applied', value: main.creditApplied ?? 0, operator: '−' },
            ]}
          />
        )}
        {main && (
          <>
            <ClosingDayPayments p={p} bill={main} />
            <ReleasedFromBill p={p} bill={main} />
          </>
        )}
        <div className="card-due-actions">
          <button
            className="button card-pay"
            onClick={() => p.open({ kind: 'entry', entryKind: 'card-payment', account: card.id, statement: main?.id })}
          >
            <ArrowUpRight size={16} /> Record payment
          </button>
          <button className="button card-statement" onClick={() => p.open({ kind: 'statement', account: card.id })}>
            <FileText size={17} /> Add statement
          </button>
        </div>
      </article>
      <section className="card-position" aria-label="Current card position">
        <header className="today-section-head">
          <h2>Current position</h2>
          <button className="text-button" onClick={() => p.open({ kind: 'account', id: card.id })}>
            Edit card
          </button>
        </header>
        <div className="card-position-values">
          <div>
            <small>Posted card payable</small>
            <Money value={now} />
            <span>All posted balance, not just this bill</span>
          </div>
          <div>
            <small>Unbilled linked EMI principal</small>
            <Money value={unbilled} />
            <span>Not part of statement due</span>
          </div>
        </div>
        <div className="card-credit">
          <div>
            <strong>{use}% utilised</strong>
            <span>
              {fmt(Math.max(0, limit - now - unbilled))} available of {fmt(limit)}
              {(card.balance ?? 0) > 0 ? ' · ' + fmt(card.balance) + ' credit balance' : ''}
            </span>
          </div>
          <div
            className="progress"
            role="progressbar"
            aria-label="Card utilisation"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(use, 100)}
          >
            <span style={{ width: Math.min(use, 100) + '%' }} />
          </div>
        </div>
        <div className="card-minor">
          <div>
            <small>Minimum left</small>
            {main ? <Money value={remainingMinimum(main)} /> : <strong>Not recorded</strong>}
          </div>
          <div>
            <small>Billing cycle</small>
            <strong>{card.cycleDay ? 'Day ' + card.cycleDay : 'Manual'}</strong>
            <span>{card.dueDay ? 'Typical due day ' + card.dueDay : 'Due date on each bill'}</span>
          </div>
          <div>
            <small>Reward points</small>
            <strong>{points.toLocaleString('en-IN')}</strong>
            <button className="text-button" onClick={() => p.open({ kind: 'rewards', account: card.id })}>
              Update points
            </button>
          </div>
        </div>
      </section>
    </div>
  ) : null
  const cycle = card ? (
    <CardCycle key={'cycle:' + card.id} p={p} card={card.id} bills={bills} mode={mode} setMode={setMode} />
  ) : null
  return (
    <div className="cards-view">
      <Section
        eyebrow="BILLING & CREDIT"
        title="Cards."
        description="Know the difference between what you’ve charged and what your issuer expects next."
        action={
          <div className="toolbar inline">
            <button type="button" className="button secondary" onClick={() => p.navigate('card-analytics')}>
              <BarChart3 size={17} /> Card analytics
            </button>
            <Add label="New card" click={() => p.open({ kind: 'account', entryKind: 'card' })} />
          </div>
        }
      />
      {!card ? (
        <Panel>
          <Empty
            title="No credit cards"
            description="Add a card to track utilisation, billing cycles, points and repayments."
          />
        </Panel>
      ) : (
        <>
          <div className="segmented" role="group" aria-label="Choose card">
            {cards.map((a) => (
              <button key={a.id} aria-pressed={a.id === card.id} onClick={() => setSelection(a.id)}>
                {a.name}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Card activity period">
            <button type="button" aria-pressed={mode === 'bill'} onClick={() => setMode('bill')}>
              By bill
            </button>
            <button type="button" aria-pressed={mode === 'calendar'} onClick={() => setMode('calendar')}>
              By month
            </button>
          </div>
          {mode === 'calendar' ? [cycle, summary] : [summary, cycle]}
          <CardStatementImports key={'statement-imports:' + card.id} p={p} card={card.id} />
          <CardClosingPreference key={'card-closing:' + card.id} p={p} card={card} />
          <Panel title="Statement history" className="separate" eyebrow="ISSUER SNAPSHOTS">
            <ReadNotice
              read={closingRead}
              loading="Checking current closing balances…"
              updating="Updating closing balances…"
            />
            {closingRead.error && (
              <p className="caption">Showing saved closing balances because live balances could not be read.</p>
            )}
            {bills.length ? (
              <ul className="statement-list" aria-busy={closingRead.loading || closingRead.updating || undefined}>
                {bills.map((statement, index) => {
                  const liveClosing = index < liveBills.length ? closingRead.value?.[statement.id] : undefined
                  const saved = liveClosing === undefined
                  const checked = { ...statement, ledger: liveClosing ?? statement.ledger }
                  const difference = statementDifference(checked),
                    rounded = roundingAccepted(checked)
                  const checkLabel = rounded
                    ? 'Issuer rounding'
                    : difference === 0
                      ? 'Ledger total matches'
                      : statement.rounding && Math.abs(difference) <= 100
                        ? 'Rounding needs posting'
                        : fmt(Math.abs(difference)) + ' difference'
                  return (
                    <li key={statement.id}>
                      <div>
                        <strong>{statement.name}</strong>
                        <small>
                          {dateName(statement.start)} to {dateName(statement.close)} · Due {dateName(statement.due)}
                        </small>
                        <small>
                          {saved ? 'Saved on close: ' : 'Recorded on close: '}
                          {fmt(Math.max(0, -checked.ledger))} · Paid {fmt(statement.paid)} · Issuer credit{' '}
                          {fmt(statement.creditApplied ?? 0)}
                        </small>
                      </div>
                      <Badge tone={difference === 0 || rounded ? 'green' : 'amber'}>
                        {saved
                          ? difference === 0 && !rounded
                            ? 'Saved balance matches'
                            : 'Saved check: ' + checkLabel
                          : checkLabel}
                      </Badge>
                      <div className="right">
                        <Money value={statement.total} />
                        <small>{fmt(remainingBill(statement))} left</small>
                      </div>
                      <button
                        className="button small secondary"
                        onClick={() => p.open({ kind: 'statement', id: statement.id, account: card.id })}
                      >
                        Review
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <Empty
                title="No statement snapshots"
                description="Add the total, minimum and dates from your issuer to track the bill separately."
              />
            )}
          </Panel>
          <Panel title="Credit-card rewards" eyebrow="PROGRAM & POSTED BENEFITS" className="separate">
            <p className="caption">
              <strong>{points.toLocaleString('en-IN')} points</strong> · Points are not money until redeemed; cashback
              is a separate posted credit.
            </p>
            <div className="toolbar inline">
              <button
                className="button secondary"
                onClick={() => p.open({ kind: 'entry', entryKind: 'cashback', account: card.id })}
              >
                Record direct cashback
              </button>
              <button className="button secondary" onClick={() => p.open({ kind: 'reward-program', account: card.id })}>
                Reward program
              </button>
              <button className="button secondary" onClick={() => p.open({ kind: 'rewards', account: card.id })}>
                Record points
              </button>
              <button
                className="button primary"
                disabled={!p.data.rewardPrograms.some((x) => x.card === card.id && x.statement)}
                onClick={() => p.open({ kind: 'reward-credit', account: card.id })}
              >
                Redeem to statement
              </button>
            </div>
            {p.data.rewardPrograms
              .filter((x) => x.card === card.id)
              .map((x) => (
                <p key={x.id} className="caption">
                  {x.name} ·{' '}
                  {x.checkout
                    ? x.checkout.points + ' checkout points = ' + fmt(x.checkout.value)
                    : 'Checkout redemption off'}{' '}
                  ·{' '}
                  {x.statement
                    ? x.statement.points +
                      ' points = ' +
                      fmt(x.statement.value) +
                      ' statement credit, minimum ' +
                      x.statement.minimumPoints +
                      ' points'
                    : 'Statement redemption off'}
                </p>
              ))}
          </Panel>
          {p.data.rewards.some((r) => r.card === card.id) && (
            <Panel className="separate" title="Points activity">
              <ul className="simple-list">
                {p.data.rewards
                  .filter((r) => r.card === card.id)
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((r) => (
                    <li key={r.id}>
                      <div>
                        <strong>{r.note}</strong>
                        <small>
                          {dateName(r.date)} · {r.kind ?? 'Legacy points change'}
                          {r.value !== undefined ? ' · ' + fmt(r.value) : ''}
                        </small>
                      </div>
                      <strong>
                        {r.points > 0 ? '+' : ''}
                        {r.points.toLocaleString('en-IN')} pts
                      </strong>
                    </li>
                  ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  )
}
