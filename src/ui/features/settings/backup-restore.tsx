import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, LockKeyhole } from 'lucide-react'
import { today } from '../../../domain/core/math'
import { BackupCheckError, restoreVault, VaultAdapter } from '../../../data/core/vault'
import { Button } from '../../shared/components/button'
import { Modal } from '../../shared/components/dialog'
import { FileInput, PasswordInput, Tick } from '../../shared/components/inputs'
import { Field } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import { download } from '../../shared/device/download'
import { errorText } from '../../shared/core/errors'
import { fieldText, sentValue, submittedForm, ticked } from '../../shared/forms/form-data'
import type { ReadStatus } from '../../shared/core/types'
import { settingsField } from './field-contract'
import type { VaultOperation } from './use-vault-operation'

export function useBackupRestore({
  adapter,
  vaultOperation: { operation, setOperation, error, setError, setStatus },
  activate,
  backedUp,
}: {
  adapter: VaultAdapter | undefined
  vaultOperation: VaultOperation
  activate: (adapter: VaultAdapter) => void
  backedUp: () => void
}) {
  const [restore, setRestore] = useState(false),
    [refused, setRefused] = useState<{ file: Blob; reason: string }>()
  const [prepared, setPrepared] = useState<{ file: Blob; filename: string }>()
  const [restorePhase, setRestorePhase] = useState('checking'),
    cancellation = useRef<AbortController | undefined>(undefined)
  // Locking or leaving Settings cancels a pending restore and suppresses a late backup download.
  useEffect(() => () => cancellation.current?.abort(), [])
  function downloadPrepared(archive: { file: Blob; filename: string }) {
    setError('')
    try {
      download(archive.file, archive.filename)
      setStatus('Verified encrypted backup. Check your downloads for the file, then keep a copy outside this browser.')
    } catch {
      setStatus('')
      setError('The backup was verified, but the download could not start. Try Download backup again.')
    }
  }
  async function backup() {
    if (!adapter || operation) return
    setOperation('Preparing encrypted backup…')
    setError('')
    setStatus('')
    setRefused(undefined)
    setPrepared(undefined)
    const request = new AbortController()
    cancellation.current = request
    try {
      const file = await adapter.backup(
        (n) => {
          if (!request.signal.aborted) setOperation('Sealing ' + n + ' records…')
        },
        (phase) => {
          if (!request.signal.aborted && phase === 'checking')
            setOperation('Checking that this backup can be restored…')
        },
      )
      if (request.signal.aborted) return
      // Retain only the sealed blob on this screen, never the passphrase or clear records.
      const archive = { file, filename: 'spendfolio-' + today() + '.spendfolio' }
      setPrepared(archive)
      backedUp()
      downloadPrepared(archive)
    } catch (e) {
      if (request.signal.aborted) return
      if (e instanceof BackupCheckError) {
        const reason =
          'This backup would not restore, so no download was requested. ' +
          e.message.replace(/^Book integrity: /, '').replace(' Nothing was replaced.', '') +
          ' Your book on this device is unchanged.'
        setRefused({ file: e.file, reason })
        setError(reason)
      } else setError(errorText(e))
    } finally {
      if (cancellation.current === request) cancellation.current = undefined
      if (!request.signal.aborted) setOperation('')
    }
  }
  async function restoreFrom(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (operation) return
    const f = submittedForm(e.currentTarget)
    let file: FormDataEntryValue | undefined, passphrase: string, replace: boolean
    try {
      file = sentValue(f, settingsField.backup)
      passphrase = fieldText(f, settingsField.passphrase)
      replace = ticked(f, settingsField.replace)
    } catch (e) {
      setError(errorText(e))
      return
    }
    if (!(file instanceof File) || !file.size) {
      setError('Choose a Spendfolio backup file.')
      return
    }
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
  return {
    restore,
    openRestore: () => {
      setError('')
      setRestore(true)
    },
    closeRestore: () => {
      if (!operation) setRestore(false)
    },
    // The refused file is offered only beside its own reason, not beside a later error.
    unproven: refused?.reason === error ? refused.file : undefined,
    forgetUnproven: () => setRefused(undefined),
    restorePhase,
    backup,
    downloadAgain: prepared && (() => downloadPrepared(prepared)),
    restoreFrom,
    cancelRestore: () => cancellation.current?.abort(),
  }
}

export function BackupActions({
  hasVault,
  operation,
  backupRead,
  backup,
  downloadAgain,
  openRestore,
  lock,
}: {
  hasVault: boolean
  operation: string
  backupRead: ReadStatus & { value: string | undefined }
  backup: () => Promise<void>
  downloadAgain?: () => void
  openRestore: () => void
  lock: () => void
}) {
  const lastBackup = backupRead.value
  return (
    <>
      <div className="toolbar inline">
        <Button tone="primary" disabled={!hasVault || !!operation} onClick={backup}>
          <ArrowDownToLine size={17} /> Export encrypted backup
        </Button>
        {hasVault && downloadAgain && (
          <Button disabled={!!operation} onClick={downloadAgain}>
            Download backup again
          </Button>
        )}
        <Button disabled={!hasVault || !!operation} onClick={openRestore}>
          <ArrowUpFromLine size={17} /> Restore
        </Button>
        <Button onClick={lock}>
          <LockKeyhole size={17} /> {hasVault ? 'Lock vault' : 'Exit sample'}
        </Button>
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
              new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastBackup))
            : 'No backup prepared in this vault yet.'}{' '}
          Keep an external copy and verify you can restore it.
        </p>
      )}
    </>
  )
}

export function RestoreDialog({
  operation,
  error,
  restorePhase,
  close,
  restoreFrom,
  cancel,
}: {
  operation: string
  error: string
  restorePhase: string
  close: () => void
  restoreFrom: (event: FormEvent<HTMLFormElement>) => Promise<void>
  cancel: () => void
}) {
  return (
    <Modal title="Restore encrypted backup" close={close}>
      <form className="entry-form" onSubmit={restoreFrom}>
        <p className="notice">
          A restore checks all encrypted records, reconstructs the journal and its indexes, and only then replaces the
          active vault. Export the current vault first if you want to keep it.
        </p>
        <div className="form-grid">
          <Field label="Backup file" wide>
            <FileInput name={settingsField.backup} accept=".spendfolio" required />
          </Field>
          <Field label="Backup passphrase" wide>
            <PasswordInput name={settingsField.passphrase} required minLength={12} />
          </Field>
          <Tick wide name={settingsField.replace} required>
            Replace the current vault after verification
          </Tick>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          <p role="status">{operation || 'Validated before changes'}</p>
          {operation && restorePhase !== 'activating' && <Button onClick={cancel}>Cancel recovery</Button>}
          <Button type="submit" tone="primary" disabled={!!operation}>
            Verify &amp; restore
          </Button>
        </div>
      </form>
    </Modal>
  )
}
