import { ChevronRight } from 'lucide-react'
import type { Claim } from '../../../domain/core/model'
import { fmt } from '../../../domain/core/math'
import { openShare } from '../../../domain/ledger/obligations'
import { Badge, Money } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

export function PlanParticipants({
  ledger,
  rev,
  navigate,
  accounts,
  plan,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'navigate'> & {
  accounts: ScreenProps['data']['accounts']
  plan: ScreenProps['data']['plans'][number]
}) {
  const purchase = plan.purchase
  const read = useRead(purchase, rev, async () => ledger.document<Claim>(purchase!))
  if (!purchase) return null
  if (read.loading || read.updating || read.error)
    return <ReadNotice read={read} loading="Reading purchase shares…" updating="Reading purchase shares…" />
  const claim = read.value
  if (!claim)
    return (
      <p className="notice" role="status">
        Linked purchase shares are unavailable. The repayment schedule still shows issuer amounts.
      </p>
    )
  if (claim.reversed) return <p className="caption">The linked purchase has been reversed.</p>
  if (!claim.shares.length)
    return (
      <p className="plan-owner">
        <UsersLabel /> Personal purchase · no friend shares recorded
      </p>
    )
  return (
    <section className="plan-participants" aria-label="Linked purchase ownership">
      <div className="today-section-head">
        <h3>Who shares the purchase?</h3>
        <Button tone="text" onClick={() => navigate('people')}>
          Shared money <ChevronRight size={14} />
        </Button>
      </div>
      <p className="caption">
        These are purchase shares after allocated refunds, not individual installment amounts. Issuer payment and friend
        settlements are independent.
      </p>
      <ul className="participant-list">
        <li className="participant">
          <span className="avatar person-self">Y</span>
          <div>
            <strong>You</strong>
            <small>Your net purchase share</small>
          </div>
          <Money value={claim.own - claim.ownRefunded} />
        </li>
        {claim.shares.map((s) => {
          const name = accounts.find((a) => a.id === s.person)?.name ?? 'Friend',
            pending = openShare(s)
          return (
            <li className="participant" key={s.person}>
              <span className="avatar">{name.slice(0, 1)}</span>
              <div>
                <strong>{name}</strong>
                <small>
                  Share {fmt(s.amount - s.refunded)} · Settled {fmt(s.settled)}
                </small>
              </div>
              <div className="participant-status">
                <Badge tone={pending === 0 ? 'green' : 'amber'}>
                  {pending > 0 ? 'Friend payment pending' : pending < 0 ? 'You owe refund' : 'Settled'}
                </Badge>
                {pending !== 0 && <Money value={Math.abs(pending)} />}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
function UsersLabel() {
  return (
    <span className="mini-owner" aria-hidden="true">
      Y
    </span>
  )
}
