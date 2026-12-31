import { useState } from 'react'
import { Button } from '../../../shared/components/button'

export function MoveNext({
  label,
  disabled,
  move,
}: {
  label: string
  disabled: boolean
  move: () => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        size="compact"
        className="validate-row-action"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        Move to next bill
      </Button>
      {open && (
        <div className="validate-inline-confirm">
          <p>
            Move “{label}” to the next bill? Its date and amount stay the same. The printed totals of past bills do not
            change.
          </p>
          <Button size="compact" disabled={disabled} onClick={() => setOpen(false)}>
            Keep here
          </Button>
          <Button tone="primary" size="compact" disabled={disabled} onClick={() => move()}>
            Confirm next bill
          </Button>
        </div>
      )}
    </>
  )
}
