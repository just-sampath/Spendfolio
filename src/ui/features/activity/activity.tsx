import { ChevronDown, ListFilter, Search, SlidersHorizontal, Wallet } from 'lucide-react'
import type { Filters } from '../../../data/queries'
import type { Entry } from '../../../domain/model'
import { monthEnd } from '../../../domain/math'
import { Add, Field, Money, Panel, Section } from '../../shared/components/panels'
import { entryNames } from '../../shared/labels'
import { RecentlyDeleted } from '../entries/deleted-entries'
import type { ScreenProps } from '../../shared/types'
import { QueryRows } from '../entries/entry-list'
import { useScreenState } from '../../shared/screen-history'

export function Activity(p: ScreenProps) {
  const init = p.initialFilters ?? {}
  const [q, setQ] = useScreenState('search', init.search ?? ''),
    [kind, setKind] = useScreenState<string>('entry-kind', init.kind ?? ''),
    [acc, setAcc] = useScreenState('account', init.account ?? ''),
    [category, setCategory] = useScreenState('category', init.category ?? '')
  const [initialAccounts, setInitialAccounts] = useScreenState('account-scope', init.accounts ?? [])
  const [merchant, setMerchant] = useScreenState('merchant', init.merchant ?? ''),
    [tag, setTag] = useScreenState('tag', init.tag ?? ''),
    [linked, setLinked] = useScreenState('linked', init.linked ?? '')
  const [sort, setSort] = useScreenState<Filters['order']>('sort', init.order ?? 'new')
  const [savedPeriod, setPeriod] = useScreenState('period', () => ({
    headerMonth: p.month,
    all: Boolean(p.initialFilters && !init.from && !init.through),
    range: { from: init.from ?? p.month + '-01', through: init.through ?? monthEnd(p.month) },
  }))
  // An incoming History/Insights filter is the opening scope, not a reason
  // for later month navigation to show entries under the wrong header.
  const period =
    savedPeriod.headerMonth === p.month
      ? savedPeriod
      : {
          headerMonth: p.month,
          all: false,
          range: { from: p.month + '-01', through: monthEnd(p.month) },
        }
  if (period !== savedPeriod) setPeriod(period)
  const { all, range } = period
  const [totals, setTotals] = useScreenState('totals', Boolean(p.initialFilters))
  const [optionsOpen, setOptionsOpen] = useScreenState('filter-options', false)
  return (
    <>
      <Section
        eyebrow="JOURNAL"
        title="Activity."
        description="Every movement, in one dependable ledger."
        action={
          <div className="toolbar inline">
            <button className="button secondary" onClick={() => p.open({ kind: 'batch' })}>
              Batch entry
            </button>
            <Add label="New entry" click={() => p.open({ kind: 'entry' })} />
          </div>
        }
      />
      <Panel className="flush filter-panel">
        <div className="activity-filters">
          <label className="searchbox">
            <Search size={18} />
            <input
              autoComplete="off"
              aria-label="Search entries"
              placeholder="Search name, note or tag"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <label className="compact-select">
            <ListFilter size={16} />
            <select aria-label="Entry type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All entry types</option>
              {Object.entries(entryNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="compact-select">
            <Wallet size={16} />
            <select
              aria-label="Filter account"
              value={acc}
              onChange={(e) => {
                setAcc(e.target.value)
                setInitialAccounts([])
              }}
            >
              <option value="">All accounts</option>
              {p.data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="compact-select">
            <SlidersHorizontal size={16} />
            <select aria-label="Filter category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {p.data.catalog.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details
          className="filter-options"
          open={optionsOpen}
          onToggle={(event) => setOptionsOpen(event.currentTarget.open)}
        >
          <summary>
            Merchant, tag, dates and report scope <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="toolbar report-controls">
            <Field label="Merchant">
              <select value={merchant} onChange={(e) => setMerchant(e.target.value)}>
                <option value="">All merchants</option>
                {[...new Set([...p.data.catalog.merchants, ...(merchant ? [merchant] : [])])]
                  .sort((a, b) => a.localeCompare(b))
                  .map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Exact tag">
              <input autoComplete="off" value={tag} onChange={(e) => setTag(e.target.value)} />
            </Field>
            {!all && (
              <>
                <Field label="From">
                  <input
                    type="date"
                    value={range.from}
                    onChange={(e) => setPeriod({ ...period, range: { ...range, from: e.target.value } })}
                  />
                </Field>
                <Field label="Through">
                  <input
                    type="date"
                    value={range.through}
                    onChange={(e) => setPeriod({ ...period, range: { ...range, through: e.target.value } })}
                  />
                </Field>
              </>
            )}
            {linked && (
              <button className="button secondary" onClick={() => setLinked('')}>
                Clear linked-history filter
              </button>
            )}
          </div>
        </details>
        <div className="activity-control">
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setPeriod({ ...period, all: e.target.checked })} />{' '}
            All months
          </label>
          <label className="check">
            <input type="checkbox" checked={totals} onChange={(e) => setTotals(e.target.checked)} /> Full matching
            totals
          </label>
          <select aria-label="Sort entries" value={sort} onChange={(e) => setSort(e.target.value as Filters['order'])}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="amount">Largest amount</option>
          </select>
        </div>
        {initialAccounts.length > 0 && (
          <div className="activity-control">
            <span>
              Accounts: {initialAccounts.map((id) => p.data.accounts.find((a) => a.id === id)?.name ?? id).join(', ')}
            </span>
            <button className="text-button" onClick={() => setInitialAccounts([])}>
              Clear account scope
            </button>
          </div>
        )}
        {acc && p.data.accounts.find((a) => a.id === acc)?.kind === 'bank' && (
          <div className="matched-summary">
            <strong>Current balance</strong>
            <Money value={p.data.accounts.find((a) => a.id === acc)!.balance} />
          </div>
        )}
        <QueryRows
          ledger={p.ledger}
          rev={p.rev}
          accounts={p.data.accounts}
          categories={p.data.catalog.categories}
          inspect={p.inspect}
          totals={totals}
          filters={{
            search: q,
            kind: (kind as Entry['kind']) || undefined,
            account: acc || undefined,
            accounts: initialAccounts.length ? initialAccounts : undefined,
            category: category || undefined,
            merchant: merchant || undefined,
            tag: tag || undefined,
            linked: linked || undefined,
            order: sort,
            ...(!all ? range : {}),
          }}
        />
        <RecentlyDeleted
          ledger={p.ledger}
          day={p.day}
          demo={p.demo}
          saved={p.saved}
          rev={p.rev}
          inspect={p.inspect}
          deletions={p.data.deletions}
        />
      </Panel>
    </>
  )
}
