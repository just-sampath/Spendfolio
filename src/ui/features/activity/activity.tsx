import { ArrowUpDown, ChevronDown, ListFilter, Search, SlidersHorizontal, Wallet } from 'lucide-react'
import type { Filters } from '../../../data/core/queries'
import type { Entry } from '../../../domain/core/model'
import { monthEnd } from '../../../domain/core/math'
import { Field, Money, Panel, Section } from '../../shared/components/panels'
import { entryNames } from '../../shared/core/labels'
import { RecentlyDeleted } from '../entries/list/deleted-entries'
import type { ScreenProps } from '../../shared/core/types'
import { QueryRows } from '../entries/list/entry-list'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'
import { DateInput, Select, TextInput, Tick } from '../../shared/components/inputs'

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
  const filtered = !all || Boolean(q || kind || acc || category || initialAccounts.length || merchant || tag || linked)
  const clearFilters = () => {
    for (const clear of [setQ, setKind, setAcc, setCategory, setMerchant, setTag, setLinked]) clear('')
    setInitialAccounts([])
    setPeriod({ ...period, all: true })
  }
  return (
    <>
      <Section title="Activity." action={<Button onClick={() => p.open({ kind: 'batch' })}>Batch entry</Button>} />
      <Panel className="flush filter-panel">
        <div className="activity-filters">
          <label className="searchbox">
            <Search size={18} />
            <TextInput
              autoComplete="off"
              aria-label="Search entries"
              placeholder="Search name, note or tag"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <label className="compact-select">
            <ListFilter size={16} />
            <Select aria-label="Entry type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Type</option>
              {Object.entries(entryNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label className="compact-select">
            <Wallet size={16} />
            <Select
              aria-label="Filter account"
              value={acc}
              onChange={(e) => {
                setAcc(e.target.value)
                setInitialAccounts([])
              }}
            >
              <option value="">Account</option>
              {p.data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="compact-select">
            <SlidersHorizontal size={16} />
            <Select aria-label="Filter category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Category</option>
              {p.data.catalog.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="compact-select">
            <ArrowUpDown size={16} />
            <Select
              aria-label="Sort entries"
              value={sort}
              onChange={(e) => setSort(e.target.value as Filters['order'])}
            >
              <option value="new">Newest</option>
              <option value="old">Oldest</option>
              <option value="amount">Largest</option>
            </Select>
          </label>
        </div>
        <details
          className="filter-options"
          open={optionsOpen}
          onToggle={(event) => setOptionsOpen(event.currentTarget.open)}
        >
          <summary>
            More filters <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="toolbar report-controls">
            <Field label="Merchant">
              <Select value={merchant} onChange={(e) => setMerchant(e.target.value)}>
                <option value="">All merchants</option>
                {[...new Set([...p.data.catalog.merchants, ...(merchant ? [merchant] : [])])]
                  .sort((a, b) => a.localeCompare(b))
                  .map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Exact tag">
              <TextInput autoComplete="off" value={tag} onChange={(e) => setTag(e.target.value)} />
            </Field>
            {!all && (
              <>
                <Field label="From">
                  <DateInput
                    value={range.from}
                    onChange={(e) => setPeriod({ ...period, range: { ...range, from: e.target.value } })}
                  />
                </Field>
                <Field label="Through">
                  <DateInput
                    value={range.through}
                    onChange={(e) => setPeriod({ ...period, range: { ...range, through: e.target.value } })}
                  />
                </Field>
              </>
            )}
            {linked && <Button onClick={() => setLinked('')}>Clear linked-history filter</Button>}
          </div>
        </details>
        <div className="activity-control">
          <Tick checked={all} onChange={(e) => setPeriod({ ...period, all: e.target.checked })}>
            All months
          </Tick>
          <Tick checked={totals} onChange={(e) => setTotals(e.target.checked)}>
            Show totals
          </Tick>
        </div>
        {initialAccounts.length > 0 && (
          <div className="activity-control">
            <span>
              Accounts: {initialAccounts.map((id) => p.data.accounts.find((a) => a.id === id)?.name ?? id).join(', ')}
            </span>
            <Button tone="text" onClick={() => setInitialAccounts([])}>
              Clear account scope
            </Button>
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
          clear={filtered ? clearFilters : undefined}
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
