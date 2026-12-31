export const IDLE_LIMIT = 10 * 60_000
/** Timers stop while a phone sleeps, so the time away is measured before any new
 * activity counts. `touch` and `check` say whether they locked the book. */
export function idleGuard(lock: () => void, limit = IDLE_LIMIT, now: () => number = Date.now) {
  let last = now()
  const check = () => {
    const away = now() - last
    if (away < 0) last = now() // The device clock was set back.
    if (away < limit) return false
    lock()
    return true
  }
  return {
    check,
    touch: () => {
      const locked = check()
      if (!locked) last = now()
      return locked
    },
  }
}
