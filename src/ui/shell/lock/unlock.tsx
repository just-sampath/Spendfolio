import { ArrowRight, LockKeyhole, Shield } from 'lucide-react'
import { unlockField } from './field-contract'
import { Field, Mark } from '../../shared/components/panels'
import { Button } from '../../shared/components/button'
import { FileInput, PasswordInput, Tick } from '../../shared/components/inputs'
import { GateArt } from './gate-art'
import { useGate } from './use-gate'
import type { GateProps } from './use-gate'

export function Gate({ exists, initialProblem, activate, sample }: GateProps) {
  const {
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
    cancelRestore,
    cancelQuick,
  } = useGate({ exists, initialProblem, activate, sample })
  return (
    <main className={'gate ' + (exists && mode === 'vault' ? 'gate-locked' : '')}>
      <GateArt />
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
                <FileInput name={unlockField.backup} accept=".spendfolio,application/x-spendfolio" required />
              </Field>
            )}
            <Field label={mode === 'restore' ? 'Backup passphrase' : 'Vault passphrase'} wide>
              <PasswordInput
                name={unlockField.passphrase}
                minLength={12}
                maxLength={1024}
                required
                autoComplete={exists && mode === 'vault' ? 'current-password' : 'new-password'}
                placeholder="At least 12 characters"
              />
            </Field>
            {mode === 'vault' && !exists && (
              <Field label="Confirm passphrase" wide>
                <PasswordInput name={unlockField.confirmation} minLength={12} required autoComplete="new-password" />
              </Field>
            )}
            {mode === 'restore' && exists && (
              <Tick wide name={unlockField.replace} required>
                Replace this browser’s existing vault with the backup
              </Tick>
            )}
            {problem && (
              <p className="notice error wide" role="alert">
                {problem}
              </p>
            )}
            <Button tone="primary" className="wide" type="submit" disabled={busy}>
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
            </Button>
            {busy && mode === 'restore' && phase !== 'activating' && (
              <Button className="wide" onClick={cancelRestore}>
                Cancel recovery
              </Button>
            )}
          </form>
          {mode === 'vault' && exists && quick?.enrolled && quick.available && (
            <div className="form-grid">
              <Button className="wide" disabled={busy} onClick={deviceUnlock}>
                <LockKeyhole size={17} /> Quick unlock
              </Button>
              <p className="caption wide">
                Verify with your fingerprint, face or device PIN, depending on your device. Your passphrase still works.
              </p>
            </div>
          )}
          {mode === 'vault' && exists && quick?.enrolled && !quick.available && (
            <p className="caption">Quick unlock is unavailable right now. Use your passphrase.</p>
          )}
          {quickBusy && (
            <Button className="wide" onClick={cancelQuick}>
              Cancel device unlock
            </Button>
          )}
          <small className="security-explain">
            <Shield size={15} /> No passphrase recovery. Keep an encrypted backup: clearing browser data or switching
            browsers won’t carry your vault over.
          </small>
          <div className="gate-actions">
            <Button
              tone="text"
              disabled={busy}
              onClick={() => {
                setMode(mode === 'vault' ? 'restore' : 'vault')
                setProblem('')
              }}
            >
              {mode === 'vault' ? 'Restore a backup' : 'Back to vault'}
            </Button>
            <Button disabled={busy} onClick={tryDemo}>
              Explore with sample data <ArrowRight size={16} />
            </Button>
          </div>
        </div>
      </div>
    </main>
  )
}
