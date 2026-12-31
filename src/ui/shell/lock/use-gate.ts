import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  createVault,
  restoreVault,
  unlockVault,
  unlockVaultQuick,
  quickUnlockStatus,
  VaultAdapter,
} from '../../../data/core/vault'
import { errorText } from '../../shared/core/errors'
import { asks, fieldText, sentValue, submittedForm, ticked } from '../../shared/forms/form-data'
import { unlockField } from './field-contract'
import { deviceCancelledText, deviceErrorText } from '../../shared/device/device-unlock-text'

export interface GateProps {
  exists: boolean
  initialProblem: string
  activate: (adapter: VaultAdapter) => void
  sample: () => Promise<void>
}

/** The three ways into a book. They share one `pending` claim, so only one can run at a time. */
export function useGate({ exists, initialProblem, activate, sample }: GateProps) {
  const [mode, setMode] = useState<'vault' | 'restore'>('vault'),
    [problem, setProblem] = useState(initialProblem),
    [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0),
    [phase, setPhase] = useState('checking')
  const pending = useRef(false),
    restoreCancel = useRef<AbortController | undefined>(undefined)
  const [quick, setQuick] = useState<{ enrolled: boolean; available: boolean }>(),
    [quickBusy, setQuickBusy] = useState(false)
  const quickCancel = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    let alive = true
    const refresh = () => {
      if (exists && mode === 'vault')
        void quickUnlockStatus()
          .then((v) => {
            if (alive) setQuick(v)
          })
          .catch(() => {
            if (alive) setQuick(undefined)
          })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      alive = false
      window.removeEventListener('focus', refresh)
    }
  }, [exists, mode])
  useEffect(() => {
    const cancel = () => quickCancel.current?.abort()
    window.addEventListener('pagehide', cancel)
    return () => {
      window.removeEventListener('pagehide', cancel)
      cancel()
    }
  }, [])
  async function deviceUnlock() {
    if (pending.current || !exists || mode !== 'vault' || !quick?.enrolled || !quick.available) return
    const controller = new AbortController()
    quickCancel.current = controller
    pending.current = true
    setBusy(true)
    setQuickBusy(true)
    setProblem('')
    try {
      const adapter = await unlockVaultQuick(controller.signal)
      if (controller.signal.aborted || quickCancel.current !== controller) {
        adapter.lock(false)
        return
      }
      activate(adapter)
    } catch (e) {
      if (quickCancel.current === controller) {
        setProblem(controller.signal.aborted ? deviceCancelledText : deviceErrorText(e))
        void quickUnlockStatus()
          .then(setQuick)
          .catch(() => setQuick(undefined))
      }
    } finally {
      if (quickCancel.current === controller) {
        quickCancel.current = undefined
        pending.current = false
        setBusy(false)
        setQuickBusy(false)
      }
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    const f = submittedForm(e.currentTarget)
    pending.current = true
    setBusy(true)
    setProblem('')
    try {
      if (!crypto.subtle) throw new Error('The vault requires HTTPS or localhost.')
      const pass = fieldText(f, unlockField.passphrase)
      if (mode === 'restore') {
        const file = sentValue(f, unlockField.backup)
        if (!(file instanceof File) || !file.size) throw new Error('Choose a Spendfolio backup file.')
        restoreCancel.current = new AbortController()
        setPhase('checking')
        setProgress(0)
        // Only a browser that already has a vault asks to replace it.
        const replace = asks(f, unlockField.replace, exists) && ticked(f, unlockField.replace)
        activate(
          await restoreVault(file, pass, replace, setProgress, {
            signal: restoreCancel.current.signal,
            onPhase: setPhase,
          }),
        )
      } else if (exists) activate(await unlockVault(pass))
      else {
        if (pass !== fieldText(f, unlockField.confirmation)) throw new Error('The passphrases do not match.')
        activate(await createVault(pass))
      }
    } catch (e) {
      setProblem(errorText(e))
      pending.current = false
      setBusy(false)
    }
  }
  const tryDemo = async () => {
    if (pending.current) return
    pending.current = true
    setProblem('')
    setBusy(true)
    try {
      await sample()
    } catch (e) {
      setProblem(errorText(e))
      pending.current = false
      setBusy(false)
    }
  }
  return {
    mode,
    setMode,
    problem,
    setProblem,
    busy,
    progress,
    phase,
    quick,
    quickBusy,
    deviceUnlock,
    submit,
    tryDemo,
    cancelRestore: () => restoreCancel.current?.abort(),
    cancelQuick: () => quickCancel.current?.abort(),
  }
}
