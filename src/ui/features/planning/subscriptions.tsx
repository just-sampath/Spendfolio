import { ChevronRight } from 'lucide-react'
import { dateName, sum } from '../../../domain/math'
import { Add, Badge, Empty, Money, Panel, Section } from '../../shared/components/common'
import { reminderState } from '../../shared/reminders'
import type { ScreenProps } from '../../shared/types'

export function Subscriptions(p: ScreenProps) {
  const records = p.data.subscriptions,
    silent =
      !p.demo &&
      (p.remindersFailed || reminderState() !== 'on') &&
      records.some((s) => s.reminder && s.status === 'active')
  const active = records.filter((s) => s.status === 'active')
  const monthly = Math.round(
    sum(active.map((s) => Math.round(s.amount / { monthly: 1, quarterly: 3, yearly: 12 }[s.cadence]))),
  )
  return (
    <>
      <Section
        eyebrow="THINGS THAT RENEW"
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
          <button className="text-button" onClick={() => p.navigate('settings')}>
            Reminder settings <ChevronRight size={14} />
          </button>
        </div>
      )}
      <Panel title="Renewal calendar" eyebrow="NO AUTOMATIC POSTINGS">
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
                    {s.cadence}
                  </small>
                </div>
                <div>
                  <Badge tone={s.status === 'active' ? (s.next < p.day ? 'amber' : 'green') : 'soft'}>
                    {s.status === 'active' ? (s.next < p.day ? 'Pending · overdue' : 'Pending') : s.status}
                  </Badge>
                  <small>Next: {dateName(s.next, true)}</small>
                </div>
                <Money value={s.amount} />
                <div className="inline-actions">
                  {s.status === 'active' && (
                    <button
                      className="button small secondary"
                      onClick={() => p.open({ kind: 'entry', subscription: s.id, entryKind: 'purchase' })}
                    >
                      Record paid
                    </button>
                  )}
                  <button className="button small plain" onClick={() => p.open({ kind: 'subscription', id: s.id })}>
                    Edit
                  </button>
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
