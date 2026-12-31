import { Plus } from 'lucide-react'
import type { Reconciliation } from '../../../domain/core/model'
import { holdingKinds } from '../../../domain/core/model'
import { dateName, fmt, sum } from '../../../domain/core/math'
import { Add, AccountIcon, Badge, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { accountLabels, cadenceLabels } from '../../shared/core/labels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { CheckRecord } from '../entries/list/check-record'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'

export function Holdings(p: ScreenProps) {
  const holdings = p.data.accounts.filter((a) => holdingKinds.includes(a.kind) && !a.archived)
  const [valuationAccount, setValuationAccount] = useScreenState('valuation-account', '')
  const selectedHolding = holdings.find((account) => account.id === valuationAccount)
  const valuationRead = useRead(selectedHolding?.id, p.rev, async () => {
    const records = await p.ledger.related<Reconciliation>('reconciliation', 'account', valuationAccount)
    return records
      .filter((record) => record.mode === 'valuation')
      .sort((first, second) => second.day.localeCompare(first.day) || first.id.localeCompare(second.id))
  })
  return (
    <>
      <Section
        title="Holdings."
        description="You enter these values yourself."
        action={<Add label="New holding account" click={() => p.open({ kind: 'account', entryKind: 'investment' })} />}
      />
      <div className="number-band halved">
        <div>
          <small>Combined holding value</small>
          <Money value={sum(holdings.map((h) => h.balance))} />
        </div>
        <div>
          <small>Scheduled items</small>
          <strong>{p.data.holdings.filter((h) => h.next).length}</strong>
        </div>
      </div>
      <Panel
        title="Holdings accounts"
        action={
          <Button tone="text" onClick={() => p.open({ kind: 'holding' })}>
            <Plus size={17} /> Add schedule
          </Button>
        }
      >
        {!holdings.length ? (
          <Empty
            title="No holdings"
            description="Add an investment, deposit or insurance account to start tracking it."
          />
        ) : (
          <ul className="record-list">
            {holdings.map((a) => (
              <li key={a.id}>
                <span className="squared">
                  <AccountIcon account={a.kind} />
                </span>
                <div>
                  <strong>{a.name}</strong>
                  <small>{accountLabels[a.kind]}</small>
                </div>
                <Money value={a.balance} />
                <div className="account-actions">
                  <Button tone="text" onClick={() => setValuationAccount(a.id)}>
                    Past values
                  </Button>
                  <Button tone="text" onClick={() => p.navigate('activity', { account: a.id, kind: 'valuation' })}>
                    Valuation entries
                  </Button>
                  <Button
                    size="compact"
                    onClick={() => p.open({ kind: 'entry', entryKind: 'valuation', account: a.id })}
                  >
                    Update value
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {selectedHolding && (
        <Panel
          className="separate"
          title={'Past values for ' + selectedHolding.name}
          action={
            <Button tone="text" onClick={() => setValuationAccount('')}>
              Hide past values
            </Button>
          }
        >
          <ReadNotice read={valuationRead} loading="Reading past values…" updating="Updating past values…" />
          {valuationRead.value &&
            (valuationRead.value.length ? (
              <ul className="simple-list" aria-busy={valuationRead.updating || undefined}>
                {valuationRead.value.map((record) => (
                  <CheckRecord
                    key={record.id}
                    ledger={p.ledger}
                    rev={p.rev}
                    inspect={p.inspect}
                    record={record}
                    title={fmt(record.reported) + ' on ' + dateName(record.day, true)}
                    detail={'Previous value: ' + fmt(record.before) + (record.note ? '. ' + record.note : '')}
                    open="Open valuation entry"
                  />
                ))}
              </ul>
            ) : (
              !valuationRead.updating && <p className="muted">No past values recorded for this account.</p>
            ))}
        </Panel>
      )}
      <Panel className="separate" title="Maturities & premium dates">
        {!p.data.holdings.length ? (
          <Empty
            title="No schedule recorded"
            description="Add statements, maturity dates, expected amounts and manual premium dates."
          />
        ) : (
          <ul className="statement-list">
            {p.data.holdings.map((h) => (
              <li key={h.id}>
                <div>
                  <strong>{h.name}</strong>
                  <small>{h.note ?? p.data.accounts.find((a) => a.id === h.account)?.name}</small>
                  {h.lastPaid && <small>Last premium paid {dateName(h.lastPaid, true)}</small>}
                </div>
                <Badge>{h.next ? dateName(h.next, true) : 'No date'}</Badge>
                <div className="right">
                  {h.expected === undefined ? (
                    <span className="money">Not recorded</span>
                  ) : (
                    <Money value={h.expected} />
                  )}
                  <small>{h.cadence ? cadenceLabels[h.cadence] : 'Manual'}</small>
                </div>
                <div className="inline-actions">
                  {p.data.accounts.find((a) => a.id === h.account)?.kind === 'insurance' && (
                    <>
                      <Button tone="text" onClick={() => p.navigate('activity', { linked: h.id })}>
                        Premium history
                      </Button>
                      {h.next && (
                        <Button
                          size="compact"
                          onClick={() => p.open({ kind: 'entry', entryKind: 'purchase', holding: h.id })}
                        >
                          Record premium
                        </Button>
                      )}
                    </>
                  )}
                  <Button size="compact" onClick={() => p.open({ kind: 'holding', id: h.id })}>
                    Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  )
}
