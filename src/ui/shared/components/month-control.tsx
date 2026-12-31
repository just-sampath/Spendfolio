import { useLayoutEffect, useRef } from 'react'
import type { ComponentPropsWithoutRef } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { addMonths, FIRST_MONTH, LAST_MONTH, monthInRange, monthName } from '../../../domain/core/math'
import { Button } from './button'
import { DateInput } from './inputs'

type MonthSelection = {
  month: string
  onMonthChange: (month: string) => void
}
type MonthInputProps = MonthSelection &
  Pick<ComponentPropsWithoutRef<'input'>, 'id' | 'aria-label' | 'aria-labelledby' | 'aria-describedby'>

/** Keep a partially typed year in the native control without selecting that month. */
export function MonthInput({ month, onMonthChange, ...labelProps }: MonthInputProps) {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (input.current && input.current.value !== month) input.current.value = month
  }, [month])
  return (
    <DateInput
      {...labelProps}
      ref={input}
      type="month"
      min={FIRST_MONTH}
      max={LAST_MONTH}
      defaultValue={month}
      onChange={(event) => {
        const typedMonth = event.currentTarget.value
        if (monthInRange(typedMonth)) onMonthChange(typedMonth)
      }}
      onBlur={(event) => {
        if (!monthInRange(event.currentTarget.value)) event.currentTarget.value = month
      }}
    />
  )
}

const compactMonthName = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export function MonthControl({ month, onMonthChange }: MonthSelection) {
  const previous = month === FIRST_MONTH ? undefined : addMonths(month + '-01', -1).slice(0, 7)
  const next = month === LAST_MONTH ? undefined : addMonths(month + '-01', 1).slice(0, 7)
  return (
    <div className="month-control">
      <Button
        tone="icon"
        className="plain"
        aria-label="Previous month"
        disabled={!previous}
        onClick={() => {
          if (previous) onMonthChange(previous)
        }}
      >
        <ChevronLeft size={17} />
      </Button>
      <label>
        <CalendarDays size={15} />
        <span className="month-long">{monthName(month)}</span>
        <span className="month-short" aria-hidden="true">
          {compactMonthName.format(new Date(month + '-01T12:00:00Z'))}
        </span>
        <ChevronDown size={13} />
        <MonthInput aria-label="Select month" month={month} onMonthChange={onMonthChange} />
      </label>
      <Button
        tone="icon"
        className="plain"
        aria-label="Next month"
        disabled={!next}
        onClick={() => {
          if (next) onMonthChange(next)
        }}
      >
        <ChevronRight size={17} />
      </Button>
    </div>
  )
}
