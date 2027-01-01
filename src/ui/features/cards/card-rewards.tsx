import { dateName, fmt } from '../../../domain/core/math'
import { Panel } from '../../shared/components/panels'
import { rewardNames } from '../../shared/core/labels'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

export function CardRewards({
  open,
  card,
  points,
  rewards,
  rewardPrograms,
}: Pick<ScreenProps, 'open'> &
  Pick<ScreenProps['data'], 'rewards' | 'rewardPrograms'> & {
    card: ScreenProps['data']['accounts'][number]
    points: number
  }) {
  return (
    <>
      <Panel title="Credit-card rewards" className="separate">
        <p className="caption">
          <strong>{points.toLocaleString('en-IN')} points</strong>. Points are not money until redeemed. Cashback is a
          separate posted credit.
        </p>
        <div className="toolbar inline">
          <Button onClick={() => open({ kind: 'entry', entryKind: 'cashback', account: card.id })}>
            Record direct cashback
          </Button>
          <Button onClick={() => open({ kind: 'reward-program', account: card.id })}>Reward program</Button>
          <Button onClick={() => open({ kind: 'rewards', account: card.id })}>Record points</Button>
          <Button
            disabled={!rewardPrograms.some((x) => x.card === card.id && x.statement)}
            onClick={() => open({ kind: 'reward-credit', account: card.id })}
          >
            Redeem to statement
          </Button>
        </div>
        {rewardPrograms
          .filter((x) => x.card === card.id)
          .map((x) => (
            <p key={x.id} className="caption">
              {x.name}:{' '}
              {x.checkout
                ? x.checkout.points + ' checkout points = ' + fmt(x.checkout.value)
                : 'checkout redemption off'}
              ,{' '}
              {x.statement
                ? x.statement.points +
                  ' points = ' +
                  fmt(x.statement.value) +
                  ' statement credit, minimum ' +
                  x.statement.minimumPoints +
                  ' points'
                : 'statement redemption off'}
            </p>
          ))}
      </Panel>
      {rewards.some((r) => r.card === card.id) && (
        <Panel className="separate" title="Points activity">
          <ul className="simple-list">
            {rewards
              .filter((r) => r.card === card.id)
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{r.note}</strong>
                    <small>
                      {dateName(r.date)}, {rewardNames[r.kind].toLowerCase()}
                      {r.value !== undefined ? ', ' + fmt(r.value) : ''}
                    </small>
                  </div>
                  <strong>
                    {r.points > 0 ? '+' : r.points < 0 ? '−' : ''}
                    {Math.abs(r.points).toLocaleString('en-IN')} pts
                  </strong>
                </li>
              ))}
          </ul>
        </Panel>
      )}
    </>
  )
}
