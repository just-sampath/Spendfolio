import {
  closingBalances,
  cardUse,
  latestBillLeft,
  liveStatementBills,
  settlementPercent,
} from '../../../domain/card-balance'
import { CardStatementImports } from '../statements/statement-import'
import { CardClosingPreference } from '../statements/statement-settings'
import { useMemo } from 'react'
import { ArrowUpRight, BarChart3, CreditCard, FileText } from 'lucide-react'
import { cardMovementSelection } from '../../../data/card-activity'
import {
  dateName,
  fmt,
  remainingBill,
  remainingMinimum,
  roundingAccepted,
  statementDifference,
  sum,
} from '../../../domain/math'
import { Add, Badge, Empty, Field, LedgerSum, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { ClosingDayPayments, ReleasedFromBill } from '../entries/bill-date-effects'
import type { ScreenProps } from '../../shared/types'
import { MonthInput } from '../../shared/components/month-control'
import { QueryRows } from '../entries/entry-list'
import { useScreenState } from '../../shared/screen-history'
import { Button } from '../../shared/components/button'
import { Select } from '../../shared/components/inputs'

/** The remembered choice, unless the list no longer offers it, as after its bill is withdrawn. */
export function offeredCycle(saved: string, bills: readonly { id: string }[]) {
  const offered = saved === 'all' || (saved === 'unbilled' ? bills.length > 0 : bills.some((bill) => bill.id === saved))
  return offered ? saved : (bills[0]?.id ?? 'all')
}

function CardCycle({
  ledger,
  rev,
  month,
  day,
  inspect,
  accounts,
  categories,
  card,
  bills,
  mode,
  setMode,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'month' | 'day' | 'inspect'> & {
  accounts: ScreenProps['data']['accounts']
  categories: ScreenProps['data']['catalog']['categories']
  card: string
  bills: ScreenProps['data']['statements']
  mode: 'bill' | 'calendar'
  setMode: (mode: 'bill' | 'calendar') => void
}) {
  const latest = bills[0]
  const [savedCycle, setCycle] = useScreenState('card-cycle', () => ({
    card,
    bill: latest?.id ?? 'all',
    calendar: month,
  }))
  const cycle = savedCycle.card === card ? savedCycle : { card, bill: latest?.id ?? 'all', calendar: month }
  if (cycle !== savedCycle) setCycle(cycle)
  const { calendar } = cycle
  const choice = mode === 'calendar' ? 'calendar' : offeredCycle(cycle.bill, bills)
  const setChoice = (next: string) => {
    if (next === 'calendar') setMode('calendar')
    else {
      setCycle({ ...cycle, bill: next })
      setMode('bill')
    }
  }
  const { filters, movementCycle } = cardMovementSelection(card, bills, choice, calendar, day)
  return (
    <Panel title="Card activity by cycle" eyebrow="ACTUAL POSTED MOVEMENTS" className="card-activity-panel">
      <div className="cycle-control">
        <Field label="Statement or cycle">
          <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
            {bills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {dateName(b.close, true)}
              </option>
            ))}
            {latest && <option value="unbilled">Since latest close</option>}
            <option value="calendar">Calendar month</option>
            <option value="all">All recorded card activity</option>
          </Select>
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
        ledger={ledger}
        rev={rev}
        accounts={accounts}
        categories={categories}
        inspect={inspect}
        filters={filters}
        empty={choice === 'calendar' ? 'No card movements in this calendar month' : 'No card movements in this cycle'}
        movementAccount={card}
        movementCycle={movementCycle}
      />
    </Panel>
  )
}

export function Cards(p: ScreenProps) {
  const billsDue = (id: string) => latestBillLeft(p.data.statements, id)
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
  const liveBills = liveStatementBills(bills)
  const closingVersion = useMemo(
    () => ({ revision: p.rev, bills: p.data.statements, months: p.data.catalog.months }),
    [p.rev, p.data.statements, p.data.catalog.months],
  )
  const closingRead = useRead(card && liveBills.length ? card.id : undefined, closingVersion, () =>
    closingBalances(p.ledger, p.data.catalog.months, card, bills),
  )
  const { owed: now, unbilled, limit, available, percent: use } = cardUse(card, p.data.plans)
  const settled = main ? settlementPercent(main) : 0
  const summary = card ? (
    <div key="bill-summary" className="card-command">
      <article className="folio-hero card-due feature-balance" aria-label="Latest card bill">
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
              aria-valuenow={Math.round(settled)}
            >
              <span style={{ width: settled + '%' }} />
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
            <ClosingDayPayments ledger={p.ledger} rev={p.rev} inspect={p.inspect} bill={main} />
            <ReleasedFromBill ledger={p.ledger} rev={p.rev} inspect={p.inspect} bill={main} />
          </>
        )}
        <div className="card-due-actions">
          <Button
            tone="bare"
            className="button card-pay"
            onClick={() => p.open({ kind: 'entry', entryKind: 'card-payment', account: card.id, statement: main?.id })}
          >
            <ArrowUpRight size={16} /> Record payment
          </Button>
          <Button
            tone="bare"
            className="button card-statement"
            onClick={() => p.open({ kind: 'statement', account: card.id })}
          >
            <FileText size={17} /> Add statement
          </Button>
        </div>
      </article>
      <section className="card-position" aria-label="Current card position">
        <header className="today-section-head">
          <h2>Current position</h2>
          <Button tone="text" onClick={() => p.open({ kind: 'account', id: card.id })}>
            Edit card
          </Button>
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
              {fmt(available)} available of {fmt(limit)}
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
            <Button tone="text" onClick={() => p.open({ kind: 'rewards', account: card.id })}>
              Update points
            </Button>
          </div>
        </div>
      </section>
    </div>
  ) : null
  const cycle = card ? (
    <CardCycle
      key={'cycle:' + card.id}
      ledger={p.ledger}
      rev={p.rev}
      month={p.month}
      day={p.day}
      inspect={p.inspect}
      accounts={p.data.accounts}
      categories={p.data.catalog.categories}
      card={card.id}
      bills={bills}
      mode={mode}
      setMode={setMode}
    />
  ) : null
  return (
    <div className="cards-view">
      <Section
        eyebrow="BILLING & CREDIT"
        title="Cards."
        description="Know the difference between what you’ve charged and what your issuer expects next."
        action={
          <div className="toolbar inline">
            <Button onClick={() => p.navigate('card-analytics')}>
              <BarChart3 size={17} /> Card analytics
            </Button>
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
              <Button tone="bare" key={a.id} aria-pressed={a.id === card.id} onClick={() => setSelection(a.id)}>
                {a.name}
              </Button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Card activity period">
            <Button tone="bare" aria-pressed={mode === 'bill'} onClick={() => setMode('bill')}>
              By bill
            </Button>
            <Button tone="bare" aria-pressed={mode === 'calendar'} onClick={() => setMode('calendar')}>
              By month
            </Button>
          </div>
          {mode === 'calendar' ? [cycle, summary] : [summary, cycle]}
          <CardStatementImports
            key={'statement-imports:' + card.id}
            ledger={p.ledger}
            rev={p.rev}
            demo={p.demo}
            data={p.data}
            navigate={p.navigate}
            open={p.open}
            saved={p.saved}
            card={card.id}
          />
          <CardClosingPreference
            key={'card-closing:' + card.id}
            ledger={p.ledger}
            rev={p.rev}
            saved={p.saved}
            card={card}
          />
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
                      <Button
                        size="compact"
                        onClick={() => p.open({ kind: 'statement', id: statement.id, account: card.id })}
                      >
                        Review
                      </Button>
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
              <Button onClick={() => p.open({ kind: 'entry', entryKind: 'cashback', account: card.id })}>
                Record direct cashback
              </Button>
              <Button onClick={() => p.open({ kind: 'reward-program', account: card.id })}>Reward program</Button>
              <Button onClick={() => p.open({ kind: 'rewards', account: card.id })}>Record points</Button>
              <Button
                tone="primary"
                disabled={!p.data.rewardPrograms.some((x) => x.card === card.id && x.statement)}
                onClick={() => p.open({ kind: 'reward-credit', account: card.id })}
              >
                Redeem to statement
              </Button>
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
                          {dateName(r.date)} · {r.kind}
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
