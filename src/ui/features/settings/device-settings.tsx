import { useSyncExternalStore } from 'react'
import { Bell, Database, Monitor, Moon, Sun } from 'lucide-react'
import { appearanceModes, useAppearance } from '../../shared/device/appearance'
import { Button } from '../../shared/components/button'
import { Badge, Panel } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import { errorText } from '../../shared/core/errors'
import { offlineState, startOffline, watchOffline } from '../../shared/device/offline'
import type { OfflineState } from '../../shared/device/offline'
import { remind, reminderState } from '../../shared/device/reminders'
import type { ReadStatus } from '../../shared/core/types'
import type { VaultOperation } from './use-vault-operation'

const offlineText: Record<OfflineState, string> = {
  checking: 'Saving the app for offline use…',
  ready: 'Works offline. Required app files are saved on this device.',
  missing: 'Not ready for offline use. Some app files are missing or could not be verified.',
  failed: 'Not ready for offline use. The app files could not be saved.',
  unsupported: 'This browser cannot keep the app for offline use.',
  off: 'Offline use is only set up in the published app.',
}
const estimatedMB = (bytes: number) => (bytes / 1_000_000).toFixed(1)
function OfflineStatus() {
  const state = useSyncExternalStore(watchOffline, offlineState)
  return (
    <div className="device-status">
      <p className="caption" role="status">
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
        <Button size="compact" onClick={() => startOffline(true)}>
          Try again
        </Button>
      )}
    </div>
  )
}
export function DeviceSettings({
  appearance,
  installed,
  demo,
  remindersFailed,
  capacityRead,
  setStatus,
  setError,
}: {
  appearance: ReturnType<typeof useAppearance>
  installed: boolean
  demo: boolean
  remindersFailed: boolean
  capacityRead: ReadStatus & { value: StorageEstimate | undefined }
  setStatus: VaultOperation['setStatus']
  setError: VaultOperation['setError']
}) {
  const capacity = capacityRead.value
  async function storage() {
    setError('')
    try {
      const info = await navigator.storage.estimate()
      capacityRead.again()
      const saved = await navigator.storage.persist()
      const size =
        typeof info.usage === 'number'
          ? 'About ' + estimatedMB(info.usage) + ' MB used by Spendfolio in this browser. '
          : ''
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
    <Panel title="Appearance & device">
      <fieldset className="appearance-setting">
        <legend>Appearance</legend>
        <div className="segmented" role="group" aria-label="Appearance mode">
          {appearanceModes.map((mode, i) => {
            const Icon = [Monitor, Sun, Moon][i]
            return (
              <Button
                tone="bare"
                key={mode}
                aria-pressed={appearance.mode === mode}
                onClick={() => appearance.setMode(mode)}
              >
                <Icon size={16} />
                {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </Button>
            )
          })}
        </div>
        <p className="caption">System follows this device. This preference does not change your vault or backup.</p>
      </fieldset>
      <OfflineStatus />
      {!installed && (
        <p className="muted">To install Spendfolio, use your browser’s Install app or Add to Home Screen menu.</p>
      )}
      <div className="toolbar inline">
        <Button disabled={demo} onClick={storage}>
          <Database size={16} /> Keep storage
        </Button>
        <Button disabled={demo} onClick={reminders}>
          <Bell size={16} /> Allow reminders
        </Button>
      </div>
      <ReadNotice read={capacityRead} />
      {capacity?.quota && capacity.usage !== undefined && (
        <p className="caption">
          About {estimatedMB(capacity.usage)} MB used by Spendfolio in this browser. The browser estimates{' '}
          {estimatedMB(Math.max(0, capacity.quota - capacity.usage))} MB available to Spendfolio. Restoring a backup
          needs room for both the current and restored book.
        </p>
      )}
      <p className="caption">
        {demo
          ? 'Reminders work in your own book.'
          : remindersFailed
            ? 'This browser would not show the last reminder. Renewals still appear under Coming up.'
            : {
                on: 'Reminders are allowed. They appear for the subscriptions you choose, while Spendfolio is open.',
                off: 'Reminders are off. Once allowed, they appear for the subscriptions you choose, while Spendfolio is open.',
                blocked: 'Reminders are blocked for Spendfolio in this browser’s settings.',
                unsupported: installed
                  ? 'This browser cannot show reminders.'
                  : 'This browser cannot show reminders. On an iPhone or iPad, add Spendfolio to the Home Screen first.',
              }[reminderState()]}{' '}
        Reminders never record a payment.
      </p>
    </Panel>
  )
}
