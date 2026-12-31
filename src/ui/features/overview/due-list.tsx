import { ChevronRight } from 'lucide-react'
import { dateName } from '../../../domain/core/math'
import type { upcoming } from '../../../domain/planning/upcoming'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { Money } from '../../shared/components/panels'

export function DueList({
  items,
  navigate,
}: {
  items: ReturnType<typeof upcoming>
  navigate: ScreenProps['navigate']
}) {
  return (
    <ul className="due-list">
      {items.map((item) => (
        <li key={item.route + ':' + item.id}>
          <Button onClick={() => navigate(item.route)} tone="bare" className={item.route === 'cards' ? 'due-card' : ''}>
            <time className="date-chip" dateTime={item.day}>
              <strong>{Number(item.day.slice(-2))}</strong>
              <small>{dateName(item.day).replace(/^[0-9]+\s/, '')}</small>
            </time>
            <span>
              <strong>{item.label}</strong>
              <small>{item.type}</small>
            </span>
            {item.amount === undefined ? <span className="money">Not recorded</span> : <Money value={item.amount} />}
            <ChevronRight size={14} />
          </Button>
        </li>
      ))}
    </ul>
  )
}
