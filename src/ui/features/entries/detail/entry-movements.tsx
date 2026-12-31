import type { Entry } from '../../../../domain/core/model'
import { Badge, Money } from '../../../shared/components/panels'
import type { ScreenProps } from '../../../shared/core/types'

/** The merchant and tags, then what moved on each account and, for a purchase, your own share. */
export function EntryMovements({ current, accounts }: { current: Entry; accounts: ScreenProps['data']['accounts'] }) {
  return (
    <>
      {current.merchant || current.tags?.length ? (
        <div className="inline-actions">
          {current.merchant && <Badge>{current.merchant}</Badge>}
          {current.tags?.map((t) => (
            <Badge key={t}>#{t}</Badge>
          ))}
        </div>
      ) : null}
      <ul className="simple-list">
        <li>
          <strong>Account movements</strong>
        </li>
        {current.legs
          .filter((l) => !l.account.startsWith('@'))
          .map((l) => (
            <li key={l.account}>
              <span>{accounts.find((a) => a.id === l.account)?.name ?? l.account}</span>
              <Money value={l.delta} />
            </li>
          ))}
        {current.kind === 'purchase' && (
          <li>
            <strong>Your expense</strong>
            <Money value={current.own} />
          </li>
        )}
      </ul>
    </>
  )
}
