import { useContext, useEffect, useLayoutEffect, useState } from 'react'
import type { MouseEventHandler } from 'react'
import { ChevronRight } from 'lucide-react'
import { afterClose } from '../../../../data/cards/card-activity'
import { onNextBill } from '../../../../domain/statements/bill-position'
import type { MovementCycle } from '../../../../data/cards/card-activity'
import type { Filters, QueryCursor } from '../../../../data/core/queries'
import type { Ledger } from '../../../../data/core/repository'
import { work } from '../../../../data/reports/work'
import type { Account, Catalog, Entry } from '../../../../domain/core/model'
import { dateName, fmt, sum } from '../../../../domain/core/math'
import { Empty, Money } from '../../../shared/components/panels'
import { EntryList } from '../../../shared/components/entry-rows'
import { entryNames, voidedNames } from '../../../shared/core/labels'
import { ReadNotice } from '../../../shared/components/reading'
import { useRollupRead } from '../../../shared/components/rollup-read'
import { ScreenMemory } from '../../../shared/core/screen-history'
import { Button } from '../../../shared/components/button'

type QueryProps = {
  ledger: Ledger
  rev: number
  accounts: Account[]
  categories: Catalog['categories']
  inspect: (entry: Entry) => void
  filters: Filters
  empty?: string
  onClearFilters?: MouseEventHandler<HTMLButtonElement>
  totals?: boolean
  movementAccount?: string
  movementCycle?: MovementCycle
}

function useQuerySearch(scope: string, search: string | undefined) {
  const [settled, setSettled] = useState({ scope, search })
  // A new range/account/sort is a new scope and must not wait for search.
  if (settled.scope !== scope) setSettled({ scope, search })
  const readySearch = settled.scope === scope ? settled.search : search
  const waiting = readySearch !== search
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setSettled({ scope, search }), 160)
    return () => clearTimeout(timer)
  }, [scope, search, waiting])
  return { readySearch, waiting }
}

export function QueryRows(props: QueryProps) {
  const { search, ...selection } = props.filters
  const scope = JSON.stringify(selection)
  const { readySearch, waiting } = useQuerySearch(scope, search)
  const filters = { ...selection, search: readySearch }
  const queryKey = JSON.stringify(filters)
  return (
    <>
      {props.totals && (
        <QueryTotals ledger={props.ledger} rev={props.rev} filters={filters} scope={waiting ? undefined : queryKey} />
      )}
      <QueryPage {...props} scope={scope} queryKey={queryKey} waiting={waiting} />
    </>
  )
}
function QueryTotals({
  ledger,
  rev,
  filters,
  scope,
}: {
  ledger: Ledger
  rev: number
  filters: Filters
  scope: string | undefined
}) {
  const read = useRollupRead(
    ledger,
    scope,
    rev,
    filters.account || filters.accounts?.length ? { ...filters, report: true } : filters,
  )
  const aggregate = read.value
  return (
    <>
      <ReadNotice
        read={scope === undefined ? { ...read, updating: true } : read}
        loading="Working out totals…"
        updating="Updating totals…"
      />
      {aggregate && (
        <div className="matched-summary" role="status">
          <strong>{sum(aggregate.map((row) => row.entries))} matched entries</strong>
          <span>
            Personal spending: {fmt(sum(aggregate.map((row) => row.spend)))}. Income:{' '}
            {fmt(sum(aggregate.map((row) => row.income)))}.
            <small>
              Cash in: {fmt(sum(aggregate.map((row) => row.cashIn)))}. Cash out:{' '}
              {fmt(sum(aggregate.map((row) => row.cashOut)))}.
            </small>
            <small>
              All matches, not just the displayed page. Refunds reduce personal spending. Entries you corrected or took
              back on their own date stay listed, but are not counted.
            </small>
          </span>
        </div>
      )}
    </>
  )
}

type PageRequest = { cursor?: QueryCursor; limit?: number }
type PageState = {
  ledger: Ledger
  scope: string
  queryKey: string
  revision: number
  rows: Entry[]
  resultKey?: string
  next?: QueryCursor
  request?: PageRequest
  failure?: { request: PageRequest; message: string }
}
function restartPage(
  ledger: Ledger,
  scope: string,
  queryKey: string,
  revision: number,
  previous?: PageState,
  restoredLimit?: number,
): PageState {
  const sameScope = previous?.ledger === ledger && previous.scope === scope
  const rows = sameScope ? previous.rows : []
  const resultKey = sameScope ? previous.resultKey : undefined
  const limit = resultKey === queryKey && rows.length > 50 ? rows.length : restoredLimit
  return { ledger, scope, queryKey, revision, rows, resultKey, request: { limit } }
}

function QueryPage({
  ledger,
  rev,
  accounts,
  categories,
  inspect,
  scope,
  queryKey,
  waiting,
  empty = 'No matching entries',
  onClearFilters,
  movementAccount,
  movementCycle,
}: QueryProps & { scope: string; queryKey: string; waiting: boolean }) {
  const memory = useContext(ScreenMemory)
  const [saved, setPage] = useState(() => {
    const visible = memory?.get('visible-entries') as { key: string; limit: number } | undefined
    return restartPage(ledger, scope, queryKey, rev, undefined, visible?.key === queryKey ? visible.limit : undefined)
  })
  const page =
    saved.ledger === ledger && saved.scope === scope && saved.queryKey === queryKey && saved.revision === rev
      ? saved
      : restartPage(ledger, scope, queryKey, rev, saved)
  if (page !== saved) setPage(page)
  const { request, failure, next } = page
  useLayoutEffect(() => {
    if (page.resultKey === queryKey)
      memory?.set('visible-entries', { key: queryKey, limit: Math.max(50, page.rows.length) })
  }, [memory, page.resultKey, page.rows.length, queryKey])
  useLayoutEffect(() => {
    if (waiting || !request) return
    let active = true
    let cancel: (() => void) | undefined
    // Let a superseded render cancel before creating a worker. Handle failures
    // thrown by worker creation the same way as failed ledger reads.
    void Promise.resolve()
      .then(async () => {
        if (!active) return
        const operation = work(ledger, 'events', JSON.parse(queryKey) as Filters, request.cursor, request.limit)
        cancel = operation.cancel
        const result = await operation.promise
        cancel = undefined
        if (active)
          setPage((previous) =>
            previous.request === request
              ? {
                  ...previous,
                  rows: request.cursor ? [...previous.rows, ...result.items] : result.items,
                  next: result.next,
                  resultKey: queryKey,
                  request: undefined,
                  failure: undefined,
                }
              : previous,
          )
      })
      .catch((error) => {
        cancel = undefined
        if (active)
          setPage((previous) =>
            previous.request === request
              ? {
                  ...previous,
                  request: undefined,
                  failure: {
                    request,
                    message: error instanceof Error && error.message ? error.message : 'Could not read the ledger.',
                  },
                }
              : previous,
          )
      })
    return () => {
      active = false
      cancel?.()
    }
  }, [ledger, queryKey, request, waiting])
  const retry = () =>
    setPage((previous) =>
      previous.failure && !previous.request
        ? { ...previous, request: { ...previous.failure.request }, failure: undefined }
        : previous,
    )
  const more = () =>
    setPage((previous) =>
      previous.request || !previous.next
        ? previous
        : { ...previous, request: { cursor: previous.next }, failure: undefined },
    )
  const rows = !waiting && failure && !failure.request.cursor ? [] : page.rows
  const updating = rows.length > 0 && (waiting || Boolean(request && !request.cursor))
  const loading = Boolean(request) || waiting
  const error = !waiting ? failure?.message : undefined
  return (
    <>
      {error && (
        <div className="notice error">
          <span role="alert">{error}</span>
          {!failure?.request.cursor && (
            <>
              {' '}
              <Button tone="text" onClick={retry}>
                Try again
              </Button>
            </>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div aria-busy={updating || undefined} style={updating ? { opacity: 0.75 } : undefined}>
          {movementAccount ? (
            <ul
              className="simple-list card-movements"
              aria-label={movementCycle ? 'Card statement movements' : 'Card account movements'}
            >
              {rows.map((entry) => {
                const delta = sum(entry.legs.filter((leg) => leg.account === movementAccount).map((leg) => leg.delta)),
                  gone = entry.voided?.how
                return (
                  <li key={entry.id}>
                    <Button
                      tone="bare"
                      className={'cycle-movement ' + (gone ? 'voided' : '')}
                      onClick={() => inspect(entry)}
                    >
                      <span>
                        <strong>{entry.label}</strong>
                        <small>
                          {entryNames[entry.kind]} on {dateName(entry.day, true)}
                          {entry.time ? ' at ' + entry.time : ''}
                          {afterClose(entry, movementCycle?.after)
                            ? ' (after statement close)'
                            : onNextBill(entry, movementAccount)
                              ? ' (on the next bill)'
                              : ''}
                          {gone ? ', ' + voidedNames[gone].toLowerCase() : ''}
                        </small>
                      </span>
                      <Money value={delta} className={delta > 0 ? 'positive' : ''} />
                      <ChevronRight size={15} />
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <EntryList items={rows} accounts={accounts} categories={categories} inspect={inspect} />
          )}
        </div>
      )}
      {!rows.length && !loading && !error && (
        <Empty
          title={empty}
          description={
            onClearFilters ? 'None match the filters in this view.' : 'Try adjusting the filters or date range.'
          }
          action={onClearFilters && <Button onClick={onClearFilters}>Clear filters</Button>}
        />
      )}
      <div className="query-foot" aria-live="polite">
        {updating
          ? 'Updating entries…'
          : loading
            ? 'Reading the ledger…'
            : rows.length > 0
              ? rows.length + ' entries shown'
              : ''}
        {next && (
          <Button disabled={loading} onClick={more}>
            Load more
          </Button>
        )}
      </div>
    </>
  )
}
