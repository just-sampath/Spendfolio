import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { quickUnlockStatus, VaultAdapter } from '../../../data/core/vault'
import { Field } from '../../shared/components/panels'
import { Button } from '../../shared/components/button'
import { PasswordInput } from '../../shared/components/inputs'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { deviceCancelledText, deviceErrorText } from '../../shared/device/device-unlock-text'
import { errorText } from '../../shared/core/errors'
import type { ReadStatus } from '../../shared/core/types'
import { settingsField } from './field-contract'
import type { VaultOperation } from './use-vault-operation'

export function useDeviceUnlock(
  adapter: VaultAdapter | undefined,
  { operation, setOperation, setError, setStatus }: VaultOperation,
) {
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
      if (deviceLive.current) setError(controller.signal.aborted ? deviceCancelledText : deviceErrorText(e))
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
  return {
    deviceRead,
    deviceBusy,
    enableDevice,
    disableDevice,
    cancelDevice: () => deviceCancel.current?.abort(),
  }
}

export function DeviceUnlock({
  deviceRead,
  deviceBusy,
  operation,
  enableDevice,
  disableDevice,
  cancelDevice,
}: {
  deviceRead: ReadStatus & { value: Awaited<ReturnType<typeof quickUnlockStatus>> | undefined }
  deviceBusy: boolean
  operation: string
  enableDevice: (event: FormEvent<HTMLFormElement>) => Promise<void>
  disableDevice: () => Promise<void>
  cancelDevice: () => void
}) {
  const device = deviceRead.value
  return (
    <div className="separate">
      <h3>Device unlock</h3>
      <p className="caption">
        Optional quick unlock with fingerprint, face or device PIN, depending on your device. Your passphrase is still
        required to restore backups.
      </p>
      <p className="caption">
        The wrapped vault key stays in this browser and is not included in backups or synced by Spendfolio. Your
        device's passkey provider may sync the credential itself. Disabling removes this browser’s encrypted unlock key,
        not the provider’s credential.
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
          <Button disabled={!!operation} onClick={disableDevice}>
            Disable device unlock
          </Button>
        </>
      ) : device?.available ? (
        <form className="form-grid" onSubmit={enableDevice}>
          <Field label="Confirm vault passphrase" wide>
            <PasswordInput
              name={settingsField.confirmPassphrase}
              minLength={12}
              maxLength={1024}
              required
              autoComplete="current-password"
              disabled={deviceBusy}
            />
          </Field>
          <Button className="wide" type="submit" disabled={!!operation}>
            Enable device unlock
          </Button>
        </form>
      ) : (
        <p className="caption">Device unlock is not available in this browser.</p>
      )}
      {deviceBusy && <Button onClick={cancelDevice}>Cancel device unlock</Button>}
    </div>
  )
}
