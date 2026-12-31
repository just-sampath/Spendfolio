import { useEffect } from 'react'
import { Ledger } from '../../../data/core/repository'
import { VaultAdapter } from '../../../data/core/vault'
import { idleGuard } from './idle'
import type { Dispatch, SetStateAction } from 'react'

export function useIdleLock(ledger: Ledger, leave: () => void, setRev: Dispatch<SetStateAction<number>>) {
  useEffect(() => {
    if (!(ledger.adapter instanceof VaultAdapter)) return
    const adapter = ledger.adapter
    const unsubscribe = adapter.subscribe((locked) => {
      ledger.clearProjections()
      if (locked) leave()
      else setRev((v) => v + 1)
    })
    const idle = idleGuard(() => adapter.lock())
    // Capture runs before any button, so the tap that wakes the book cannot also act on it.
    const touch = (e: Event) => {
      if (idle.touch()) e.stopImmediatePropagation()
    }
    const wake = () => {
      idle.check()
    }
    const timeout = setInterval(wake, 15_000)
    const closePage = () => adapter.lock(false)
    const activity = ['pointerdown', 'keydown', 'touchstart'],
      waking = ['focus', 'pageshow']
    for (const name of activity) window.addEventListener(name, touch, { capture: true, passive: true })
    for (const name of waking) window.addEventListener(name, wake)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pagehide', closePage)
    return () => {
      unsubscribe()
      clearInterval(timeout)
      window.removeEventListener('pagehide', closePage)
      document.removeEventListener('visibilitychange', wake)
      for (const name of activity) window.removeEventListener(name, touch, { capture: true })
      for (const name of waking) window.removeEventListener(name, wake)
    }
  }, [ledger, leave, setRev])
}
