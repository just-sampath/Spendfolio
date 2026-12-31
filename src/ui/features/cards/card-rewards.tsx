import { dateName, fmt } from '../../../domain/core/math'
import { rewardLabels } from '../../shared/core/labels'
import { Panel } from '../../shared/components/panels'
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
          <strong>{points.toLocaleString('en-IN')} points</strong>. Points are not money until redeemed. Direct cashback
          is a separate card credit.
        </p>
        <div className="toolbar inline">
          <Button onClick={() => open({ kind: 'entry', entryKind: 'cashback', account: card.id })}>
            Record direct cashback
          </Button>
          <Button onClick={() => open({ kind: 'reward-program', account: card.id })}>Reward programme</Button>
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
            <div key={x.id} className="caption">
              <strong>{x.name}</strong>
              <p>
                {x.checkout
                  ? 'At checkout: ' + x.checkout.points + ' points = ' + fmt(x.checkout.value)
                  : 'Checkout redemption off'}
              </p>
              <p>
                {x.statement
                  ? 'On the statement: ' +
                    x.statement.points +
                    ' points = ' +
                    fmt(x.statement.value) +
                    ' credit (minimum ' +
                    x.statement.minimumPoints +
                    ' points)'
                  : 'Statement redemption off'}
              </p>
            </div>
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
                      {rewardLabels[r.kind]} on {dateName(r.date)}
                    </small>
                    {r.value !== undefined && <small>Value: {fmt(r.value)}</small>}
                  </div>
                  <strong>
                    {r.points > 0 ? '+' : ''}
                    {r.points.toLocaleString('en-IN')} pts
                  </strong>
                </li>
              ))}
          </ul>
        </Panel>
      )}
    </>
  )
}
