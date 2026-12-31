import { useLayoutEffect, useRef, useState } from 'react'
import { balances } from '../../../data/core/queries'
import type { Page } from '../../../data/core/repository'
import type { Account, Obligation } from '../../../domain/core/model'
import { dateName } from '../../../domain/core/math'
import { obligationLabels } from '../../shared/core/labels'
import { Add, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { QueryRows } from '../entries/list/entry-list'
import { Button } from '../../shared/components/button'
import './people.css'

const oldestFirst = (a: Obligation, b: Obligation) =>
  a.day.localeCompare(b.day) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
function PersonBalance({ account }: { account: Account }) {
  const receive = account.receivable ?? Math.max(0, account.balance)
  const repay = account.payable ?? Math.max(0, -account.balance)
  return (
    <span className="person-balances">
      {receive > 0 && (
        <small>
          <Money value={receive} /> to receive
        </small>
      )}
      {repay > 0 && (
        <small>
          <Money value={repay} /> to repay
        </small>
      )}
      {!receive && !repay && <small>Nothing to settle</small>}
    </span>
  )
}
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
      {current && current.items.length > 0 && (
        <ul className="simple-list aligned-list obligation-list" aria-busy={pending || undefined}>
          {current.items.toSorted(oldestFirst).map((obligation) => (
            <li key={obligation.id}>
              <div className="aligned-name">
                <strong>{obligation.label}</strong>
                <small>{obligation.remaining > 0 ? 'Owed to you' : 'You owe'}</small>
                <small>
                  {obligationLabels[obligation.kind]} on {dateName(obligation.day, true)}
                </small>
              </div>
              <Money value={Math.abs(obligation.remaining)} className="aligned-amount" />
              <div className="aligned-actions">
                <Button
                  tone="text"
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
              </div>
            </li>
          ))}
        </ul>
      )}
      {current && !current.items.length && !first.updating && (
        <p className="muted">Nothing to settle for this person.</p>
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
  const canReceive = Boolean(person && (person.receivable || person.balance > 0))
  const canRepay = Boolean(person && (person.payable || person.balance < 0))
  return (
    <>
      <Section
        title="Shared money."
        action={
          <Add
            tone={person ? 'secondary' : 'primary'}
            label="Add a person"
            click={() => p.open({ kind: 'account', entryKind: 'person' })}
          />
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
                  <Button
                    className="person-choice"
                    tone="bare"
                    aria-pressed={a.id === person.id}
                    onClick={() => setId(a.id)}
                  >
                    <span className="avatar">{a.name.slice(0, 1)}</span>
                    <span>
                      <strong>{a.name}</strong>
                      <PersonBalance account={a} />
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
          <div>
            <Panel
              className="person-ledger aligned-panel"
              title={person.name}
              action={
                <Button tone="text" onClick={() => p.open({ kind: 'account', id: person.id })}>
                  Edit person
                </Button>
              }
            >
              <div className="toolbar inline">
                <Button
                  tone={canReceive ? 'primary' : 'secondary'}
                  disabled={!canReceive}
                  onClick={() => p.open({ kind: 'entry', entryKind: 'settle-in', person: person.id })}
                >
                  Receive payment
                </Button>
                <Button
                  tone={!canReceive && canRepay ? 'primary' : 'secondary'}
                  disabled={!canRepay}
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
              <p className="caption">
                What they owe you and what you owe them are listed separately. You can settle either one.
              </p>
              <section className="person-section" aria-label="To settle">
                <h3>To settle</h3>
                <OpenObligations
                  key={person.id + ':' + p.rev}
                  ledger={p.ledger}
                  rev={p.rev}
                  open={p.open}
                  person={person.id}
                />
              </section>
              <section className="person-section" aria-label="History">
                <h3>History</h3>
                <QueryRows
                  ledger={p.ledger}
                  rev={p.rev}
                  accounts={p.data.accounts}
                  categories={p.data.catalog.categories}
                  inspect={p.inspect}
                  filters={{ person: person.id }}
                />
              </section>
            </Panel>
          </div>
        </div>
      )}
    </>
  )
}
