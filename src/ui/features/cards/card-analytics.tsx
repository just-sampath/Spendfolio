import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CircleHelp,
  CreditCard,
  FileCheck2,
  FileText,
  LockKeyhole,
  SlidersHorizontal,
} from 'lucide-react'
import { cardAnalyticsJob } from '../../../data/card-analytics-client'
import type {
  BillFacts,
  CardAnalyticsData,
  CardPosition,
  SourceFacts,
  SourceStatus,
} from '../../../data/card-analytics'
import type { ReviewFlag } from '../../../domain/statement-reconciliation-work'
import type { StatementImport } from '../../../domain/statement-import'
import { issuerNames, statementFieldLabels, statementFields } from '../../../domain/statement-import'
import { analyticsMoney, dayOffset, normalizeLabel, summarizeCardActivity } from '../../../domain/card-analytics'
import type {
  ActivityWindow,
  CardAnalyticsRequest,
  CardFilters,
  CardPeriodMode,
  CardTotals,
} from '../../../domain/card-analytics'
import { dateName, monthName, sum } from '../../../domain/math'
import { Badge, Empty, Field, Panel, Section } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/types'
import { useScreenState } from '../../shared/screen-history'
import { loadView } from '../../shared/components/recovery-boundary'
import './card-analytics.css'

const StatementReviewDialog = lazy(() =>
  loadView(async () => ({ default: (await import('../statements/statement-reconciliation')).StatementReviewDialog })),
)
const sourceLabels: Record<SourceStatus, string> = {
  staged: 'Staged source',
  'in-review': 'Review in progress',
  'needs-attention': 'Needs attention',
  reconciled: 'Reconciled',
}
const issueLabels: Record<ReviewFlag, string> = {
  'source-gaps': 'PDF extraction gaps or source warnings',
  'source-unverified': 'Printed figures could not be independently checked',
  'source-difference': 'Extracted figures differ from the print',
  'source-summary-only': 'Extra summary amounts have no confirmed transaction rows',
  'cycle-overlap': 'Overlapping billing dates',
  'row-date-outside-cycle': 'Source row outside the confirmed cycle',
  'unresolved-rows': 'Source rows still need review',
  'unmatched-ledger': 'Ledger movements not covered by the source',
  'later-opening': 'Opening balance dated after this cycle began',
  'prior-balance-difference': 'Opening balance differs',
  'closing-difference': 'Closing balance differs',
  'bill-unlinked': 'No bill is attached',
  'bill-conflict': 'Recorded bill figures or due date differ',
  'bill-changed': 'Bill changed or was withdrawn',
  'bill-rounding-unconfirmed': 'Issuer rounding not confirmed',
}
const readDay = (date?: string) => (date ? dateName(date, true) : 'Not known')
const dateRange = (start: string, end: string) =>
  dateName(start, start.slice(0, 4) !== end.slice(0, 4)) + ' to ' + dateName(end, true)
const signedMoney = (n: number) => (n > 0 ? '+' + analyticsMoney(n) : analyticsMoney(n))
const monthDays = (w?: ActivityWindow) => (w?.through ? dayOffset(w.start, w.through) + 1 : 0)
function Amount({ n }: { n?: number }) {
  return <span className="money">{n === undefined ? '—' : analyticsMoney(n)}</span>
}
function AmountRows({
  rows,
  className = '',
}: {
  rows: readonly { label: string; value?: number; note?: ReactNode; signed?: boolean }[]
  className?: string
}) {
  return (
    <dl className={'ca-value-rows ' + className}>
      {rows.map(({ label, value, note, signed }) => (
        <div key={label}>
          <dt>
            {label}
            {note && <small>{note}</small>}
          </dt>
          <dd>
            {signed && value !== undefined ? <span className="money">{signedMoney(value)}</span> : <Amount n={value} />}
          </dd>
        </div>
      ))}
    </dl>
  )
}
const number = (n: number) => n.toLocaleString('en-IN')
const sameOptions = (a: string, b: string) => a.localeCompare(b, 'en-IN')
type AnalyticsSummary = ReturnType<typeof summarizeCardActivity>
type Breakdown = 'category' | 'merchant' | 'card' | 'project'

function Chart({
  now,
  then,
  n,
  step,
  mode,
}: {
  now: AnalyticsSummary
  then?: AnalyticsSummary
  n: number
  step: number
  mode: CardPeriodMode
}) {
  const scale = Math.max(1, ...[...now.trend.values(), ...(then?.trend.values() ?? [])].map((x) => Math.abs(x)))
  const groups = Array.from({ length: Math.ceil(n / step) }, (_, i) => ({
    title: i * step + 1 + '–' + Math.min((i + 1) * step, n),
    current: now.trend.get(i) ?? 0,
    previous: then?.trend.get(i) ?? 0,
  }))
  if (now.trend.has(-1) || then?.trend.has(-1))
    groups.unshift({ title: 'Carried', current: now.trend.get(-1) ?? 0, previous: then?.trend.get(-1) ?? 0 })
  return (
    <Panel className="ca-panel ca-chart" title="Spending over the period" eyebrow="AFTER REFUNDS">
      {!groups.length || (!now.trend.size && !then?.trend.size) ? (
        <p className="ca-inline-empty">No recorded spending to plot for this view.</p>
      ) : (
        <>
          <div className="ca-chart-legend">
            <span>
              <i /> Selected period
            </span>
            {then && (
              <span>
                <i /> Previous period
              </span>
            )}
          </div>
          <div
            className="ca-plot"
            aria-hidden="true"
            style={{ gridTemplateColumns: 'repeat(' + groups.length + ',minmax(0,1fr))' }}
          >
            {groups.map((g) => (
              <div className="ca-plot-col" key={g.title}>
                <div className="ca-plot-bars">
                  {[g.current, ...(then ? [g.previous] : [])].map((v, i) => (
                    <i
                      className={v < 0 ? 'negative' : ''}
                      key={i}
                      style={{ height: (Math.abs(v) / scale) * 48 + '%' }}
                    />
                  ))}
                </div>
                <span>{groups.length > 6 ? g.title.split('–')[0] : g.title}</span>
              </div>
            ))}
          </div>
          <p className="ca-detail-text">
            {mode === 'calendar'
              ? 'Days of the month.'
              : 'Days from each cycle start. Earlier charges carried onto a cycle are shown separately, on their original dates in the ledger.'}{' '}
            Bars below the line mean refunds or reversals exceeded spending.
          </p>
          <details className="ca-values-details">
            <summary>
              See chart values <ChevronDown size={15} />
            </summary>
            <table className="ca-chart-table">
              <thead>
                <tr>
                  <th scope="col">Days</th>
                  <th scope="col">Selected</th>
                  {then && <th scope="col">Previous</th>}
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.title}>
                    <th scope="row">{g.title}</th>
                    <td>{analyticsMoney(g.current)}</td>
                    {then && <td>{analyticsMoney(g.previous)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </Panel>
  )
}
function Distribution({ summary, name }: { summary: AnalyticsSummary; name: (kind: Breakdown, id: string) => string }) {
  const [kind, setKind] = useState<Breakdown>('category'),
    [more, setMore] = useState(false)
  const labels: Record<Breakdown, string> = {
    category: 'Categories',
    merchant: 'Merchants',
    card: 'Cards',
    project: 'Trips & projects',
  }
  const rows = summary.groups[kind],
    scale = Math.max(1, Math.abs(rows[0]?.amount ?? 0))
  return (
    <Panel className="ca-panel ca-breakdown" title="Where it went" eyebrow="AFTER REFUNDS">
      <div className="ca-tabs compact" role="group" aria-label="Spending breakdown">
        {(Object.keys(labels) as Breakdown[]).map((x) => (
          <button
            type="button"
            key={x}
            aria-pressed={kind === x}
            onClick={() => {
              setKind(x)
              setMore(false)
            }}
          >
            {labels[x]}
          </button>
        ))}
      </div>
      {!rows.length ? (
        <p className="ca-inline-empty">No net personal spending in this breakdown.</p>
      ) : (
        <>
          <ul className="ca-breakdown-list">
            {(more ? rows : rows.slice(0, 5)).map((r) => (
              <li key={r.id}>
                <div>
                  <span>{name(kind, r.id)}</span>
                  <Amount n={r.amount} />
                </div>
                <div aria-hidden="true" className="ca-meter">
                  <i
                    className={r.amount < 0 ? 'negative' : ''}
                    style={{ width: (Math.abs(r.amount) / scale) * 100 + '%' }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {rows.length > 5 && (
            <button type="button" className="text-button" onClick={() => setMore(!more)}>
              {more ? 'Show top five' : `Show all ${rows.length}`}
            </button>
          )}
        </>
      )}
    </Panel>
  )
}

function BillAmounts({ bill }: { bill?: BillFacts }) {
  return (
    <div className="ca-bill-amounts">
      {[
        { label: 'Billed', value: bill?.total },
        { label: 'Paid', value: bill?.paid },
        { label: 'Issuer credits applied', value: bill?.credits },
        { label: 'Left to pay', value: bill?.remaining },
      ].map((x) => (
        <div key={x.label} role="group" aria-label={x.label}>
          <span>{x.label}</span>
          <Amount n={x.value} />
        </div>
      ))}
    </div>
  )
}
function CurrentCard({ c, name }: { c: CardPosition; name: string }) {
  const b = c.latest,
    earlier = c.selected && c.selected.id !== b?.id ? c.selected : undefined
  return (
    <article className="ca-bill-card" aria-label={name}>
      <header>
        <div>
          <span className="ca-square">
            <CreditCard size={18} />
          </span>
          <div>
            <h3>{name}</h3>
            <p>{b ? `Latest bill · closed ${readDay(b.close)} · due ${readDay(b.due)}` : 'No issuer bill recorded'}</p>
          </div>
        </div>
        {b && (
          <Badge tone={b.proof === 'reconciled' ? 'green' : 'soft'}>
            {b.proof === 'reconciled'
              ? 'Source-backed bill'
              : b.proof === 'in-review'
                ? 'Source review open'
                : 'Ledger bill only'}
          </Badge>
        )}
      </header>
      <BillAmounts bill={b} />
      <AmountRows
        rows={[
          {
            label: c.signed > 0 ? 'Posted card credit balance' : 'Posted card payable now',
            value: Math.abs(c.signed),
            note: 'All card-account postings, not just this bill',
          },
          {
            label: 'Unbilled posted activity',
            value: c.unbilled?.net,
            note: c.unbilled
              ? 'After close plus deferred charges, excluding payments and credits applied to a bill'
              : 'An issuer close date is needed',
          },
          ...(b ? [{ label: 'Minimum left to pay', value: b.minimumRemaining }] : []),
          {
            label: 'Unbilled converted EMI principal',
            value: c.emiPrincipal,
            note: 'Still on the linked plan, not yet charged to the card',
          },
          ...(b?.rounding !== undefined
            ? [{ label: 'Issuer rounding in latest bill', value: b.rounding, signed: true }]
            : []),
        ]}
      />
      {earlier && (
        <details className="ca-values-details">
          <summary>
            Selected bill settlement · closed {readDay(earlier.close)} <ChevronDown size={15} />
          </summary>
          <p className="ca-detail-text">
            {dateRange(earlier.start, earlier.close)} · Due {readDay(earlier.due)}. Payments and credits reflect the
            live bill, not its balance on closing day.
          </p>
          <BillAmounts bill={earlier} />
        </details>
      )}
    </article>
  )
}

function EvidenceCard({ item, name, open }: { item: SourceFacts; name: string; open: () => void }) {
  const b = item.bill,
    applied = b?.status === 'attached' ? b : undefined
  const flags = item.flags.map((f) => issueLabels[f])
  const resolution = `${number(item.matched.rows)} of ${number(item.rows)} rows linked or posted · ${number(item.matched.movements)} distinct card movements`
  const close = item.cycle?.close ?? (!item.undated ? item.period.close : undefined),
    start = item.cycle?.start ?? (!item.undated ? item.period.start : undefined)
  return (
    <details className="ca-source">
      <summary>
        <span className="ca-square">
          <FileText size={18} />
        </span>
        <span>
          <strong>
            {issuerNames[item.issuer]} · {name}
          </strong>
          <small>
            {close ? (start ? dateRange(start, close) : 'Closed ' + readDay(close)) : 'No confirmed close to group by'}
            {item.cycle
              ? ' · confirmed dates'
              : close
                ? item.period.yearDerived?.length
                  ? ' · source dates, year inferred'
                  : ' · source dates'
                : ''}
          </small>
        </span>
        <Badge tone={item.status === 'reconciled' ? 'green' : item.status === 'needs-attention' ? 'amber' : 'soft'}>
          {sourceLabels[item.status]}
        </Badge>
        <ChevronDown className="ca-source-arrow" size={17} />
      </summary>
      <div className="ca-source-detail">
        <p className="ca-detail-text">
          {resolution}. Figures are for this whole source, not an activity-month subtotal.
        </p>
        {item.undated && (
          <p className="ca-detail-text">
            Saved {readDay(item.staged)}.
            {item.period.statementDate
              ? ` Generation date: ${readDay(item.period.statementDate)}. This is not a closing date.`
              : ''}
          </p>
        )}
        {flags.length > 0 && (
          <ul className="ca-source-flags">
            {flags.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        )}
        <AmountRows
          rows={[
            {
              label: 'Printed total due',
              value: item.figures.printed.totalDue,
              note: item.figures.printed.totalDue === undefined ? 'Not read on source' : undefined,
            },
            {
              label: 'Printed minimum due',
              value: item.figures.printed.minimumDue,
              note: item.figures.printed.minimumDue === undefined ? 'Not read on source' : undefined,
            },
            {
              label: 'Previous balance on source',
              value: item.figures.printed.previousBalance,
              note: item.figures.printed.previousBalance === undefined ? 'Not read on source' : undefined,
            },
            { label: 'Extracted charges', value: item.figures.charges },
            { label: 'Extracted credits', value: item.figures.credits },
            ...(applied?.roundingApplied !== undefined
              ? [
                  {
                    label: 'Issuer rounding',
                    value: applied.roundingApplied,
                    signed: true,
                    note: 'Posted separately; original printed figures preserved',
                  },
                ]
              : item.figures.roundingCandidate !== undefined
                ? [
                    {
                      label: 'Rounding candidate only',
                      value: item.figures.roundingCandidate,
                      signed: true,
                      note: 'Not proof of a posted adjustment',
                    },
                  ]
                : []),
            ...(applied
              ? [
                  { label: 'Source-linked bill paid', value: applied.paid },
                  { label: 'Source-linked bill left to pay', value: applied.remaining },
                ]
              : []),
            ...(item.unmatched
              ? [
                  { label: 'Unmatched ledger charges', value: item.unmatchedCharges },
                  { label: 'Unmatched ledger credits', value: item.unmatchedCredits },
                ]
              : []),
          ]}
        />
        {b && !applied && (
          <p className="ca-detail-text">
            The linked bill is {b.status}. Review it before relying on its settlement details here.
          </p>
        )}
        <details className="ca-values-details">
          <summary>
            All figures printed on the source <ChevronDown size={15} />
          </summary>
          <AmountRows
            rows={statementFields.flatMap((field) => {
              const value = item.figures.printed[field]
              return value === undefined ? [] : [{ label: statementFieldLabels[field], value }]
            })}
          />
          {Object.keys(item.figures.printed).length === 0 && (
            <p className="ca-detail-text">No printed summary figure could be read. Do not treat it as zero.</p>
          )}
        </details>
        <button type="button" className="text-button" onClick={open}>
          <FileCheck2 size={16} /> Open statement review
        </button>
      </div>
    </details>
  )
}
function SourceShelf({
  data,
  names,
  open,
}: {
  data: CardAnalyticsData
  names: Map<string, string>
  open: (id: string) => void
}) {
  const [all, setAll] = useState(false)
  const relevant = data.sources.filter(
    (s) => s.inFocus || s.undated || data.scopes.current.some((w) => w.cycle?.importId === s.id),
  )
  const list = all ? data.sources : relevant
  return (
    <Panel className="ca-panel ca-evidence" title="Statement evidence" eyebrow="IMPORTED STATEMENTS">
      <p className="ca-detail-text">
        Staged figures and unresolved lines never add to actuals. A linked line is evidence for one card movement; only
        a fully reconciled review establishes the source and bill together.
      </p>
      {list.length ? (
        <div className="ca-source-list">
          {list.map((item) => (
            <EvidenceCard key={item.id} item={item} name={names.get(item.card) ?? 'Card'} open={() => open(item.id)} />
          ))}
        </div>
      ) : (
        <p className="ca-inline-empty">
          No source PDFs for this view. Ledger postings can still be tracked without a PDF.
        </p>
      )}
      {data.sources.length > relevant.length && (
        <button type="button" className="text-button" onClick={() => setAll(!all)}>
          {all ? 'Hide supporting periods' : `Show ${data.sources.length - relevant.length} supporting source periods`}
        </button>
      )}
    </Panel>
  )
}

function Benefits({ t, mode, available }: { t: CardTotals; mode: CardPeriodMode; available: boolean }) {
  return (
    <Panel className="ca-panel" title="Rewards & cashback" eyebrow="CASHBACK AND POINTS">
      <AmountRows
        rows={[
          {
            label: 'Direct statement cashback',
            value: available ? t.cashback : undefined,
            note: 'Actual credit posted to your card',
          },
          {
            label: 'Checkout points discount',
            value: available && mode === 'calendar' ? t.checkoutValue : undefined,
            note:
              mode === 'calendar'
                ? `${number(t.checkoutPoints)} points net used at checkout; already taken off the price`
                : 'See Calendar month. There is no issuer posting for a checkout discount.',
          },
          {
            label: 'Reward credit to statement',
            value: available ? t.statementReward : undefined,
            note: `${number(t.statementPoints)} points redeemed as an issuer credit at the recorded threshold`,
          },
          {
            label: 'Separate EMI cashback on card',
            value: available ? t.emiOffset : undefined,
            note: 'Posted no-cost EMI offsets less clawbacks. Upfront discounts are not separate credits.',
          },
          ...(t.bankEmiOffset
            ? [
                {
                  label: 'Separate EMI cashback in cash accounts',
                  value: t.bankEmiOffset,
                  note: 'Linked to the plan; not a statement line',
                },
              ]
            : []),
        ]}
      />
      <p className="ca-detail-text">
        These are separate from spending and payments. Unredeemed points and promised cashback are not counted.
      </p>
    </Panel>
  )
}
function SharedMoney({
  t,
  mode,
  single,
  available,
}: {
  t: CardTotals
  mode: CardPeriodMode
  single: boolean
  available: boolean
}) {
  return (
    <Panel className="ca-panel" title="The shared part" eyebrow="FRIENDS">
      <AmountRows
        rows={[
          {
            label: 'Other people’s share charged',
            value: available ? t.friendShares : undefined,
            note: 'Net of reversals; excludes your share',
          },
          { label: 'Their share of refunds', value: available ? t.friendRefunds : undefined },
          {
            label: 'Paid by friends to the card',
            value: available ? t.friendPayments : undefined,
            note: t.friendPaymentsUnallocated
              ? 'At least this much principal came from recorded friend funding; already included in card payments'
              : 'Confirmed principal only; already included in card payments',
          },
          ...(available && t.friendPaymentsUnallocated
            ? [
                {
                  label: 'Possible additional friend-paid principal',
                  value: t.friendPaymentsUnallocated,
                  note: 'Maximum unallocated amount, not included above. The combined repayment does not identify who paid its finance costs.',
                },
              ]
            : []),
          {
            label: 'Reimbursed to cash accounts',
            value: available && mode === 'calendar' ? t.reimbursements : undefined,
            note:
              mode === 'calendar'
                ? 'For purchases wholly funded by one card'
                : 'See Calendar month. Bank settlements have no card billing date.',
          },
          ...(!single && mode === 'calendar' && t.mixedReimbursements
            ? [
                {
                  label: 'Mixed-funding reimbursements',
                  value: t.mixedReimbursements,
                  note: 'Recorded in cash, but the card portion is unknown. Not attributed to any card.',
                },
              ]
            : []),
        ]}
      />
    </Panel>
  )
}

function Installments({ summary, available }: { summary: AnalyticsSummary; available: boolean }) {
  const t = summary.totals,
    s = summary.planned
  return (
    <Panel className="ca-panel ca-installments" title="EMIs & finance costs" eyebrow="INSTALLMENTS">
      <div className="ca-two">
        <section>
          <h3>Actually posted</h3>
          {!available ? (
            <p className="ca-inline-empty">No actual posting dates in this view.</p>
          ) : (
            <AmountRows
              rows={[
                { label: 'Billed EMI and closures', value: t.emiActual },
                {
                  label: 'Principal in actual bills',
                  value: t.emiPrincipal,
                  note: t.emiUnitemised ? 'Only itemised amounts are included here' : undefined,
                },
                { label: 'Interest', value: t.emiInterest },
                { label: 'GST on interest', value: t.emiInterestGst },
                { label: 'Processing and closure fees', value: t.emiFee },
                { label: 'GST on fees', value: t.emiFeeGst },
                ...(t.emiAdjustment ? [{ label: 'EMI line adjustments', value: t.emiAdjustment, signed: true }] : []),
                ...(t.emiUnitemised ? [{ label: 'EMIs without a verified breakdown', value: t.emiUnitemised }] : []),
                {
                  label: 'Separate fees / interest',
                  value: t.standaloneFees,
                  note: 'Card charges assigned to the Interest & fees category',
                },
                ...(t.legacyFinance
                  ? [
                      {
                        label: 'Legacy EMI finance costs',
                        value: t.legacyFinance,
                        note: 'Interest and fees were not separately recorded here',
                      },
                    ]
                  : []),
                { label: 'Conversion credits', value: t.conversion, note: 'Principal moving to a plan; not a refund' },
              ]}
            />
          )}
        </section>
        <section className="ca-forecast">
          <h3>Scheduled, not posted</h3>
          {s.count ? (
            <>
              <p className="ca-detail-text">
                {number(s.count)} unposted instalment{s.count === 1 ? '' : 's'} in the full selected period.{' '}
                {s.estimated ? `${number(s.estimated)} estimated or revised. ` : ''}
                {s.pendingConversion ? `${number(s.pendingConversion)} not converted yet.` : ''}
              </p>
              <AmountRows
                rows={[
                  { label: 'Scheduled total', value: s.total },
                  { label: 'Principal', value: s.principal },
                  { label: 'Interest', value: s.interest },
                  { label: 'Interest GST', value: s.interestGst },
                  { label: 'Fees', value: s.fee },
                  { label: 'Fee GST', value: s.feeGst },
                ]}
              />
            </>
          ) : (
            <p className="ca-inline-empty">No unposted schedule rows with due dates inside this period.</p>
          )}
          <p className="ca-detail-text">
            Scheduled dates can differ from when the issuer charges your card. These amounts don’t affect your bill or
            posted spending.
          </p>
        </section>
      </div>
    </Panel>
  )
}

const plainFilters = {} as CardFilters
function ActivityFilters({
  catalog,
  accounts,
  projects,
  data,
  f,
  set,
}: {
  catalog: ScreenProps['data']['catalog']
  accounts: ScreenProps['data']['accounts']
  projects: ScreenProps['data']['projects']
  data: CardAnalyticsData
  f: CardFilters
  set: (f: CardFilters) => void
}) {
  const facts = [...data.current.movement, ...data.previous.movement, ...data.current.scheduled]
  const merchants = [
    ...new Set([...catalog.merchants, ...facts.flatMap((x) => (x.labels.merchant ? [x.labels.merchant] : []))]),
  ].sort(sameOptions)
  const tags = [...new Set([...catalog.tags, ...facts.flatMap((x) => x.labels.tags)])].sort(sameOptions)
  const active = Object.values(f).filter(Boolean).length
  const options = [
    { key: 'category', label: 'Category', values: catalog.categories.map((c) => [c.id, c.name]) },
    { key: 'merchant', label: 'Merchant', values: merchants.map((m) => [m, m]) },
    {
      key: 'person',
      label: 'Person involved',
      values: accounts.filter((a) => a.kind === 'person').map((a) => [a.id, a.name]),
    },
    { key: 'project', label: 'Trip or project', values: projects.map((x) => [x.id, x.name]) },
    { key: 'tag', label: 'Tag', values: tags.map((t) => [t, t]) },
  ] as const
  return (
    <details className="ca-filters">
      <summary>
        <span>
          <SlidersHorizontal size={17} /> Activity filters {active > 0 && <Badge>{active} applied</Badge>}
        </span>
        <ChevronDown size={17} />
      </summary>
      <div className="ca-filter-fields">
        {options.map(({ key, label, values }) => (
          <Field key={key} label={label}>
            <select value={f[key] ?? ''} onChange={(e) => set({ ...f, [key]: e.target.value || undefined })}>
              <option value="">Any</option>
              {f[key] && !values.some(([id]) => id === f[key]) && <option value={f[key]}>{f[key]}</option>}
              {values.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        ))}
      </div>
      <div className="ca-filter-end">
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(f.reconciledOnly)}
            onChange={(e) => set({ ...f, reconciledOnly: e.target.checked })}
          />{' '}
          Only postings from fully reconciled reviews
        </label>
        <button type="button" className="text-button" disabled={!active} onClick={() => set(plainFilters)}>
          Clear filters
        </button>
      </div>
      <p className="ca-detail-text">
        Filters change period activity and schedules, not printed bills or current balances. A person filter shows
        entries involving that person, not just their portion. The reconciliation filter applies only to actual
        activity.
      </p>
    </details>
  )
}

function AnalyticsResult({
  data,
  p,
  filters,
  setFilters,
  openSource,
}: {
  data: CardAnalyticsData
  p: ScreenProps
  filters: CardFilters
  setFilters: (f: CardFilters) => void
  openSource: (id: string) => void
}) {
  const request = data.request,
    calendar = request.mode === 'calendar'
  const dates = data.scopes.current[0],
    hasCurrent = Boolean(dates?.through)
  const priorDates = data.scopes.previous[0]
  const fullyComparable = calendar
    ? Boolean(priorDates?.through)
    : data.scopes.pairs.length > 0 && data.scopes.pairs.every((r) => r.current && r.previous)
  const n = Math.max(
    0,
    ...data.scopes.current.map(monthDays),
    ...(fullyComparable ? data.scopes.previous.map(monthDays) : []),
  )
  const step = Math.max(7, Math.ceil(n / 12))
  const now = useMemo(() => summarizeCardActivity(data.current, filters, step), [data.current, filters, step])
  const then = useMemo(() => summarizeCardActivity(data.previous, filters, step), [data.previous, filters, step])
  const prior = fullyComparable && then.counts.records ? then : undefined
  const t = now.totals
  const difference = prior && now.counts.records ? sum([t.ownSpend, -prior.totals.ownSpend]) : undefined
  const names = new Map(data.cards.map((c) => [c.id, c.name + (c.archived ? ' (archived)' : '')]))
  const rawMerchants = new Map<string, string>()
  for (const row of data.current.movement)
    if (row.labels.merchant) rawMerchants.set(normalizeLabel(row.labels.merchant), row.labels.merchant)
  const name = (kind: Breakdown, id: string) =>
    kind === 'category'
      ? (p.data.catalog.categories.find((x) => x.id === id)?.name ?? 'Uncategorised')
      : kind === 'merchant'
        ? (rawMerchants.get(id) ?? 'Not tagged to a merchant')
        : kind === 'card'
          ? (names.get(id) ?? 'Card')
          : (p.data.projects.find((x) => x.id === id)?.name ?? 'Outside a trip or project')
  const range =
    calendar && dates?.through
      ? dateRange(dates.start, dates.through)
      : request.card && dates?.cycle
        ? dateRange(dates.cycle.start, dates.cycle.close)
        : `Closes in ${monthName(request.month)}`
  const context = calendar
    ? dates?.through
      ? range + (dates.through < dates.end ? ' · month to date' : '')
      : `No booked dates in ${monthName(request.month)} yet`
    : hasCurrent
      ? range
      : 'No known issuer cycle closed in ' + monthName(request.month)
  return (
    <>
      <div className="ca-dates">
        <CalendarDays size={16} />
        <span>
          <strong>{context}</strong>{' '}
          {calendar
            ? '· Local transaction dates'
            : request.card
              ? '· Issuer billing placement'
              : '· Latest known close per card in this month'}
        </span>
      </div>
      <ActivityFilters
        catalog={p.data.catalog}
        accounts={p.data.accounts}
        projects={p.data.projects}
        data={data}
        f={filters}
        set={setFilters}
      />
      {!calendar && data.scopes.pairs.length > 0 && (
        <details className="ca-window-list">
          <summary>
            Billing window coverage{' '}
            <Badge>
              {data.scopes.pairs.filter((x) => x.current).length} / {data.cards.length} cards
            </Badge>
            <ChevronDown size={17} />
          </summary>
          <ul>
            {data.scopes.pairs.map((x) => (
              <li key={x.card}>
                <strong>{names.get(x.card)}</strong>
                <span>
                  {x.current
                    ? dateRange(x.current.start, x.current.end) +
                      (x.current.cycle?.bill ? ' · recorded bill' : ' · confirmed dates only')
                    : 'No known close in this month'}
                </span>
                <small>
                  {x.previous
                    ? `Previous: ${dateRange(x.previous.start, x.previous.end)}`
                    : 'No adjacent prior cycle available'}
                </small>
              </li>
            ))}
          </ul>
          {data.outsideRecordedCycle.movements > 0 && (
            <p className="ca-detail-text">
              {number(data.outsideRecordedCycle.movements)} calendar-dated movements belong to no known billing window.
              Use Calendar month to see activity without assigning it to a bill.
            </p>
          )}
        </details>
      )}
      <div className="ca-headline-grid">
        <article className="ca-anchor" role="group" aria-label="Your net card spending">
          <p className="ca-anchor-kicker">
            <CreditCard size={17} /> Your net card spending
          </p>
          <p className="ca-anchor-num">
            <Amount n={now.counts.records ? t.ownSpend : undefined} />
          </p>
          <p className="ca-anchor-caption">Your funded share, less your refunds, plus posted finance costs.</p>
          <div className="ca-delta">
            {difference !== undefined && (
              <span className="ca-delta-tag">
                {difference < 0 ? <ArrowDownRight size={16} /> : difference > 0 ? <ArrowUpRight size={16} /> : null}
                {signedMoney(difference)}
              </span>
            )}
            {prior ? (
              <span>
                vs {analyticsMoney(prior.totals.ownSpend)}{' '}
                {calendar && priorDates?.through
                  ? ` · ${dateRange(priorDates.start, priorDates.through)}`
                  : ' in the previous adjacent cycles'}
              </span>
            ) : (
              <span>
                {!hasCurrent
                  ? 'No actual period to compare'
                  : !fullyComparable
                    ? 'Comparison unavailable: a prior period is missing'
                    : 'No matching previous postings to compare'}
              </span>
            )}
          </div>
        </article>
        <article className="ca-coverage">
          <header>
            <span className="ca-square">
              <FileCheck2 size={18} />
            </span>
            <div>
              <h2>What’s backed by a statement?</h2>
              <p>Of {number(now.counts.postings)} selected card movements</p>
            </div>
          </header>
          <ul>
            {[
              ['reconciled', 'Reconciled-source movements', now.counts.reconciled],
              ['matched', 'Linked, review not complete', now.counts.matched],
              ['ledger', 'Ledger only', now.counts.ledger],
            ].map(([kind, label, n]) => (
              <li key={kind}>
                <span className={'ca-status-dot ' + kind} />
                <span>{label}</span>
                <strong>{number(Number(n))}</strong>
              </li>
            ))}
          </ul>
          <p className="ca-detail-text">Coverage is for recorded movements only. Unrecorded activity is unknown.</p>
        </article>
      </div>
      <div className="ca-quick-metrics">
        {[
          {
            label: 'Card purchases',
            value: t.purchases,
            note: t.purchaseReversals
              ? `${analyticsMoney(t.purchaseReversals)} in separate reversals`
              : 'Before refunds; includes other people’s shares',
          },
          { label: 'Purchase refunds', value: t.refunds, note: 'Issuer credits back to these cards' },
          { label: 'Card payments', value: t.payments, note: 'Card movements in range, not spending' },
          {
            label: 'Other account movements',
            value: sum([t.otherDebits, -t.otherCredits, t.rounding]),
            note: 'Net debits from transfers, opening balances, adjustments and rounding',
          },
        ].map((x) => (
          <article key={x.label} role="group" aria-label={x.label}>
            <span>{x.label}</span>
            <strong>
              <Amount n={hasCurrent ? x.value : undefined} />
            </strong>
            <small>{x.note}</small>
          </article>
        ))}
      </div>
      <details className="ca-method">
        <summary>
          <CircleHelp size={17} /> How these numbers are counted <ChevronDown size={15} />
        </summary>
        {hasCurrent && (
          <AmountRows
            className="ca-spend-audit"
            rows={[
              { label: 'Your card-funded purchases, net of reversals', value: t.ownPurchases },
              { label: 'Your share of posted refunds', value: t.ownRefunds },
              { label: 'Posted finance costs', value: t.financeSpend },
              { label: 'Net spending: purchases minus refunds plus finance costs', value: t.ownSpend },
            ]}
          />
        )}
        <p>
          Actuals come only from the ledger. Split checkouts count just their card-funded portion; your personal share
          is split proportionally in exact paise. Refunds count on the card that received them. Cashback, points,
          repayments and cash reimbursements are not extra deductions from your spending.
        </p>
        <p>
          Issuer-date placement matters in Billing cycles. Closing-day payments explicitly made after close and deferred
          charges move into the adjacent cycle when known. Without a confirmed date or recorded close, we don’t guess.
          Comparing calendar month to date uses the same day of the previous month, capped at its end.
        </p>
        <p>
          {hasCurrent
            ? `This view includes ${analyticsMoney(t.debits)} of card debits and ${analyticsMoney(t.credits)} of credits. `
            : ''}
          Card balance changes include more than spending. Bill balances below are live settlement figures, not
          activity-period totals.
        </p>
      </details>
      <div className="ca-grid-pair">
        <Chart now={now} then={prior} n={n} step={step} mode={request.mode} />
        <Distribution summary={now} name={name} />
      </div>
      <Panel className="ca-panel ca-positions" title="Bills and card position" eyebrow="TODAY">
        <p className="ca-detail-text">
          Current ledger position as of {readDay(request.today)}. The latest bill’s paid and remaining amounts reflect
          later payments and credits. Unbilled activity isn’t a second amount due.
        </p>
        <div className="ca-position-list">
          {data.positions.map((c) => (
            <CurrentCard key={c.card} c={c} name={names.get(c.card) ?? 'Card'} />
          ))}
        </div>
      </Panel>
      <div className="ca-grid-pair">
        <Benefits t={t} mode={request.mode} available={hasCurrent} />
        <SharedMoney t={t} mode={request.mode} single={Boolean(request.card)} available={hasCurrent} />
      </div>
      <Installments summary={now} available={hasCurrent} />
      <SourceShelf
        key={request.mode + ':' + request.month + ':' + request.card}
        data={data}
        names={names}
        open={openSource}
      />
    </>
  )
}

export default function CardAnalytics(p: ScreenProps) {
  const [mode, setMode] = useScreenState<CardPeriodMode>('period', 'calendar'),
    [card, setCard] = useScreenState('card', p.initialFilters?.account ?? ''),
    [bill, setBill] = useScreenState('bill', '')
  const [filters, setFilters] = useScreenState<CardFilters>('card-filters', plainFilters),
    [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: CardAnalyticsData; error?: string }>()
  const [source, setSource] = useState<StatementImport>(),
    [sourceErr, setSourceErr] = useState('')
  const alive = useRef(true),
    sourceReq = useRef(0)
  const cards = p.data.accounts.filter((a) => a.kind === 'card')
  const selection = cards.some((x) => x.id === card) ? card : undefined
  const request = useMemo<CardAnalyticsRequest>(
    () => ({ mode, month: p.month, today: p.day, card: selection, bill: bill || undefined }),
    [mode, p.month, p.day, selection, bill],
  )
  const key = JSON.stringify([request, p.rev, retry])
  useEffect(() => {
    if (!cards.length) return
    let active = true
    try {
      const job = cardAnalyticsJob(p.ledger, request)
      job.promise
        .then((data) => {
          if (active) setResult({ key, data })
        })
        .catch((e) => {
          if (active) setResult({ key, error: errorText(e) })
        })
      return () => {
        active = false
        job.cancel()
      }
    } catch (e) {
      setResult({ key, error: errorText(e) })
    }
  }, [p.ledger, request, key, Boolean(cards.length)])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      sourceReq.current++
    }
  }, [])
  const visible = result?.key === key ? result : undefined
  function openSource(id: string) {
    const n = ++sourceReq.current
    setSourceErr('')
    p.ledger
      .document<StatementImport>(id)
      .then((item) => {
        if (alive.current && n === sourceReq.current) {
          if (item) setSource(item)
          else setSourceErr('This source is not available in the current vault.')
        }
      })
      .catch((e) => {
        if (alive.current && n === sourceReq.current) setSourceErr(errorText(e))
      })
  }
  const choices = visible?.data?.scopes.choices
  return (
    <div className="card-analytics">
      <Section
        eyebrow="CREDIT CARD ANALYTICS"
        title="Card analytics"
        description="Separate what you spent, what the issuer billed, and what you still owe."
        action={
          <button
            type="button"
            className="button secondary"
            onClick={() => p.navigate('cards', selection ? { account: selection } : undefined)}
          >
            <ArrowLeft size={17} /> Back to cards
          </button>
        }
      />
      {!cards.length ? (
        <Panel>
          <Empty
            title="No cards to analyse"
            description="Add a credit card to see its posted activity, issuer billing windows and statement evidence."
          />
        </Panel>
      ) : (
        <>
          <div className="ca-toolbar">
            <div className="ca-tabs" role="group" aria-label="Card analytics period">
              <button
                type="button"
                aria-pressed={mode === 'calendar'}
                onClick={() => {
                  setMode('calendar')
                  setBill('')
                }}
              >
                Calendar month
              </button>
              <button
                type="button"
                aria-pressed={mode === 'billing'}
                onClick={() => {
                  setMode('billing')
                  setBill('')
                }}
              >
                Billing cycles
              </button>
            </div>
            <Field label="Cards">
              <select
                value={selection ?? ''}
                onChange={(e) => {
                  setCard(e.target.value)
                  setBill('')
                }}
              >
                <option value="">All cards</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.archived ? ' (archived)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            {mode === 'billing' && selection && choices && choices.length > 1 && (
              <Field label="Cycle closing date">
                <select
                  value={choices.some((c) => c.id === bill) ? bill : choices[0].id}
                  onChange={(e) => setBill(e.target.value)}
                >
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {readDay(c.close)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <p className="ca-private">
              <LockKeyhole size={15} /> Read-only · on this device
            </p>
          </div>
          {!visible && (
            <p role="status" className="ca-loading">
              Reading the selected period from your vault…
            </p>
          )}
          {visible?.error && (
            <div className="notice error" role="alert">
              {visible.error}{' '}
              <button type="button" className="text-button" onClick={() => setRetry((n) => n + 1)}>
                Retry analytics
              </button>
            </div>
          )}
          {sourceErr && (
            <p className="notice error" role="alert">
              {sourceErr}
            </p>
          )}
          {visible?.data && (
            <AnalyticsResult
              data={visible.data}
              p={p}
              filters={filters}
              setFilters={setFilters}
              openSource={openSource}
            />
          )}
        </>
      )}
      {source && (
        <Suspense
          fallback={
            <Modal title="Saved statement import" close={() => setSource(undefined)}>
              <p className="entry-form" role="status">
                Opening local statement review…
              </p>
            </Modal>
          }
        >
          <StatementReviewDialog
            p={p}
            item={source}
            cardName={cards.find((c) => c.id === source.card)?.name ?? 'Card'}
            close={() => setSource(undefined)}
          />
        </Suspense>
      )}
    </div>
  )
}
