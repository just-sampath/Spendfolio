import { useLayoutEffect, useRef, useState } from 'react'
import { balances } from '../../../data/core/queries'
import type { Page } from '../../../data/core/repository'
import type { Account, Obligation } from '../../../domain/core/model'
import { dateName, fmt } from '../../../domain/core/math'
import { Add, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { obligationNames } from '../../shared/core/labels'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { QueryRows } from '../entries/list/entry-list'
import { Button } from '../../shared/components/button'

const owedBy = (person: Account) => person.receivable ?? Math.max(0, person.balance)
const owedTo = (person: Account) => person.payable ?? Math.max(0, -person.balance)
const oldestFirst = (a: Obligation, b: Obligation) =>
  a.day.localeCompare(b.day) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
function OpenObligations({
  ledger,
  rev,
  open,
  person,
}: {
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
  open: ScreenProps['open']
  person: string
}) {
  const first = useRead(person, rev, () => ledger.relatedPage<Obligation>('obligation', 'openPerson', person, 40))
  const [loaded, setLoaded] = useState<Page<Obligation>>()
  const [pending, setPending] = useState(false),
    [failure, setFailure] = useState<string>()
  const inFlight = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => inFlight.current?.abort(), [])
  const current = loaded ?? first.value
  const more = () => {
    if (!current?.next || inFlight.current) return
    const controller = new AbortController()
    inFlight.current = controller
    setPending(true)
    setFailure(undefined)
    const finish = () => {
      inFlight.current = null
      setPending(false)
    }
    Promise.resolve()
      .then(() => ledger.relatedPage<Obligation>('obligation', 'openPerson', person, 40, current.next))
      .then((page) => {
        if (controller.signal.aborted) return
        setLoaded({ items: [...current.items, ...page.items], next: page.next })
        finish()
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setFailure(error instanceof Error && error.message ? error.message : 'Could not read more obligations.')
        finish()
      })
  }
  return (
    <>
      <ReadNotice read={first} loading="Reading open obligations…" updating="Updating open obligations…" />
      {current && !current.items.length && <p className="muted">Nothing to settle.</p>}
      {current && current.items.length > 0 && (
        <ul className="simple-list aligned" aria-busy={pending || undefined}>
          {current.items.toSorted(oldestFirst).map((obligation) => (
            <li key={obligation.id}>
              <div>
                <strong>{obligation.label}</strong>
                <small>
                  {obligation.remaining > 0 ? 'Owed to you' : 'You owe'},{' '}
                  {obligationNames[obligation.kind].toLowerCase()}, {dateName(obligation.day, true)}
                </small>
              </div>
              <Money value={Math.abs(obligation.remaining)} />
              <Button
                size="compact"
                onClick={() =>
                  open({
                    kind: 'entry',
                    entryKind: obligation.remaining > 0 ? 'settle-in' : 'settle-out',
                    person: obligation.person,
                    obligation: obligation.id,
                    purchase: obligation.purchase,
                    settlement: obligation,
                  })
                }
              >
                Settle this
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ReadNotice
        read={{ loading: pending, updating: false, error: failure, again: more }}
        loading="Reading more obligations…"
      />
      {current?.next && !failure && (
        <Button disabled={pending} onClick={more}>
          More obligations
        </Button>
      )}
    </>
  )
}

export function People(p: ScreenProps) {
  const people = p.data.accounts.filter((a) => a.kind === 'person' && !a.archived)
  const [id, setId] = useScreenState('person', '')
  const person = people.find((x) => x.id === id) ?? people[0]
  const b = balances(people)
  return (
    <>
      <Section
        title="Shared money."
        action={
          <Add tone="secondary" label="Add a person" click={() => p.open({ kind: 'account', entryKind: 'person' })} />
        }
      />
      <div className="number-band halved">
        <div>
          <small>Friends owe you</small>
          <Money value={b.receivable} />
        </div>
        <div>
          <small>You owe friends</small>
          <Money value={b.payable} />
        </div>
      </div>
      {!person ? (
        <Panel>
          <Empty
            title="No people yet"
            description="Add people before splitting an expense, lending money or recording a reimbursement."
          />
        </Panel>
      ) : (
        <div className="detail-grid review-detail-grid">
          <Panel title="People" className="side-panel">
            <ul className="switch-list">
              {people.map((a) => (
                <li key={a.id}>
                  <Button tone="bare" aria-pressed={a.id === person.id} onClick={() => setId(a.id)}>
                    <span className="avatar">{a.name.slice(0, 1)}</span>
                    <span>
                      <strong>{a.name}</strong>
                      <small>
                        {[
                          owedBy(a) > 0 && fmt(owedBy(a)) + ' to receive',
                          owedTo(a) > 0 && fmt(owedTo(a)) + ' to repay',
                        ]
                          .filter(Boolean)
                          .join(', ') || 'Settled'}
                      </small>
                    </span>
                    {owedBy(a) > 0 && owedTo(a) > 0 && <Money value={Math.abs(a.balance)} />}
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
          <div>
            <Panel
              title={person.name}
              action={
                <Button tone="text" onClick={() => p.open({ kind: 'account', id: person.id })}>
                  Edit person
                </Button>
              }
            >
              <div className="toolbar inline">
                <Button
                  tone="primary"
                  disabled={!person.receivable && !Math.max(0, person.balance)}
                  onClick={() => p.open({ kind: 'entry', entryKind: 'settle-in', person: person.id })}
                >
                  Receive payment
                </Button>
                <Button
                  disabled={!person.payable && !Math.max(0, -person.balance)}
                  onClick={() => p.open({ kind: 'entry', entryKind: 'settle-out', person: person.id })}
                >
                  Repay person
                </Button>
                <Button onClick={() => p.open({ kind: 'entry', entryKind: 'lend', person: person.id })}>
                  Lend money
                </Button>
                <Button onClick={() => p.open({ kind: 'entry', entryKind: 'borrow', person: person.id })}>
                  Borrow
                </Button>
              </div>
              <h3 className="list-head">To settle</h3>
              {owedBy(person) > 0 && owedTo(person) > 0 && (
                <p className="caption">
                  What they owe you and what you owe them are listed separately. You can settle either one.
                </p>
              )}
              <OpenObligations
                key={person.id + ':' + p.rev}
                ledger={p.ledger}
                rev={p.rev}
                open={p.open}
                person={person.id}
              />
              <h3 className="list-head">History</h3>
              <QueryRows
                ledger={p.ledger}
                rev={p.rev}
                accounts={p.data.accounts}
                categories={p.data.catalog.categories}
                inspect={p.inspect}
                filters={{ person: person.id }}
              />
            </Panel>
          </div>
        </div>
      )}
    </>
  )
}
