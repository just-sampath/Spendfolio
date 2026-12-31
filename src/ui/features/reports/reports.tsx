import { useMemo } from 'react'
import { ArrowDownLeft, ArrowDownToLine, ArrowUpRight, Globe2 } from 'lucide-react'
import { balances } from '../../../data/queries'
import type { Filters } from '../../../data/queries'
import { allMeasures } from '../../../data/report-scope'
import type { ReportMeasure } from '../../../data/report-scope'
import {
  dateName,
  dayInRange,
  FIRST_DAY,
  LAST_DAY,
  monthEnd,
  monthName,
  sum,
  trailingSixMonths,
} from '../../../domain/math'
import { CategoryIcon } from '../../shared/components/category-icon'
import { download } from '../../shared/download'
import { Empty, Field, LedgerSum, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import { iconStyle } from '../../shared/tint'
import type { ScreenProps } from '../../shared/types'
import { Bars } from '../../shared/components/cash-chart'
import { useRollupRead } from '../../shared/rollup-read'
import { useScreenState } from '../../shared/screen-history'

const reportDateLabel = (date: string, emptyLabel: string) =>
  date ? (dayInRange(date) ? dateName(date, true) : 'Date incomplete') : emptyLabel

/** One month of the report range. A blank From or Through does not narrow the month. */
export function journalRange(month: string, range: { from: string; through: string }) {
  const first = month + '-01',
    last = monthEnd(month)
  return {
    from: first > range.from ? first : range.from,
    through: range.through && range.through < last ? range.through : last,
  }
}

export function Reports(p: ScreenProps) {
  const [view, setView] = useScreenState<'spending' | 'cash' | 'report'>('view', 'report')
  const [range, setRange] = useScreenState('report-range', () => ({
    from: trailingSixMonths(p.month)[0] + '-01',
    through: monthEnd(p.month),
  }))
  const throughValid = dayInRange(range.through)
  const incompleteDate = Boolean((range.from && !dayInRange(range.from)) || (range.through && !throughValid))
  const chartMonth = throughValid ? range.through.slice(0, 7) : p.month
  const [accountIds, setAccountIds] = useScreenState<string[]>('report-accounts', []),
    [measures, setMeasures] = useScreenState<ReportMeasure[]>('report-measures', allMeasures),
    [merchant, setMerchant] = useScreenState('report-merchant', '')
  const filters = useMemo<Filters>(
    () => ({ ...range, accounts: accountIds, report: true, measures, merchant: merchant || undefined }),
    [range, accountIds, measures, merchant],
  )
  const read = useRollupRead(p.ledger, incompleteDate ? undefined : JSON.stringify(filters), p.rev, filters)
  const rolls = read.value
  const totals = rolls
    ? p.data.catalog.categories
        .map((c) => ({ ...c, amount: sum(rolls.map((r) => r.categories[c.id] ?? 0)) }))
        .filter((c) => c.amount !== 0)
        .sort((a, b) => b.amount - a.amount)
    : []
  const maximum = Math.max(1, ...totals.map((c) => Math.abs(c.amount)))
  const b = balances(p.data.accounts)
  const exportTotals = () => {
    if (!rolls || read.updating) return
    const csv = [
      'Month,Income INR,Personal spending INR,Reimbursements INR,Earmarked loan contributions (not income) INR,Net income less personal spending INR,Cashback INR,Refunds INR,Cash in INR,Cash out INR,Net liquid cash flow INR,Checkout reward savings INR,Issuer reward credit INR',
      ...rolls.map((r) =>
        [
          r.month,
          ...[
            r.income,
            r.spend,
            r.reimbursements ?? 0,
            r.loanContributions ?? 0,
            r.net ?? r.income - r.spend,
            r.cashback,
            r.refund,
            r.cashIn,
            r.cashOut,
            r.cashIn - r.cashOut,
            r.rewardSavings ?? 0,
            r.rewardCredits ?? 0,
          ].map((n) => (n / 100).toFixed(2)),
        ].join(','),
      ),
    ].join('\n')
    download(new Blob([csv], { type: 'text/csv' }), 'spendfolio-report.csv')
  }
  return (
    <>
      <Section
        eyebrow="THE BIG PICTURE"
        title="Insights"
        description="Look back over your cash flow, category spending and account composition."
        action={
          <button className="button secondary" disabled={!rolls?.length || read.updating} onClick={exportTotals}>
            <ArrowDownToLine size={17} /> Export totals CSV
          </button>
        }
      />
      <div className="segmented insights-tabs" role="group" aria-label="Insight view">
        {(['spending', 'cash', 'report'] as const).map((v, i) => (
          <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {['Spending', 'Cash flow', 'Report builder'][i]}
          </button>
        ))}
      </div>
      {view !== 'report' && (
        <p className="caption insights-scope">
          {reportDateLabel(range.from, 'Start')} – {reportDateLabel(range.through, 'End')} ·{' '}
          {accountIds.length ? accountIds.length + ' selected accounts' : 'All accounts'}
          {merchant ? ' · ' + merchant : ''}. Change the scope in Report builder.
        </p>
      )}
      {view === 'report' && (
        <>
          {' '}
          <div className="toolbar report-controls">
            <Field label="From">
              <input
                type="date"
                min={FIRST_DAY}
                max={LAST_DAY}
                value={range.from}
                onChange={(event) => setRange({ ...range, from: event.target.value })}
              />
            </Field>
            <Field label="Through">
              <input
                type="date"
                min={FIRST_DAY}
                max={LAST_DAY}
                value={range.through}
                onChange={(event) => setRange({ ...range, through: event.target.value })}
              />
            </Field>
            <Field label="Merchant">
              <select value={merchant} onChange={(e) => setMerchant(e.target.value)}>
                <option value="">All merchants</option>
                {[...p.data.catalog.merchants]
                  .sort((a, b) => a.localeCompare(b))
                  .map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
              </select>
            </Field>
            {rolls && !read.updating && (
              <span className="muted" role="status">
                {rolls.length + (rolls.length === 1 ? ' month covered' : ' months covered')}
              </span>
            )}
          </div>
          <Panel className="separate" title="Report scope">
            <fieldset className="reward-fieldset">
              <legend>Accounts (none selected = all)</legend>
              <div className="toolbar inline">
                {p.data.accounts
                  .filter((a) => a.kind !== 'person')
                  .map((a) => (
                    <label className="check" key={a.id}>
                      <input
                        type="checkbox"
                        checked={accountIds.includes(a.id)}
                        onChange={(e) =>
                          setAccountIds((old) =>
                            e.target.checked ? [...old, a.id].sort() : old.filter((id) => id !== a.id),
                          )
                        }
                      />
                      {a.name}
                      {a.archived ? ' (archived)' : ''}
                    </label>
                  ))}
              </div>
              {accountIds.length > 0 && (
                <button className="text-button" onClick={() => setAccountIds([])}>
                  All accounts
                </button>
              )}
            </fieldset>
            <fieldset className="reward-fieldset">
              <legend>Include</legend>
              <div className="toolbar inline">
                {(['income', 'spend', 'reimbursements'] as const).map((m, i) => (
                  <label className="check" key={m}>
                    <input
                      type="checkbox"
                      checked={measures.includes(m)}
                      onChange={(e) =>
                        setMeasures((old) =>
                          e.target.checked
                            ? allMeasures.filter((x) => x === m || old.includes(x))
                            : old.filter((x) => x !== m),
                        )
                      }
                    />
                    {['Income', 'Personal spending', 'Reimbursements'][i]}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="caption">
              Mixed funding allocates personal spending by actual funded proportions, to the paise. Refunds follow the
              account receiving the actual credit. Transfers and card repayments are not spending.
            </p>
          </Panel>
          <p className="caption">CSV exports are not encrypted. Keep them private; they cannot restore your book.</p>
        </>
      )}
      {incompleteDate ? (
        <p className="notice error" role="status">
          Choose a valid date.
        </p>
      ) : (
        <ReadNotice read={read} loading="Preparing report on this device…" updating="Updating totals…" />
      )}
      {view !== 'cash' && rolls && (
        <>
          <div className="number-band">
            <div>
              <small>Income in period</small>
              <Money value={sum(rolls.map((r) => r.income))} />
            </div>
            <div>
              <small>Personal spending</small>
              <Money value={sum(rolls.map((r) => r.spend))} />
            </div>
            <div>
              <small>Cashback</small>
              <Money value={sum(rolls.map((r) => r.cashback))} />
            </div>
            <div>
              <small>Refunds</small>
              <Money value={sum(rolls.map((r) => r.refund))} />
            </div>
          </div>
          <div className="number-band">
            <div>
              <small>Purchase reimbursements</small>
              <Money value={sum(rolls.map((r) => r.reimbursements ?? 0))} />
            </div>
            <div>
              <small>Net income less personal spending</small>
              <Money value={sum(rolls.map((r) => r.net ?? 0))} />
            </div>
            <div>
              <small>Loan contributions (not income)</small>
              <Money value={sum(rolls.map((r) => r.loanContributions ?? 0))} />
            </div>
            <div>
              <small>Net liquid cash flow</small>
              <Money value={sum(rolls.map((r) => r.cashIn - r.cashOut))} />
            </div>
          </div>
          <p className="caption">
            Reimbursements are collections of purchase shares, not income or a second reduction of personal spending.
            Net income less personal spending includes only the checked income and spending measures; the cash flow
            shows actual liquid account movements of matching entries, excluding opening balances and adjustments.
            Earmarked external loan contributions are reported separately and never as salary or ordinary income.
          </p>
        </>
      )}
      <div className="insights-results">
        {view !== 'cash' && rolls && (
          <Panel title="Realised reward benefits" className="separate">
            <div className="number-band halved">
              <div>
                <small>Checkout reward savings</small>
                <Money value={sum(rolls.map((r) => r.rewardSavings ?? 0))} />
              </div>
              <div>
                <small>Issuer reward statement credits</small>
                <Money value={sum(rolls.map((r) => r.rewardCredits ?? 0))} />
              </div>
            </div>
            <p className="caption">
              Checkout savings are already reflected in net actual spending and are not new income or cash movements.
              Issuer reward credits are actual posted card benefits, not direct cashback.
            </p>
          </Panel>
        )}
        {view !== 'spending' && (
          <Panel title="Cash flow" eyebrow="LAST SIX MONTHS IN RANGE" className="chart-panel">
            <Bars
              rolls={rolls}
              month={chartMonth}
              fromMonth={dayInRange(range.from) ? range.from.slice(0, 7) : undefined}
              large
            />
            <p className="caption">
              <ArrowDownLeft size={15} /> Green: cash in <ArrowUpRight size={15} /> Slate: cash out
            </p>
            {view === 'cash' && rolls && (
              <LedgerSum
                label="Net liquid cash flow"
                lines={[
                  { label: 'Cash in', value: sum(rolls.map((r) => r.cashIn)) },
                  { label: 'Cash out', value: sum(rolls.map((r) => r.cashOut)), operator: '−' },
                  { label: 'Net liquid cash flow', value: sum(rolls.map((r) => r.cashIn - r.cashOut)), operator: '=' },
                ]}
              />
            )}
          </Panel>
        )}
        {view !== 'cash' && rolls && (
          <Panel title="Where you spent" eyebrow="PERSONAL SHARE, NET OF REFUNDS">
            {totals.length ? (
              <ul className="budget-list report-cats">
                {totals.map((c) => (
                  <li key={c.id}>
                    <button
                      onClick={() =>
                        p.navigate('activity', {
                          ...range,
                          accounts: accountIds,
                          merchant: merchant || undefined,
                          category: c.id,
                        })
                      }
                      aria-label={'View journal for ' + c.name}
                    >
                      <span className="entry-icon" style={iconStyle(c.tint)}>
                        <CategoryIcon name={c.icon} />
                      </span>
                      <strong>{c.name}</strong>
                      <Money value={c.amount} />
                    </button>
                    <div className="progress">
                      <span style={{ width: (Math.abs(c.amount) / maximum) * 100 + '%', background: c.tint }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              !read.updating && (
                <Empty title="No category spending here" description="Try a range with expense entries." />
              )
            )}
          </Panel>
        )}
      </div>
      {view === 'report' && !incompleteDate && (
        <>
          {rolls && (
            <Panel className="separate" title="Report by month">
              <ul className="simple-list">
                {rolls.map((r) => (
                  <li key={r.month}>
                    <strong>{monthName(r.month)}</strong>
                    <Money value={r.spend} />
                    <button
                      className="text-button"
                      onClick={() =>
                        p.navigate('activity', {
                          accounts: accountIds,
                          merchant: merchant || undefined,
                          ...journalRange(r.month, range),
                        })
                      }
                    >
                      Journal (all entry types)
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel
            className="separate"
            title="Balance breakdown"
            eyebrow="CURRENT, NOT PERIOD-END"
            action={<Globe2 className="subtle-icon" size={22} />}
          >
            <ul className="simple-list">
              {[
                ['Liquid accounts', b.cash],
                ['Holdings', b.holdings],
                ['Credit card balances', b.cards],
                ['Loan balances', b.loans],
                ['People owe you', b.receivable],
                ['You owe people', -b.payable],
                ['Net worth', b.net],
              ].map(([name, v]) => (
                <li key={name}>
                  <strong>{name}</strong>
                  <Money value={Number(v)} />
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </>
  )
}
