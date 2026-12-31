import { useRead } from '../../shared/components/reading'
import { useSyncExternalStore } from 'react'
import { dateName, today } from '../../../domain/core/math'
import { VaultAdapter } from '../../../data/core/vault'
import { Panel, Section } from '../../shared/components/panels'
import { download } from '../../shared/device/download'
import { StatementImportPreferences } from '../statements/import/statement-settings'
import { useAppearance } from '../../shared/device/appearance'
import { standaloneMode, watchStandalone } from '../../shared/device/offline'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'
import { BackupActions, RestoreDialog, useBackupRestore } from './backup-restore'
import { BookPreferences } from './book-preferences'
import { DeviceSettings } from './device-settings'
import { DeviceUnlock, useDeviceUnlock } from './device-unlock'
import { useVaultOperation } from './use-vault-operation'

export function Settings({
  ledger,
  day,
  demo,
  data,
  remindersFailed,
  open,
  saved,
  lock,
  activate,
  appearance,
}: Pick<ScreenProps, 'ledger' | 'day' | 'demo' | 'remindersFailed' | 'open' | 'saved'> & {
  data: Pick<ScreenProps['data'], 'accounts' | 'catalog' | 'templates'>
  lock: () => void
  activate: (a: VaultAdapter) => void
  appearance: ReturnType<typeof useAppearance>
}) {
  const vaultOperation = useVaultOperation()
  const { operation, error, status, setError, setStatus } = vaultOperation
  const adapter = ledger.adapter instanceof VaultAdapter ? ledger.adapter : undefined
  const installed = useSyncExternalStore(watchStandalone, standaloneMode)
  const backupRead = useRead(adapter ? 'backup' : undefined, adapter, () => adapter!.lastBackup())
  const capacityRead = useRead(adapter && navigator.storage ? 'storage' : undefined, adapter, () =>
    navigator.storage.estimate(),
  )
  const {
    restore,
    openRestore,
    closeRestore,
    unproven,
    forgetUnproven,
    restorePhase,
    backup,
    downloadAgain,
    restoreFrom,
    cancelRestore,
  } = useBackupRestore({
    adapter,
    vaultOperation,
    activate,
    backedUp: () => {
      backupRead.again()
      capacityRead.again()
    },
  })
  const { deviceRead, deviceBusy, enableDevice, disableDevice, cancelDevice } = useDeviceUnlock(adapter, vaultOperation)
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
              <Button
                size="compact"
                onClick={() => {
                  download(unproven, 'spendfolio-' + today() + '-not-restorable.spendfolio')
                  forgetUnproven()
                }}
              >
                Download unverified file
              </Button>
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
          <BackupActions
            hasVault={!!adapter}
            operation={operation}
            backupRead={backupRead}
            backup={backup}
            downloadAgain={downloadAgain}
            openRestore={openRestore}
            lock={lock}
          />
          {adapter && (
            <DeviceUnlock
              deviceRead={deviceRead}
              deviceBusy={deviceBusy}
              operation={operation}
              enableDevice={enableDevice}
              disableDevice={disableDevice}
              cancelDevice={cancelDevice}
            />
          )}
        </Panel>
        <DeviceSettings
          appearance={appearance}
          installed={installed}
          demo={demo}
          remindersFailed={remindersFailed}
          capacityRead={capacityRead}
          setStatus={setStatus}
          setError={setError}
        />
      </div>
      <StatementImportPreferences ledger={ledger} saved={saved} />
      <BookPreferences
        categories={data.catalog.categories}
        templates={data.templates}
        accounts={data.accounts}
        open={open}
      />
      {restore && (
        <RestoreDialog
          operation={operation}
          error={error}
          restorePhase={restorePhase}
          close={closeRestore}
          restoreFrom={restoreFrom}
          cancel={cancelRestore}
        />
      )}
      <p className="caption bottom-cap">Local edition 1.0 · INR paise · {dateName(day, true)}</p>
    </>
  )
}
