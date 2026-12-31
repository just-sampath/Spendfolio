import { CalendarDays, ChevronDown } from 'lucide-react'
import type { upcoming } from '../../../domain/planning/upcoming'
import { Empty, Panel } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'
import { DueList } from './due-list'

export function ComingUp({
  queue,
  navigate,
}: {
  queue: ReturnType<typeof upcoming>
  navigate: ScreenProps['navigate']
}) {
  const nextBill = queue.find((item) => item.route === 'cards')
  const first = queue.slice(0, 1)
  const next = nextBill && !first.includes(nextBill) ? nextBill : queue[1]
  const featured = next ? [...first, next] : first
  const other = queue.filter((item) => !featured.includes(item)).slice(0, 2)
  return (
    <Panel
      className="today-list due-panel"
      title="Coming up"
      action={<CalendarDays className="subtle-icon" size={18} />}
    >
      {featured.length ? (
        <>
          <DueList items={featured} navigate={navigate} />
          {other.length > 0 && (
            <details className="today-more">
              <summary>
                More upcoming <ChevronDown size={14} />
              </summary>
              <DueList items={other} navigate={navigate} />
            </details>
          )}
        </>
      ) : (
        <Empty title="All clear" description="Bills, repayments and renewals will appear here." />
      )}
    </Panel>
  )
}
