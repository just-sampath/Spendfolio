import { cardMovementSelection } from '../../../data/cards/card-activity'
import { dateName } from '../../../domain/core/math'
import { Field, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'
import { MonthInput } from '../../shared/components/month-control'
import { QueryRows } from '../entries/list/entry-list'
import { useScreenState } from '../../shared/core/screen-history'
import { Select } from '../../shared/components/inputs'

/** The remembered choice, unless the list no longer offers it, as after its bill is withdrawn. */
export function offeredCycle(saved: string, bills: readonly { id: string }[]) {
  const offered = saved === 'all' || (saved === 'unbilled' ? bills.length > 0 : bills.some((bill) => bill.id === saved))
  return offered ? saved : (bills[0]?.id ?? 'all')
}

export function CardCycle({
  ledger,
  rev,
  month,
  day,
  inspect,
  accounts,
  categories,
  card,
  bills,
  mode,
  setMode,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'month' | 'day' | 'inspect'> & {
  accounts: ScreenProps['data']['accounts']
  categories: ScreenProps['data']['catalog']['categories']
  card: string
  bills: ScreenProps['data']['statements']
  mode: 'bill' | 'calendar'
  setMode: (mode: 'bill' | 'calendar') => void
}) {
  const latest = bills[0]
  const [savedCycle, setCycle] = useScreenState('card-cycle', () => ({
    card,
    bill: latest?.id ?? 'all',
    calendar: month,
  }))
  const cycle = savedCycle.card === card ? savedCycle : { card, bill: latest?.id ?? 'all', calendar: month }
  if (cycle !== savedCycle) setCycle(cycle)
  const { calendar } = cycle
  const choice = mode === 'calendar' ? 'calendar' : offeredCycle(cycle.bill, bills)
  const setChoice = (next: string) => {
    if (next === 'calendar') setMode('calendar')
    else {
      setCycle({ ...cycle, bill: next })
      setMode('bill')
    }
  }
  const { filters, movementCycle } = cardMovementSelection(card, bills, choice, calendar, day)
  return (
    <Panel title="Card activity by cycle" eyebrow="ACTUAL POSTED MOVEMENTS" className="card-activity-panel">
      <div className="cycle-control">
        <Field label="Statement or cycle">
          <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
            {bills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {dateName(b.close, true)}
              </option>
            ))}
            {latest && <option value="unbilled">Since latest close</option>}
            <option value="calendar">Calendar month</option>
            <option value="all">All recorded card activity</option>
          </Select>
        </Field>
        {choice === 'calendar' && (
          <div className="toolbar report-controls">
            <Field label="Card calendar month">
              <MonthInput month={calendar} onMonthChange={(calendar) => setCycle({ ...cycle, calendar })} />
            </Field>
          </div>
        )}
      </div>
      <p className="caption">
        {choice === 'calendar'
          ? 'Calendar month groups movements by their actual local transaction date, independent of the statement close. It is not the amount due.'
          : 'Actual card-account movements only. Charges are negative; issuer credits and payments are positive. Compare these dated amounts to the issuer’s records; movements confirmed after the close belong to the following cycle and keep their actual date.'}{' '}
        Points used at checkout don't create an extra posting.
      </p>
      <QueryRows
        ledger={ledger}
        rev={rev}
        accounts={accounts}
        categories={categories}
        inspect={inspect}
        filters={filters}
        empty={choice === 'calendar' ? 'No card movements in this calendar month' : 'No card movements in this cycle'}
        movementAccount={card}
        movementCycle={movementCycle}
      />
    </Panel>
  )
}
