import { ReadNotice, useRead } from '../../shared/components/reading'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Bell,
  Database,
  LockKeyhole,
  Plus,
  Tags,
  Moon,
  Sun,
  Monitor,
} from 'lucide-react'
import { dateName, today } from '../../../domain/math'
import { BackupCheckError, restoreVault, quickUnlockStatus, VaultAdapter } from '../../../data/vault'
import { Badge, Empty, Field, Panel, Section } from '../../shared/components/panels'
import { download } from '../../shared/download'
import { errorText } from '../../shared/errors'
import { fieldText, sentValues, submittedForm, ticked } from '../../shared/form-data'
import { settingsField } from './field-contract'
import { Modal } from '../../shared/components/dialog'
import { StatementImportPreferences } from '../statements/statement-settings'
import { appearanceModes, useAppearance } from '../../shared/appearance'
import { offlineState, standaloneMode, startOffline, watchOffline, watchStandalone } from '../../shared/offline'
import type { OfflineState } from '../../shared/offline'
import { remind, reminderState } from '../../shared/reminders'
import type { ScreenProps } from '../../shared/types'
import { deviceErrorText } from '../../shared/device-unlock-text'

const offlineText: Record<OfflineState, string> = {
  checking: 'Saving the app for offline use…',
  ready: 'Works offline. Required app files are saved on this device.',
  missing: 'Not ready for offline use. Some app files are missing or could not be verified.',
  failed: 'Not ready for offline use. The app files could not be saved.',
  unsupported: 'This browser cannot keep the app for offline use.',
  off: 'Offline use is only set up in the published app.',
}
function OfflineStatus() {
  const state = useSyncExternalStore(watchOffline, offlineState)
  return (
    <div className="device-status">
      <p role="status">
        <Badge tone={state === 'ready' ? 'green' : state === 'checking' || state === 'off' ? 'soft' : 'amber'}>
          {state === 'ready' ? 'Offline ready' : state === 'checking' ? 'Checking' : 'Online only'}
        </Badge>{' '}
        {offlineText[state]}
      </p>
      {state === 'ready' && (
        <p className="caption">
          Some browsers need an internet connection to download the optional local PDF reader files. Statements are
          still processed on this device.
        </p>
      )}
      {(state === 'missing' || state === 'failed') && (
        <button className="button small secondary" onClick={() => void startOffline(true)}>
          Try again
        </button>
      )}
    </div>
  )
}
export function Settings({
  p,
  lock,
  activate,
  appearance,
}: {
  p: ScreenProps
  lock: () => void
  activate: (a: VaultAdapter) => void
  appearance: ReturnType<typeof useAppearance>
}) {
  const [operation, setOperation] = useState(''),
    [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [restore, setRestore] = useState(false),
    [unproven, setUnproven] = useState<Blob>()
  const adapter = p.ledger.adapter instanceof VaultAdapter ? p.ledger.adapter : undefined
  const installed = useSyncExternalStore(watchStandalone, standaloneMode)
  const backupRead = useRead(adapter ? 'backup' : undefined, adapter, () => adapter!.lastBackup())
  const lastBackup = backupRead.value
  const capacityRead = useRead(adapter && navigator.storage ? 'storage' : undefined, adapter, () =>
    navigator.storage.estimate(),
  )
  const capacity = capacityRead.value
  const [restorePhase, setRestorePhase] = useState('checking'),
    cancellation = useRef<AbortController | undefined>(undefined)
  const refresh = () => {
    backupRead.again()
    capacityRead.again()
  }
  const deviceRead = useRead(adapter ? 'device' : undefined, adapter, () => quickUnlockStatus())
  const device = deviceRead.value
  const refreshDevice = deviceRead.again
  const [deviceBusy, setDeviceBusy] = useState(false)
  const deviceCancel = useRef<AbortController | undefined>(undefined)
  const deviceLive = useRef(false)
  useEffect(() => {
    deviceLive.current = true
    const cancel = () => deviceCancel.current?.abort()
    const unsubscribe = adapter?.subscribe((locked) => {
      if (locked) {
        deviceLive.current = false
        cancel()
      } else refreshDevice()
    })
    window.addEventListener('pagehide', cancel)
    window.addEventListener('focus', refreshDevice)
    return () => {
      deviceLive.current = false
      cancel()
      unsubscribe?.()
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('focus', refreshDevice)
    }
  }, [adapter, refreshDevice])
  async function enableDevice(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!adapter || operation || deviceBusy || deviceCancel.current || !device?.available || device.enrolled) return
    const input = e.currentTarget.elements.namedItem(settingsField.confirmPassphrase)
    if (!(input instanceof HTMLInputElement)) return
    let passphrase = input.value
    input.value = ''
    const controller = new AbortController()
    deviceCancel.current = controller
    setDeviceBusy(true)
    setOperation('Waiting for device verification…')
    setStatus('')
    setError('')
    try {
      const enrollment = adapter.enableQuickUnlock(passphrase, controller.signal)
      passphrase = ''
      await enrollment
      if (deviceLive.current && !controller.signal.aborted) setStatus('Device unlock enabled for this browser.')
    } catch (e) {
      if (deviceLive.current)
        setError(
          controller.signal.aborted ? 'Device unlock cancelled. Use your passphrase or try again.' : deviceErrorText(e),
        )
    } finally {
      if (deviceCancel.current === controller) {
        deviceCancel.current = undefined
        if (deviceLive.current) {
          setOperation('')
          setDeviceBusy(false)
          refreshDevice()
        }
      }
    }
  }
  async function disableDevice() {
    if (!adapter || operation || deviceBusy || deviceCancel.current || !device?.enrolled) return
    if (
      !window.confirm(
        'Disable device unlock? Make sure you know your vault passphrase. You will need it to unlock this browser next time.',
      )
    )
      return
    setOperation('Removing local device unlock…')
    setError('')
    setStatus('')
    try {
      await adapter.disableQuickUnlock()
      if (deviceLive.current) setStatus('Device unlock disabled for this browser.')
    } catch (e) {
      if (deviceLive.current) setError(errorText(e))
    } finally {
      if (deviceLive.current) {
        setOperation('')
        refreshDevice()
      }
    }
  }
  async function backup() {
    if (!adapter || operation) return
    setOperation('Preparing encrypted backup…')
    setError('')
    setStatus('')
    setUnproven(undefined)
    try {
      const file = await adapter.backup(
        (n) => setOperation('Sealing ' + n + ' records…'),
        (phase) => {
          if (phase === 'checking') setOperation('Checking that this backup can be restored…')
        },
      )
      download(file, 'spendfolio-' + today() + '.spendfolio')
      refresh()
      setStatus(
        'Backup saved and checked. It can be restored with your passphrase. Keep it somewhere separate from this browser.',
      )
    } catch (e) {
      if (e instanceof BackupCheckError) {
        setUnproven(e.file)
        setError(
          'This backup would not restore, so it was not saved. ' +
            e.message.replace(/^Book integrity: /, '').replace(' Nothing was replaced.', '') +
            ' Your book on this device is unchanged.',
        )
      } else setError(errorText(e))
    } finally {
      setOperation('')
    }
  }
  async function restoreFrom(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (operation) return
    const f = submittedForm(e.currentTarget)
    let file: FormDataEntryValue | undefined, passphrase: string, replace: boolean
    try {
      file = sentValues(f, settingsField.backup)[0]
      passphrase = fieldText(f, settingsField.passphrase)
      replace = ticked(f, settingsField.replace)
    } catch (e) {
      setError(errorText(e))
      return
    }
    if (!(file instanceof File) || !file.size) return
    setError('')
    setOperation('Starting restore…')
    setRestorePhase('checking')
    cancellation.current = new AbortController()
    try {
      activate(
        await restoreVault(file, passphrase, replace, (n) => setOperation('Checked ' + n + ' records…'), {
          signal: cancellation.current.signal,
          onPhase: (phase) => {
            setRestorePhase(phase)
            setOperation(
              phase === 'rebuilding'
                ? 'Checking the full journal and rebuilding indexes…'
                : phase === 'activating'
                  ? 'Activating verified generation…'
                  : 'Checking archive…',
            )
          },
        }),
      )
    } catch (e) {
      setError(errorText(e))
      setOperation('')
    }
  }
  async function storage() {
    setError('')
    try {
      const info = await navigator.storage.estimate()
      capacityRead.again()
      const saved = await navigator.storage.persist()
      const size =
        typeof info.usage === 'number' ? (info.usage / 1024 / 1024).toFixed(1) + ' MiB used by this origin. ' : ''
      setStatus(
        size +
          (saved
            ? 'This browser granted persistent storage. Keep a backup anyway.'
            : 'Persistent storage was not granted. Keep an up-to-date encrypted backup.'),
      )
    } catch (e) {
      setError(errorText(e))
    }
  }
  async function reminders() {
    setStatus('')
    if (reminderState() === 'unsupported') {
      setStatus('This browser cannot show reminders. On an iPhone or iPad, add Spendfolio to the Home Screen first.')
      return
    }
    try {
      if ((await Notification.requestPermission()) !== 'granted') {
        setStatus('Reminders stay off. Renewals still appear under Coming up.')
        return
      }
      setStatus(
        (await remind('Reminders are on. A due subscription will look like this.', 'spendfolio-check'))
          ? 'A sample reminder was sent. If you did not see it, check this device’s notification settings.'
          : 'You allowed reminders, but this browser cannot show them. Renewals still appear under Coming up.',
      )
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <>
      <Section
        eyebrow="ON THIS DEVICE"
        title="Vault"
        description="Protect your book, control its appearance, and keep a recoverable copy."
      />
      {error && !restore && (
        <div className="notice error" role="alert">
          <p>{error}</p>
          {unproven && (
            <>
              <p>
                Delete or correct the entry behind it, then export again. You can still keep this file, but do not rely
                on it.
              </p>
              <button
                className="button small secondary"
                onClick={() => {
                  download(unproven, 'spendfolio-' + today() + '-not-restorable.spendfolio')
                  setUnproven(undefined)
                }}
              >
                Save the file anyway
              </button>
            </>
          )}
        </div>
      )}
      {status && (
        <p className="notice" role="status">
          {status}
        </p>
      )}
      <div className="overview-grid settings-grid">
        <Panel title="Privacy & backup" eyebrow="LOCAL VAULT">
          <p className="muted">
            No account, server sync or analytics. Financial records and receipts are encrypted in this browser. Clearing
            site data can remove your vault.
          </p>
          <div className="toolbar inline">
            <button className="button primary" disabled={!adapter || !!operation} onClick={backup}>
              <ArrowDownToLine size={17} /> Export encrypted backup
            </button>
            <button
              className="button secondary"
              disabled={!adapter || !!operation}
              onClick={() => {
                setError('')
                setRestore(true)
              }}
            >
              <ArrowUpFromLine size={17} /> Restore
            </button>
            <button className="button secondary" onClick={lock}>
              <LockKeyhole size={17} /> {adapter ? 'Lock vault' : 'Exit sample'}
            </button>
          </div>
          <p className="caption" role="status">
            {operation || 'Backups use your vault passphrase. Nobody can recover a lost passphrase.'}
          </p>
          {backupRead.error || backupRead.loading ? (
            <ReadNotice read={backupRead} />
          ) : (
            <p className="caption">
              {lastBackup
                ? 'Last backup prepared ' +
                  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(lastBackup),
                  )
                : 'No backup prepared in this vault yet.'}{' '}
              Keep an external copy and verify you can restore it.
            </p>
          )}
          {adapter && (
            <div className="separate">
              <h3>Device unlock</h3>
              <p className="caption">
                Optional quick unlock with fingerprint, face or device PIN, depending on your device. Your passphrase is
                still required to restore backups.
              </p>
              <p className="caption">
                The wrapped vault key stays in this browser and is not included in backups or synced by Spendfolio. Your
                device's passkey provider may sync the credential itself. Disabling removes this browser’s encrypted
                unlock key, not the provider’s credential.
              </p>
              {deviceRead.error || deviceRead.loading ? (
                <ReadNotice read={deviceRead} loading="Checking device unlock availability…" />
              ) : device?.enrolled ? (
                <>
                  <p className="caption">
                    {device.available
                      ? 'Device unlock enabled.'
                      : 'Device unlock is enrolled but not currently available. Use your passphrase.'}
                  </p>
                  <button className="button secondary" disabled={!!operation} onClick={disableDevice}>
                    Disable device unlock
                  </button>
                </>
              ) : device?.available ? (
                <form className="form-grid" onSubmit={enableDevice}>
                  <Field label="Confirm vault passphrase" wide>
                    <input
                      type="password"
                      name={settingsField.confirmPassphrase}
                      minLength={12}
                      maxLength={1024}
                      required
                      autoComplete="current-password"
                      disabled={deviceBusy}
                    />
                  </Field>
                  <button className="button secondary wide" type="submit" disabled={!!operation}>
                    Enable device unlock
                  </button>
                </form>
              ) : (
                <p className="caption">Device unlock is not available in this browser.</p>
              )}
              {deviceBusy && (
                <button type="button" className="button secondary" onClick={() => deviceCancel.current?.abort()}>
                  Cancel device unlock
                </button>
              )}
            </div>
          )}
        </Panel>
        <Panel title="Appearance & device" eyebrow="BROWSER CONTROLS">
          <fieldset className="appearance-setting">
            <legend>Appearance</legend>
            <div className="segmented" role="group" aria-label="Appearance mode">
              {appearanceModes.map((mode, i) => {
                const Icon = [Monitor, Sun, Moon][i]
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={appearance.mode === mode}
                    onClick={() => appearance.setMode(mode)}
                  >
                    <Icon size={16} />
                    {mode.charAt(0).toUpperCase() + mode.slice(1)}
                  </button>
                )
              })}
            </div>
            <p className="caption">System follows this device. This preference does not change your vault or backup.</p>
          </fieldset>
          <OfflineStatus />
          {!installed && (
            <p className="muted">To install it, use your browser’s Install app or Add to Home Screen menu.</p>
          )}
          <div className="toolbar inline">
            <button disabled={p.demo} className="button secondary" onClick={storage}>
              <Database size={16} /> Keep storage
            </button>
            <button className="button secondary" disabled={p.demo} onClick={reminders}>
              <Bell size={16} /> Allow reminders
            </button>
          </div>
          <ReadNotice read={capacityRead} />
          {capacity?.quota && capacity.usage !== undefined && (
            <p className="caption">
              Browser estimate: {(capacity.usage / 1024 / 1024).toFixed(1)} MiB used ·{' '}
              {((capacity.quota - capacity.usage) / 1024 / 1024).toFixed(0)} MiB available for this origin. Actual
              recovery needs room for the existing and staged vault.
            </p>
          )}
          <p className="caption">
            {p.demo
              ? 'Reminders work in your own book.'
              : p.remindersFailed
                ? 'This browser would not show the last reminder. Renewals still appear under Coming up.'
                : {
                    on: 'Reminders are allowed. They appear for the subscriptions you choose, while Spendfolio is open.',
                    off: 'Reminders are off. Once allowed, they appear for the subscriptions you choose, while Spendfolio is open.',
                    blocked: 'Reminders are blocked for Spendfolio in this browser’s settings.',
                    unsupported: installed
                      ? 'This browser cannot show reminders.'
                      : 'This browser cannot show reminders. On an iPhone or iPad, add Spendfolio to the Home Screen first.',
                  }[reminderState()]}{' '}
            It never records a payment automatically.
          </p>
        </Panel>
      </div>
      <StatementImportPreferences ledger={p.ledger} saved={p.saved} />
      <Panel
        className="separate"
        title="Ledger preferences"
        action={
          <button className="button secondary" onClick={() => p.open({ kind: 'catalog' })}>
            <Tags size={17} /> Edit categories &amp; suggestions
          </button>
        }
      >
        <div className="pill-list">
          {p.data.catalog.categories
            .filter((c) => !c.archived)
            .map((c) => (
              <Badge key={c.id}>{c.name}</Badge>
            ))}
        </div>
        <p className="caption">
          Personalize categories, merchant and tag suggestions. Entry details can be edited without changing any money
          movement.
        </p>
      </Panel>
      <Panel
        className="separate"
        title="Quick entry templates"
        action={
          <button className="button secondary" onClick={() => p.open({ kind: 'template' })}>
            <Plus size={17} /> New template
          </button>
        }
      >
        {p.data.templates.length ? (
          <ul className="simple-list">
            {p.data.templates.map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <small>{p.data.accounts.find((a) => a.id === t.account)?.name}</small>
                </div>
                <button className="button small secondary" onClick={() => p.open({ kind: 'template', id: t.id })}>
                  Edit
                </button>
                <button className="text-button" onClick={() => p.open({ kind: 'entry', template: t.id })}>
                  Use <ArrowRight size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No quick templates" description="Create a reusable entry for purchases you often repeat." />
        )}
      </Panel>
      {restore && (
        <Modal
          title="Restore encrypted backup"
          close={() => {
            if (!operation) setRestore(false)
          }}
        >
          <form className="entry-form" onSubmit={restoreFrom}>
            <p className="notice">
              A restore checks all encrypted records, reconstructs the journal and its indexes, and only then replaces
              the active vault. Export the current vault first if you want to keep it.
            </p>
            <div className="form-grid">
              <Field label="Backup file" wide>
                <input type="file" name={settingsField.backup} accept=".spendfolio" required />
              </Field>
              <Field label="Backup passphrase" wide>
                <input type="password" name={settingsField.passphrase} required minLength={12} />
              </Field>
              <label className="check wide">
                <input type="checkbox" name={settingsField.replace} required /> Replace the current vault after
                verification
              </label>
            </div>
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-foot">
              <p role="status">{operation || 'Validated before changes'}</p>
              {operation && restorePhase !== 'activating' && (
                <button type="button" className="button secondary" onClick={() => cancellation.current?.abort()}>
                  Cancel recovery
                </button>
              )}
              <button className="button primary" disabled={!!operation}>
                Verify &amp; restore
              </button>
            </div>
          </form>
        </Modal>
      )}
      <p className="caption bottom-cap">Local edition 1.0 · INR paise · {dateName(p.day, true)}</p>
    </>
  )
}
