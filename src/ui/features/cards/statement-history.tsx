import { liveStatementBills } from '../../../domain/cards/card-balance'
import { dateName, fmt, remainingBill } from '../../../domain/core/math'
import { closingCheck } from '../../../domain/statements/statements'
import { Badge, Empty, Money, Panel } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import type { ReadStatus, ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

const checkLabels = {
  rounded: 'Issuer rounding',
  matches: 'Ledger total matches',
  'rounding-unposted': 'Rounding needs posting',
}

export function StatementHistory({
  open,
  card,
  bills,
  closingRead,
}: Pick<ScreenProps, 'open'> & {
  card: ScreenProps['data']['accounts'][number]
  bills: ScreenProps['data']['statements']
  closingRead: ReadStatus & { value?: Record<string, number> }
}) {
  const liveCount = liveStatementBills(bills).length
  return (
    <Panel title="Statement history" className="separate">
      <ReadNotice
        read={closingRead}
        loading="Checking current closing balances…"
        updating="Updating closing balances…"
      />
      {closingRead.error && (
        <p className="caption">Showing saved closing balances because live balances could not be read.</p>
      )}
      {bills.length ? (
        <ul className="statement-list" aria-busy={closingRead.loading || closingRead.updating || undefined}>
          {bills.map((statement, index) => {
            const liveClosing = index < liveCount ? closingRead.value?.[statement.id] : undefined
            const saved = liveClosing === undefined
            const checked = { ...statement, ledger: liveClosing ?? statement.ledger }
            const { status, difference } = closingCheck(checked)
            const checkLabel = status === 'differs' ? fmt(Math.abs(difference)) + ' difference' : checkLabels[status]
            return (
              <li key={statement.id}>
                <div>
                  <strong>{statement.name}</strong>
                  <small>
                    {dateName(statement.start)} to {dateName(statement.close)}, due {dateName(statement.due)}
                  </small>
                  <small>
                    {saved ? 'Saved on close: ' : 'Recorded on close: '}
                    {fmt(Math.max(0, -checked.ledger))}
                  </small>
                  <small>
                    Paid {fmt(statement.paid)}, issuer credit {fmt(statement.creditApplied ?? 0)}
                  </small>
                </div>
                <Badge tone={status === 'matches' || status === 'rounded' ? 'green' : 'amber'}>
                  {saved ? (status === 'matches' ? 'Saved balance matches' : 'Saved check: ' + checkLabel) : checkLabel}
                </Badge>
                <div className="right">
                  <Money value={statement.total} />
                  <small>{fmt(remainingBill(statement))} left</small>
                </div>
                <Button size="compact" onClick={() => open({ kind: 'statement', id: statement.id, account: card.id })}>
                  Review
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <Empty
          title="No statement snapshots"
          description="Add the total, minimum and dates from your issuer to track the bill separately."
        />
      )}
    </Panel>
  )
}
