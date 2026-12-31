import { monthlyCost } from '../../../domain/planning/subscriptions'
import { ChevronRight } from 'lucide-react'
import { dateName } from '../../../domain/core/math'
import { Add, Badge, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { reminderState } from '../../shared/device/reminders'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

export function Subscriptions(p: ScreenProps) {
  const records = p.data.subscriptions,
    silent =
      !p.demo &&
      (p.remindersFailed || reminderState() !== 'on') &&
      records.some((s) => s.reminder && s.status === 'active')
  const active = records.filter((s) => s.status === 'active')
  const monthly = monthlyCost(active)
  return (
    <>
      <Section
        title="Subscriptions."
        description="Keep an intentional list of the software and services you pay for."
        action={<Add label="Add subscription" click={() => p.open({ kind: 'subscription' })} />}
      />
      <div className="number-band halved">
        <div>
          <small>Active subscriptions</small>
          <strong>{active.length}</strong>
        </div>
        <div>
          <small>Monthly equivalent · estimate</small>
          <Money value={monthly} />
        </div>
      </div>
      {silent && (
        <div className="notice">
          <p>
            {p.remindersFailed || reminderState() === 'unsupported'
              ? 'This browser cannot show the reminders you asked for.'
              : 'The reminders you asked for are not allowed on this device yet.'}{' '}
            Check this list or Coming up on Today instead.
          </p>
          <Button tone="text" onClick={() => p.navigate('settings')}>
            Reminder settings <ChevronRight size={14} />
          </Button>
        </div>
      )}
      <Panel title="Renewal calendar" caption="Nothing is recorded until you do it">
        {records.length ? (
          <ul className="statement-list roomy">
            {records.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {p.data.catalog.categories.find((c) => c.id === s.category)?.name} ·{' '}
                    {p.data.accounts.find((a) => a.id === s.account)?.name}
                  </small>
                  <small>
                    {s.lastPaid ? 'Last recorded ' + dateName(s.lastPaid, true) + ' · ' : ''}
                    {s.cadence.charAt(0).toUpperCase() + s.cadence.slice(1)}
                  </small>
                </div>
                <div>
                  {s.status === 'active' ? (
                    s.next < p.day && <Badge tone="amber">Overdue</Badge>
                  ) : (
                    <Badge>{s.status === 'paused' ? 'Paused' : 'Cancelled'}</Badge>
                  )}
                  <small>Next: {dateName(s.next, true)}</small>
                </div>
                <Money value={s.amount} />
                <div className="inline-actions">
                  {s.status === 'active' && (
                    <Button
                      size="compact"
                      onClick={() => p.open({ kind: 'entry', subscription: s.id, entryKind: 'purchase' })}
                    >
                      Record paid
                    </Button>
                  )}
                  <Button tone="plain" size="compact" onClick={() => p.open({ kind: 'subscription', id: s.id })}>
                    Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            title="No subscriptions yet"
            description="Track your AI plans, media, storage and other recurring bills in one place."
          />
        )}
      </Panel>
    </>
  )
}
