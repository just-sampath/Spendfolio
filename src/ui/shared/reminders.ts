export type ReminderState = 'on' | 'off' | 'blocked' | 'unsupported'
export function reminderState(): ReminderState {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off'
}
/** Phones only show reminders through the installed app's service worker; desktop
 * browsers also accept one from the page. Says whether the browser took it. */
export async function remind(body: string, tag: string): Promise<boolean> {
  if (reminderState() !== 'on') return false
  const title = 'Spendfolio reminder'
  try {
    const worker = await navigator.serviceWorker?.getRegistration()
    if (worker?.active) {
      await worker.showNotification(title, { body, tag })
      return true
    }
  } catch {
    /* Try from the page instead. */
  }
  try {
    new Notification(title, { body, tag })
    return true
  } catch {
    return false
  }
}
