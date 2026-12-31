import { useCallback, useEffect, useRef, useState } from 'react'
import { today } from '../../../domain/core/math'
import { DEMO_DATE, DEMO_MONTH } from '../../../data/demo/demo-calendar'

/** Watch the next local midnight, including short or long daylight-saving days.
 * On wake or opening a form, sample the clock again rather than waiting for a timer. */
export function useBookCalendar(demo: boolean) {
  const [calendar, setCalendar] = useState(() => {
    const day = demo ? DEMO_DATE : today()
    return { day, month: demo ? DEMO_MONTH : day.slice(0, 7) }
  })
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refresh = useCallback(
    function refresh(): string {
      if (demo) return DEMO_DATE
      const now = new Date(),
        day = today(now)
      setCalendar((previous) =>
        previous.day === day
          ? previous
          : {
              day,
              month: previous.month === previous.day.slice(0, 7) ? day.slice(0, 7) : previous.month,
            },
      )
      clearTimeout(timer.current)
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer.current = setTimeout(refresh, midnight.getTime() - now.getTime())
      return day
    },
    [demo],
  )
  useEffect(() => {
    if (demo) return
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [demo, refresh])
  const setMonth = (month: string) =>
    setCalendar((previous) => (previous.month === month ? previous : { ...previous, month }))
  return { ...calendar, setMonth, refresh }
}
