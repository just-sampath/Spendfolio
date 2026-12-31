import { closingBalances, latestBillLeft, liveStatementBills } from '../../../domain/cards/card-balance'
import { CardStatementImports } from '../statements/import/statement-import'
import { CardClosingPreference } from '../statements/import/statement-settings'
import { useMemo } from 'react'
import { BarChart3 } from 'lucide-react'
import { sum } from '../../../domain/core/math'
import { Add, Empty, Panel, Section } from '../../shared/components/panels'
import { useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/core/types'
import { useScreenState } from '../../shared/core/screen-history'
import { Button } from '../../shared/components/button'
import { CardBill } from './card-bill'
import { CardCycle } from './card-cycle'
import { CardPosition } from './card-position'
import { CardRewards } from './card-rewards'
import { StatementHistory } from './statement-history'

import './cards.css'

export { offeredCycle } from './card-cycle'

export function Cards(p: ScreenProps) {
  const billsDue = (id: string) => latestBillLeft(p.data.statements, id)
  const cards = p.data.accounts
    .filter((a) => a.kind === 'card' && !a.archived)
    .sort((a, b) => billsDue(b.id) - billsDue(a.id) || a.name.localeCompare(b.name))
  // Paying or withdrawing a bill changes the order; the card on screen stays.
  const [selection, setSelection] = useScreenState('card', () => p.initialFilters?.account ?? cards[0]?.id ?? '')
  const [mode, setMode] = useScreenState<'bill' | 'calendar'>('cycle-mode', 'bill')
  const card = cards.find((a) => a.id === selection) ?? cards[0]
  const bills = p.data.statements.filter((s) => s.card === card?.id)
  const main = bills[0]
  const points = sum(p.data.rewards.filter((r) => r.card === card?.id).map((r) => r.points))
  const liveBills = liveStatementBills(bills)
  const closingVersion = useMemo(
    () => ({ revision: p.rev, bills: p.data.statements, months: p.data.catalog.months }),
    [p.rev, p.data.statements, p.data.catalog.months],
  )
  const closingRead = useRead(card && liveBills.length ? card.id : undefined, closingVersion, () =>
    closingBalances(p.ledger, p.data.catalog.months, card, bills),
  )
  const summary = card ? (
    <div key="bill-summary" className="card-command">
      <CardBill ledger={p.ledger} rev={p.rev} inspect={p.inspect} open={p.open} card={card} bill={main} />
      <CardPosition open={p.open} card={card} plans={p.data.plans} bill={main} points={points} />
    </div>
  ) : null
  const cycle = card ? (
    <CardCycle
      key={'cycle:' + card.id}
      ledger={p.ledger}
      rev={p.rev}
      month={p.month}
      day={p.day}
      inspect={p.inspect}
      accounts={p.data.accounts}
      categories={p.data.catalog.categories}
      card={card.id}
      bills={bills}
      mode={mode}
      setMode={setMode}
    />
  ) : null
  return (
    <div className="cards-view">
      <Section
        title="Cards."
        action={
          <div className="card-heading-actions">
            <Button onClick={() => p.navigate('card-analytics')}>
              <BarChart3 size={17} /> Card analytics
            </Button>
            <Add
              tone={card ? 'secondary' : 'primary'}
              label="New card"
              click={() => p.open({ kind: 'account', entryKind: 'card' })}
            />
          </div>
        }
      />
      {!card ? (
        <Panel>
          <Empty
            title="No credit cards"
            description="Add a card to track utilisation, billing cycles, points and repayments."
          />
        </Panel>
      ) : (
        <>
          <div className="card-view-controls">
            <div className="segmented" role="group" aria-label="Choose card">
              {cards.map((a) => (
                <Button tone="bare" key={a.id} aria-pressed={a.id === card.id} onClick={() => setSelection(a.id)}>
                  {a.name}
                </Button>
              ))}
            </div>
            <div className="segmented" role="group" aria-label="Card activity period">
              <Button tone="bare" aria-pressed={mode === 'bill'} onClick={() => setMode('bill')}>
                By bill
              </Button>
              <Button tone="bare" aria-pressed={mode === 'calendar'} onClick={() => setMode('calendar')}>
                By month
              </Button>
            </div>
          </div>
          {mode === 'calendar' ? [cycle, summary] : [summary, cycle]}
          <CardStatementImports
            key={'statement-imports:' + card.id}
            ledger={p.ledger}
            rev={p.rev}
            demo={p.demo}
            data={p.data}
            navigate={p.navigate}
            open={p.open}
            saved={p.saved}
            card={card.id}
          />
          <CardClosingPreference
            key={'card-closing:' + card.id}
            ledger={p.ledger}
            rev={p.rev}
            saved={p.saved}
            card={card}
          />
          <StatementHistory open={p.open} card={card} bills={bills} closingRead={closingRead} />
          <CardRewards
            open={p.open}
            card={card}
            points={points}
            rewards={p.data.rewards}
            rewardPrograms={p.data.rewardPrograms}
          />
        </>
      )}
    </div>
  )
}
