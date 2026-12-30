import { useContext, useEffect, useLayoutEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { afterClose } from '../../../data/card-activity'
import { onNextBill } from '../../../domain/bill-position'
import type { MovementCycle } from '../../../data/card-activity'
import type { Filters, QueryCursor } from '../../../data/queries'
import type { Ledger } from '../../../data/repository'
import { work } from '../../../data/work'
import type { Entry } from '../../../domain/model'
import { dateName, fmt, sum } from '../../../domain/math'
import { Empty, Money } from '../../shared/components/panels'
import { EntryList } from '../../shared/components/entry-rows'
import { entryNames, voidedAs, voidedNames } from '../../shared/labels'
import { ReadNotice } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/types'
import { useRollupRead } from '../../shared/rollup-read'
import { ScreenMemory } from '../../shared/screen-history'

type QueryProps = {
  p: ScreenProps
  filters: Filters
  empty?: string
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
        <QueryTotals
          ledger={props.p.ledger}
          rev={props.p.rev}
          filters={filters}
          scope={waiting ? undefined : queryKey}
        />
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
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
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
            Own spending {fmt(sum(aggregate.map((row) => row.spend)))} · Income{' '}
            {fmt(sum(aggregate.map((row) => row.income)))} · Cash in {fmt(sum(aggregate.map((row) => row.cashIn)))} ·
            Cash out {fmt(sum(aggregate.map((row) => row.cashOut)))}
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
  p,
  scope,
  queryKey,
  waiting,
  empty = 'No matching entries',
  movementAccount,
  movementCycle,
}: QueryProps & { scope: string; queryKey: string; waiting: boolean }) {
  const { ledger, rev } = p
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
              <button type="button" className="text-button" onClick={retry}>
                Try again
              </button>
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
                  gone = voidedAs(entry, p.data.voided)
                return (
                  <li key={entry.id}>
                    <button className={'cycle-movement ' + (gone ? 'voided' : '')} onClick={() => p.inspect(entry)}>
                      <span>
                        <strong>{entry.label}</strong>
                        <small>
                          {dateName(entry.day, true)}
                          {entry.time ? ' · ' + entry.time : ''} · {entryNames[entry.kind]}
                          {afterClose(entry, movementCycle?.after)
                            ? ' · After statement close'
                            : onNextBill(entry, movementAccount)
                              ? ' · On the next bill'
                              : ''}
                          {gone ? ' · ' + voidedNames[gone] : ''}
                        </small>
                      </span>
                      <Money value={delta} className={delta > 0 ? 'positive' : ''} />
                      <ChevronRight size={15} />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <EntryList
              items={rows}
              accounts={p.data.accounts}
              categories={p.data.catalog.categories}
              inspect={p.inspect}
              voided={p.data.voided}
            />
          )}
        </div>
      )}
      {!rows.length && !loading && !error && (
        <Empty title={empty} description="Entries that match this view will appear here." />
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
          <button type="button" className="button secondary" disabled={loading} onClick={more}>
            Load more
          </button>
        )}
      </div>
    </>
  )
}
