import { useEffect, useRef, useState } from 'react'
import { remind, reminderState } from '../../shared/device/reminders'
import type { Workspace } from '../../shared/core/types'

export function useReminders(demo: boolean, data: Workspace | undefined, day: string) {
  const notified = useRef(new Set<string>()),
    [remindersFailed, setRemindersFailed] = useState(false)
  useEffect(() => {
    if (demo || !data || reminderState() !== 'on') return
    for (const s of data.subscriptions) {
      const k = s.id + ':' + s.next
      if (s.reminder && s.status === 'active' && s.next <= day && !notified.current.has(k)) {
        notified.current.add(k)
        remind('A subscription you marked for reminders is due.', k)
          .then((shown) => setRemindersFailed(!shown))
          .catch(() => setRemindersFailed(true))
      }
    }
  }, [data, day, demo])
  return remindersFailed
}
