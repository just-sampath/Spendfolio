import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Database, LockKeyhole, Shield, ShieldCheck } from 'lucide-react'
import {
  createVault,
  restoreVault,
  unlockVault,
  unlockVaultQuick,
  quickUnlockStatus,
  VaultAdapter,
} from '../../data/vault'
import { errorText } from '../shared/errors'
import { asks, fieldText, sentValues, submittedForm, ticked } from '../shared/form-data'
import { unlockField } from './field-contract'
import { Field, Mark } from '../shared/components/panels'
import { deviceErrorText } from '../shared/device-unlock-text'

export function Gate({
  exists,
  initialProblem,
  activate,
  sample,
}: {
  exists: boolean
  initialProblem: string
  activate: (adapter: VaultAdapter) => void
  sample: () => Promise<void>
}) {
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
        setProblem(
          controller.signal.aborted ? 'Device unlock cancelled. Use your passphrase or try again.' : deviceErrorText(e),
        )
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
        const file = sentValues(f, unlockField.backup)[0]
        if (!(file instanceof File) || !file.size) throw new Error('Choose a Spendfolio backup file.')
        restoreCancel.current = new AbortController()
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
  return (
    <main className={'gate ' + (exists && mode === 'vault' ? 'gate-locked' : '')}>
      <section className="gate-art" aria-label="Local money book">
        <div className="gate-brand">
          <Mark />
          <span>
            Spendfolio<small>THE PRIVATE MONEY BOOK</small>
          </span>
        </div>
        <div className="gate-statement">
          <p className="eyebrow">
            <span className="paper-index">01</span> YOUR LEDGER, IN YOUR HANDS
          </p>
          <h2>
            A place for
            <br />
            every rupee.
          </h2>
          <p>Spending, card bills and money shared with friends. Your books stay with you.</p>
        </div>
        <ul className="gate-promises">
          <li>
            <LockKeyhole size={17} /> Encrypted on this device
          </li>
          <li>
            <Database size={17} /> Backups you control
          </li>
          <li>
            <ShieldCheck size={17} /> No account or sync
          </li>
        </ul>
      </section>
      <div className="gate-controls">
        <div className="gate-mini">
          <Mark /> Spendfolio
        </div>
        <div className="gate-form">
          <span className="squared gate-symbol">
            <LockKeyhole size={23} />
          </span>
          <p className="eyebrow">ON THIS DEVICE</p>
          <h1>
            {mode === 'restore' ? 'Restore a money book' : exists ? 'Spendfolio is locked' : 'Create your private book'}
          </h1>
          <p>
            {mode === 'restore'
              ? 'Use the passphrase that protected this backup.'
              : exists
                ? 'Your book is encrypted on this device.'
                : 'Choose a passphrase for your encrypted vault. No sign-up needed.'}
          </p>
          <form className="form-grid" onSubmit={submit}>
            {mode === 'restore' && (
              <Field label="Encrypted backup" wide>
                <input type="file" name={unlockField.backup} accept=".spendfolio,application/x-spendfolio" required />
              </Field>
            )}
            <Field label={mode === 'restore' ? 'Backup passphrase' : 'Vault passphrase'} wide>
              <input
                name={unlockField.passphrase}
                type="password"
                minLength={12}
                maxLength={1024}
                required
                autoComplete={exists && mode === 'vault' ? 'current-password' : 'new-password'}
                placeholder="At least 12 characters"
              />
            </Field>
            {mode === 'vault' && !exists && (
              <Field label="Confirm passphrase" wide>
                <input
                  type="password"
                  name={unlockField.confirmation}
                  minLength={12}
                  required
                  autoComplete="new-password"
                />
              </Field>
            )}
            {mode === 'restore' && exists && (
              <label className="check wide">
                <input type="checkbox" name={unlockField.replace} required /> Replace this browser’s existing vault with
                the backup
              </label>
            )}
            {problem && (
              <p className="notice error wide" role="alert">
                {problem}
              </p>
            )}
            <button className="button primary wide" type="submit" disabled={busy}>
              {busy
                ? quickBusy
                  ? 'Waiting for device unlock…'
                  : mode === 'restore'
                    ? phase === 'rebuilding'
                      ? 'Checking journal and indexes…'
                      : phase === 'activating'
                        ? 'Activating verified vault…'
                        : progress
                          ? 'Checking ' + progress + ' records…'
                          : 'Opening archive…'
                    : 'One moment…'
                : mode === 'restore'
                  ? 'Restore securely'
                  : exists
                    ? 'Unlock vault'
                    : 'Create private vault'}
              <ArrowRight size={17} />
            </button>
            {busy && mode === 'restore' && phase !== 'activating' && (
              <button type="button" className="button secondary wide" onClick={() => restoreCancel.current?.abort()}>
                Cancel recovery
              </button>
            )}
          </form>
          {mode === 'vault' && exists && quick?.enrolled && quick.available && (
            <div className="form-grid">
              <button type="button" className="button secondary wide" disabled={busy} onClick={deviceUnlock}>
                <LockKeyhole size={17} /> Quick unlock
              </button>
              <p className="caption wide">
                Verify with your fingerprint, face or device PIN, depending on your device. Your passphrase still works.
              </p>
            </div>
          )}
          {mode === 'vault' && exists && quick?.enrolled && !quick.available && (
            <p className="caption">Quick unlock is unavailable right now. Use your passphrase.</p>
          )}
          {quickBusy && (
            <button type="button" className="button secondary wide" onClick={() => quickCancel.current?.abort()}>
              Cancel device unlock
            </button>
          )}
          <small className="security-explain">
            <Shield size={15} /> No passphrase recovery. Keep an encrypted backup: clearing browser data or switching
            browsers won’t carry your vault over.
          </small>
          <div className="gate-actions">
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setMode(mode === 'vault' ? 'restore' : 'vault')
                setProblem('')
              }}
            >
              {mode === 'vault' ? 'Restore a backup' : 'Back to vault'}
            </button>
            <button className="button secondary" disabled={busy} onClick={tryDemo}>
              Explore with sample data <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
