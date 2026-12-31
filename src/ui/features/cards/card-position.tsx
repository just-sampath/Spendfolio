import { cardUse } from '../../../domain/cards/card-balance'
import { fmt, remainingMinimum } from '../../../domain/core/math'
import { Money } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

export function CardPosition({
  open,
  card,
  plans,
  bill: main,
  points,
}: Pick<ScreenProps, 'open'> & {
  card: ScreenProps['data']['accounts'][number]
  plans: ScreenProps['data']['plans']
  bill: ScreenProps['data']['statements'][number] | undefined
  points: number
}) {
  const { owed: now, unbilled, limit, available, percent: use } = cardUse(card, plans)
  return (
    <section className="card-position" aria-label="Current card position">
      <header className="today-section-head">
        <h2>Current position</h2>
        <Button tone="text" onClick={() => open({ kind: 'account', id: card.id })}>
          Edit card
        </Button>
      </header>
      <div className="card-position-values">
        <div>
          <small>Owed on this card</small>
          <Money value={now} />
          <span>Includes all recorded card activity, not just this bill</span>
        </div>
        <div>
          <small>EMI principal not yet billed</small>
          <Money value={unbilled} />
          <span>Not part of statement due</span>
        </div>
      </div>
      <div className="card-credit">
        <div>
          <strong>{use}% utilised</strong>
          <span>
            {fmt(available)} available of {fmt(limit)}
            {(card.balance ?? 0) > 0 ? ', with a credit balance of ' + fmt(card.balance) : ''}
          </span>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-label="Card utilisation"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(use, 100)}
        >
          <span style={{ width: Math.min(use, 100) + '%' }} />
        </div>
      </div>
      <div className="card-minor">
        <div>
          <small>Minimum left</small>
          {main ? <Money value={remainingMinimum(main)} /> : <strong>Not recorded</strong>}
        </div>
        <div>
          <small>Billing cycle</small>
          <strong>{card.cycleDay ? 'Day ' + card.cycleDay : 'Manual'}</strong>
          <span>{card.dueDay ? 'Typical due day ' + card.dueDay : 'Due date on each bill'}</span>
        </div>
        <div>
          <small>Reward points</small>
          <strong>{points.toLocaleString('en-IN')}</strong>
          <Button tone="text" onClick={() => open({ kind: 'rewards', account: card.id })}>
            Update points
          </Button>
        </div>
      </div>
    </section>
  )
}
