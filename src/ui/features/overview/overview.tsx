import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CirclePlus,
  CreditCard,
  PiggyBank,
  Plus,
  Users,
  Wallet,
} from 'lucide-react'
import { addMonths, dateName, FIRST_MONTH, installmentDue, monthName, remainingBill, sum } from '../../../domain/math'
import { billTotal, expectedRow } from '../../../domain/card-emi'
import { balances } from '../../../data/queries'
import type { ScreenProps } from '../../shared/types'
import { Badge, Empty, LedgerSum, Money, Panel, Section } from '../../shared/components/panels'
import { EntryList } from '../../shared/components/entry-rows'
import { Bars } from '../../shared/components/cash-chart'

export function upcoming(p: ScreenProps) {
  const latest = new Map<string, ScreenProps['data']['statements'][number]>()
  for (const s of p.data.statements.filter((x) => x.close <= p.day)) {
    const old = latest.get(s.card)
    if (!old || old.close < s.close) latest.set(s.card, s)
  }
  return [
    ...[...latest.values()]
      .filter((s) => remainingBill(s) > 0)
      .map((s) => ({
        id: s.id,
        label: p.data.accounts.find((a) => a.id === s.card)?.name ?? 'Card statement',
        type: 'Card balance due',
        day: s.due,
        amount: remainingBill(s),
        route: 'cards' as const,
      })),
    ...p.data.subscriptions
      .filter((s) => s.status === 'active')
      .map((s) => ({
        id: s.id,
        label: s.name,
        type: 'Subscription renewal',
        day: s.next,
        amount: s.amount,
        route: 'subscriptions' as const,
      })),
    ...p.data.plans.flatMap((p) => {
      const row = p.closed ? undefined : p.installments.find((i) => (p.cardTerms ? !i.actual : installmentDue(i) > 0))
      return row
        ? [
            {
              id: p.id,
              label: p.name,
              type: p.cardTerms ? 'Upcoming card EMI' : 'Installment due',
              day: row.due,
              amount: p.cardTerms ? billTotal(expectedRow(row)) : installmentDue(row),
              route: 'plans' as const,
            },
          ]
        : []
    }),
    ...p.data.holdings.flatMap((h) =>
      h.next
        ? [
            {
              id: h.id,
              label: h.name,
              type: 'Holding schedule',
              day: h.next,
              amount: h.expected ?? 0,
              route: 'holdings' as const,
            },
          ]
        : [],
    ),
  ].sort((a, b) => a.day.localeCompare(b.day) || a.label.localeCompare(b.label))
}
export function Overview(p: ScreenProps) {
  const { data, month, navigate, open, inspect, workspaceRead } = p
  const missingMonth = workspaceRead?.loading || !!workspaceRead?.error
  const showAmount = (value: number) => (missingMonth ? '—' : <Money value={value} />)
  const b = balances(data.accounts)
  const held = sum(data.reserves.map((r) => r.amount))
  const previousMonth = month > FIRST_MONTH ? addMonths(month + '-01', -1).slice(0, 7) : undefined
  const roll = data.months.find((r) => r.month === month),
    old = data.months.find((r) => r.month === previousMonth)
  const queue = upcoming(p),
    nextBill = queue.find((item) => item.route === 'cards')
  const first = queue.slice(0, 1)
  const next = nextBill && !first.includes(nextBill) ? nextBill : queue[1]
  const featured = next ? [...first, next] : first
  const other = queue.filter((item) => !featured.includes(item)).slice(0, 2)
  const compare = roll && old && old.spend > 0 ? Math.round(((roll.spend - old.spend) / old.spend) * 100) : null
  const dueRows = (rows: typeof queue) => (
    <ul className="due-list">
      {rows.map((a) => (
        <li key={a.route + ':' + a.id}>
          <button onClick={() => navigate(a.route)} className={a.route === 'cards' ? 'due-card' : ''}>
            <time className="date-chip" dateTime={a.day}>
              <strong>{Number(a.day.slice(-2))}</strong>
              <small>{dateName(a.day).replace(/^[0-9]+\s/, '')}</small>
            </time>
            <span>
              <strong>{a.label}</strong>
              <small>{a.type}</small>
            </span>
            <Money value={a.amount} />
            <ChevronRight size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <div className="today-view">
      <Section
        title="Today"
        eyebrow={dateName(p.day, true)}
        action={<Badge tone={p.demo ? 'amber' : 'green'}>{p.demo ? 'Sample book' : 'Private vault'}</Badge>}
      />
      {!data.accounts.length && (
        <Panel className="first-step">
          <Empty
            title="Your book starts here"
            description="Add a bank account, wallet or cash balance. Nothing starts with sample money."
            action={
              <button className="button primary" onClick={() => open({ kind: 'account' })}>
                <CirclePlus size={17} /> Add an account
              </button>
            }
          />
        </Panel>
      )}
      <section className="today-balance" aria-label="Live balance summary">
        <div className="balance-highlight">
          <div>
            <p className="hero-label">Available after reserves</p>
            <Money value={b.cash - held} className="net" />
          </div>
          <span className="balance-stamp">
            <Wallet size={15} /> Liquid
          </span>
        </div>
        <p className="balance-qualification">Before upcoming bills and payments.</p>
        <details className="balance-details">
          <summary>
            Balance breakdown{' '}
            <span className="balance-chevron">
              <ChevronDown size={17} />
            </span>
          </summary>
          <LedgerSum
            label="Available to use"
            lines={[
              { label: 'Bank, cash and wallets', value: b.cash },
              { label: 'Set aside', value: held, operator: '−' },
              { label: 'Available', value: b.cash - held, operator: '=' },
            ]}
          />
          <dl className="hero-foot">
            <div>
              <dt>
                <CreditCard size={14} /> Card payable
              </dt>
              <dd>
                <Money
                  value={sum(data.accounts.filter((a) => a.kind === 'card').map((a) => Math.max(0, -a.balance)))}
                />
              </dd>
            </div>
            <div>
              <dt>
                <CreditCard size={14} /> Loan principal
              </dt>
              <dd>
                <Money
                  value={sum(data.accounts.filter((a) => a.kind === 'loan').map((a) => Math.max(0, -a.balance)))}
                />
              </dd>
            </div>
            <div>
              <dt>
                <Users size={14} /> Friends owe you
              </dt>
              <dd>
                <Money value={b.receivable} />
              </dd>
            </div>
            <div>
              <dt>
                <Users size={14} /> You owe friends
              </dt>
              <dd>
                <Money value={b.payable} />
              </dd>
            </div>
            <div>
              <dt>
                <PiggyBank size={14} /> Holdings
              </dt>
              <dd>
                <Money value={b.holdings} />
              </dd>
            </div>
            <div>
              <dt>
                <Wallet size={14} /> Net worth
              </dt>
              <dd>
                <Money value={b.net} />
              </dd>
            </div>
          </dl>
        </details>
      </section>
      <section className="today-quick" aria-label="Quick log">
        <div className="today-section-head">
          <h2>Quick log</h2>
        </div>
        <div className="quick-templates">
          {data.templates.slice(0, 4).map((t) => (
            <button key={t.id} className="quick-template" onClick={() => open({ kind: 'entry', template: t.id })}>
              <span>{t.name}</span>
              <Money value={t.amount} />
            </button>
          ))}
          {data.templates.length === 0 && (
            <button className="quick-template" onClick={() => open({ kind: 'entry' })}>
              <Plus size={15} /> Add manually
            </button>
          )}
          <button
            className="quick-template manage-template"
            onClick={() => (data.templates.length ? navigate('settings') : open({ kind: 'template' }))}
          >
            {data.templates.length ? 'Manage templates' : 'Create a template'}
          </button>
        </div>
      </section>
      <Panel
        className="today-list due-panel"
        title="Coming up"
        action={<CalendarDays className="subtle-icon" size={18} />}
      >
        {featured.length ? (
          <>
            {dueRows(featured)}
            {other.length > 0 && (
              <details className="today-more">
                <summary>
                  More upcoming <ChevronDown size={14} />
                </summary>
                {dueRows(other)}
              </details>
            )}
          </>
        ) : (
          <Empty title="All clear" description="Bills, repayments and renewals will appear here." />
        )}
      </Panel>
      <Panel
        className="today-list ledger-panel"
        title="Recently logged"
        action={
          <button className="text-button" onClick={() => navigate('activity')}>
            All activity <ArrowRight size={15} />
          </button>
        }
      >
        {missingMonth ? (
          <p className="muted">
            {workspaceRead?.error ? 'This month could not be read.' : 'Reading entries for this month…'}
          </p>
        ) : data.recent.length ? (
          <EntryList
            items={data.recent.slice(0, 3)}
            accounts={data.accounts}
            categories={data.catalog.categories}
            inspect={inspect}
            voided={data.voided}
          />
        ) : (
          <Empty title="Nothing recorded this month" description="Add an entry whenever money moves." />
        )}
      </Panel>
      <div className="today-trends">
        <div className="today-metrics">
          <div className="today-section-head">
            <h2>Month in review</h2>
            <button className="text-button" onClick={() => navigate('reports')}>
              See insights <ArrowRight size={15} />
            </button>
          </div>
          <p className="muted">{monthName(month)} · personal spending and income</p>
          <div className="summary-rail">
            <div>
              <span>Personal spending</span>
              <strong>{showAmount(roll?.spend ?? 0)}</strong>
              {compare !== null && (
                <small>
                  {compare === 0 ? 'Flat vs prior month' : (compare > 0 ? '+' : '') + compare + '% vs prior month'}
                </small>
              )}
            </div>
            <div>
              <span>Income</span>
              <strong>{showAmount(roll?.income ?? 0)}</strong>
              <small>Excludes reimbursements</small>
            </div>
            <div>
              <span>Refunds &amp; cashback</span>
              <strong>{showAmount(sum([roll?.refund ?? 0, roll?.cashback ?? 0]))}</strong>
              <small>Tracked separately</small>
            </div>
          </div>
        </div>
        <Panel
          className="chart-panel today-list"
          title="Cash flow"
          eyebrow="MONEY IN MOTION"
          action={
            <button className="icon-button plain" aria-label="Open reports" onClick={() => navigate('reports')}>
              <ArrowUpRight size={20} />
            </button>
          }
        >
          <div className="flow-totals">
            <div>
              <small>
                <ArrowDownLeft size={14} /> In
              </small>
              <strong>{showAmount(roll?.cashIn ?? 0)}</strong>
            </div>
            <div>
              <small>
                <ArrowUpRight size={14} /> Out
              </small>
              <strong>{showAmount(roll?.cashOut ?? 0)}</strong>
            </div>
          </div>
          <Bars rolls={missingMonth ? undefined : data.months} month={month} />
          <div className="chart-foot">
            <span>
              <span className="dot green-dot" /> Cash in
            </span>
            <span>
              <span className="dot violet-dot" /> Cash out
            </span>
            <small>{monthName(month)}</small>
          </div>
        </Panel>
      </div>
    </div>
  )
}
