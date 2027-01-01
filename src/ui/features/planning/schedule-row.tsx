import { useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { dateName } from '../../../domain/core/math'
import { Button } from '../../shared/components/button'

/** One instalment. A phone shows its date, total and status, and the date's button opens the other figures.
 * Each cell names its column, since a closed row leaves some out. */
export function ScheduleRow({ due, note, children }: { due: string; note?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={'schedule-cols' + (open ? ' is-open' : '')} role="row">
      <strong role="cell" aria-colindex={1}>
        {dateName(due, true)}
        <Button
          tone="bare"
          className="schedule-toggle"
          aria-expanded={open}
          aria-label={'All figures for ' + dateName(due, true)}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={14} />
        </Button>
        {note}
      </strong>
      {children}
    </div>
  )
}
