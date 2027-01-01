import { statementField } from '../field-contract'
import { asks, fieldText, submittedForm } from '../../../shared/forms/form-data'
import { useLeaveWarning } from '../../../shared/forms/leave-warning'
import { DiscardDraft } from '../../../shared/components/discard-dialog'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { FileText, LockKeyhole } from 'lucide-react'
import { newId, today } from '../../../../domain/core/math'
import { assessStatementImport, MAX_IMPORT_BYTES } from '../../../../domain/statements/statement-import'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { readStatementFile, StatementPdfError } from '../../../../data/statements/statement-pdf/protocol'
import type { ReadProgress, StatementPdfCode } from '../../../../data/statements/statement-pdf/protocol'
import { Field } from '../../../shared/components/panels'
import { errorText } from '../../../shared/core/errors'
import { Modal } from '../../../shared/components/dialog'
import type { ScreenProps } from '../../../shared/core/types'
import { defaultStatementPreferences } from '../../../../domain/statements/statement-validation'
import type { StatementPreferences } from '../../../../domain/statements/statement-validation'
import { ImportReview } from './import-review'
import type { ReadPreview } from './import-review'
import { reuseStatement, stageStatement } from '../commands/staging'
import { Button } from '../../../shared/components/button'
import { FileInput, PasswordInput, Tick } from '../../../shared/components/inputs'

const errors: Record<StatementPdfCode, string> = {
  password: 'This issuer PDF needs a password. Enter it to open the file on this device.',
  'wrong-password': 'That password did not open this PDF. Try the issuer’s password again.',
  'invalid-file': 'This file is not a readable PDF. Download the original statement from your issuer and try again.',
  'too-big': 'This PDF exceeds the 24 MB limit.',
  'too-many-pages': 'This PDF exceeds the 36-page on-device limit.',
  'too-many-rows': 'This statement exceeds the 1,500-row on-device limit.',
  limit:
    'This PDF is too complex to process safely on this device. Try a smaller statement or enter its figures manually.',
  engine:
    'The local reader could not read this file. If the app is still preparing offline files, wait until it is ready and try again.',
  unsupported: 'This statement layout was not recognised. Try the original issuer PDF or add the bill manually.',
  'no-rows':
    'No dated transactions with a readable amount and direction were found. Tick “Read pages as scans” and read it again, or record verified entries manually.',
  cancelled: 'Import cancelled. Nothing was saved.',
}
const checksText = (p: ReadProgress) =>
  p.phase === 'opening'
    ? 'Opening PDF on this device…'
    : p.phase === 'checking'
      ? 'Checking statement figures…'
      : p.phase === 'recognizer'
        ? 'Starting the offline text reader…'
        : (p.phase === 'scan' ? 'Scanning page ' : 'Reading page ') + p.page + ' of ' + p.pages + '…'
const nice = (p: unknown) =>
  p instanceof StatementPdfError ? errors[p.code] : 'Could not read this PDF on this device. Nothing was saved.'
export function ImportDialog({
  accounts,
  ledger,
  card,
  cardName,
  close,
  stored,
}: {
  accounts: ScreenProps['data']['accounts']
  ledger: ScreenProps['ledger']
  card: string
  cardName: string
  close: () => void
  stored: (item: StatementImport, notice: string) => void
}) {
  const [file, setFile] = useState<File>(),
    [scan, setScan] = useState(false),
    [problem, setProblem] = useState('')
  const [password, setPassword] = useState(false),
    [progress, setProgress] = useState<ReadProgress>(),
    [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<ReadPreview>()
  const [reviewed, setReviewed] = useState(false),
    [rounding, setRounding] = useState(false),
    [otherNumber, setOtherNumber] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false),
    [passwordEntered, setPasswordEntered] = useState(false)
  const live = useRef<AbortController | undefined>(undefined),
    saveRequest = useRef(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const hasDraft = Boolean(preview || progress || passwordEntered)
  const effective = preview && assessStatementImport(preview.data)
  const ending = preview?.cardEnding,
    chosen = accounts.find((a) => a.id === card)?.lastFour
  const mismatch = Boolean(ending && chosen && !chosen.endsWith(ending))
  const likely = mismatch
    ? accounts.filter((a) => a.kind === 'card' && !a.archived && a.id !== card && a.lastFour?.endsWith(ending!))
    : []
  useEffect(
    () => () => {
      live.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (password) passwordInput.current?.focus()
  }, [password])
  useLeaveWarning(() => hasDraft)
  function reset() {
    live.current?.abort()
    live.current = undefined
    setPreview(undefined)
    setProgress(undefined)
    setProblem('')
    setPassword(false)
    setPasswordEntered(false)
    setReviewState()
    if (passwordInput.current) passwordInput.current.value = ''
  }
  function cancelRead() {
    reset()
    setProblem(errors.cancelled)
  }
  function dismiss() {
    if (saveRequest.current) return
    if (hasDraft || live.current) {
      setConfirmDiscard(true)
      return
    }
    close()
  }
  function discardDraft() {
    if (saveRequest.current) return
    live.current?.abort()
    close()
  }
  async function read(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!file || live.current || saveRequest.current) return
    let phrase: string
    try {
      // The password box is drawn only once a PDF has asked for one.
      const f = submittedForm(e.currentTarget)
      phrase = asks(f, statementField.password, password) ? fieldText(f, statementField.password) : ''
    } catch (err) {
      setProblem(errorText(err))
      return
    }
    if (passwordInput.current) passwordInput.current.value = ''
    setPasswordEntered(false)
    const controller = new AbortController()
    live.current = controller
    const { signal } = controller
    setProblem('')
    setPassword(false)
    setProgress({ phase: 'opening' })
    setReviewState()
    try {
      const { bytes, sourceHash } = await readStatementFile(file, signal)
      const existing = await ledger.statementPlacement(sourceHash)
      if (signal.aborted || live.current !== controller) return
      if (existing) {
        if (existing.discarded) {
          // Its figures are saved, but not its card number. Read that again.
          const { readCardEnding } = await import('../../../../data/statements/statement-pdf/pdf'),
            cardEnding = await readCardEnding(bytes, phrase, signal)
          if (signal.aborted || live.current !== controller) return
          setPreview({ data: existing.data, cardEnding, sourceHash, previous: existing })
          setFile(undefined)
        } else if (existing.card === card) stored(existing, 'This PDF is already saved. Opened its existing review.')
        else setProblem('This exact PDF is already saved under a different card. It cannot be saved twice.')
        return
      }
      const { decodeStatementPdf } = await import('../../../../data/statements/statement-pdf/pdf')
      if (signal.aborted || live.current !== controller) return
      const { data, cardEnding } = await decodeStatementPdf(bytes, phrase, {
        signal,
        forceScan: scan,
        progress: (v) => {
          if (live.current === controller) setProgress(v)
        },
      })
      if (live.current === controller && !signal.aborted) {
        setPreview({ data, cardEnding, sourceHash })
        setFile(undefined)
      }
    } catch (err) {
      if (live.current !== controller || signal.aborted) return
      setProblem(nice(err))
      setPassword(err instanceof StatementPdfError && (err.code === 'password' || err.code === 'wrong-password'))
    } finally {
      if (live.current === controller) {
        live.current = undefined
        setProgress(undefined)
      }
    }
  }
  function setReviewState() {
    setReviewed(false)
    setRounding(false)
    setOtherNumber(false)
  }
  async function save() {
    if (!preview || !reviewed || (mismatch && !otherNumber) || saveRequest.current) return
    const day = today(),
      issuerRounding = rounding ? effective?.roundingCandidate : undefined
    saveRequest.current = true
    setSaving(true)
    setProblem('')
    try {
      const prefs =
        (await ledger.document<StatementPreferences>('statement-preferences')) ?? defaultStatementPreferences
      const defaultTime = prefs.missingTime
      const staging = { day, card, defaultTime, issuerRounding }
      if (preview.previous) {
        const { command, item } = reuseStatement(preview.previous, { id: newId(), ...staging })
        await ledger.command(command)
        stored(item, 'PDF reused in a fresh review. No transactions or balances changed.')
      } else {
        const { command, item } = stageStatement(preview, { id: newId(), ...staging })
        await ledger.command(command)
        stored(item, 'Statement saved. Your entries and balances have not changed.')
      }
    } catch (err) {
      setProblem(errorText(err))
    } finally {
      setSaving(false)
      saveRequest.current = false
    }
  }
  return (
    <>
      <Modal
        title={preview ? 'Review statement PDF' : 'Import credit card PDF'}
        close={dismiss}
        className="statement-import-dialog"
      >
        <div className="entry-form">
          <p className="notice">
            <LockKeyhole size={14} />{' '}
            <span>
              <strong>{cardName}</strong>. The statement is read and saved on this device. The PDF and its password are
              not saved.
            </span>
          </p>
          {!preview ? (
            <form autoComplete="off" className="form-grid" onSubmit={read} noValidate>
              <Field label="Credit card statement PDF" wide>
                <FileInput
                  accept="application/pdf,.pdf"
                  disabled={Boolean(progress)}
                  onChange={(e) => {
                    reset()
                    setFile(e.currentTarget.files?.[0])
                  }}
                />
              </Field>
              <p className="caption wide">
                HDFC, SBI Card, Scapia / Federal Bank, Slice and supported INR layouts. Up to{' '}
                {MAX_IMPORT_BYTES / (1024 * 1024)} MB and 36 pages.
              </p>
              {password && (
                <Field label="PDF password" wide>
                  <PasswordInput
                    ref={passwordInput}
                    name={statementField.password}
                    autoComplete="off"
                    onChange={(event) => setPasswordEntered(Boolean(event.currentTarget.value))}
                    maxLength={1024}
                    required
                    placeholder="Enter the issuer PDF password"
                  />
                </Field>
              )}
              <Tick wide checked={scan} disabled={Boolean(progress)} onChange={(e) => setScan(e.target.checked)}>
                Read pages as scans instead of using embedded text
              </Tick>
              {problem && (
                <p className="notice error wide" role="alert">
                  {problem}
                </p>
              )}
              {progress && (
                <p className="notice wide" role="status">
                  {checksText(progress)}
                </p>
              )}
              <div className="form-actions wide">
                {progress ? (
                  <Button onClick={cancelRead}>Cancel reading</Button>
                ) : (
                  <>
                    <Button onClick={dismiss}>Close</Button>
                    <Button type="submit" tone="primary" disabled={!file}>
                      <FileText size={16} />
                      {password ? 'Open with password' : 'Read PDF'}
                    </Button>
                  </>
                )}
              </div>
            </form>
          ) : (
            <ImportReview
              preview={preview}
              accounts={accounts}
              cardName={cardName}
              ending={ending}
              chosen={chosen}
              mismatch={mismatch}
              likely={likely}
              roundingCandidate={effective?.roundingCandidate}
              rounding={rounding}
              setRounding={setRounding}
              otherNumber={otherNumber}
              setOtherNumber={setOtherNumber}
              reviewed={reviewed}
              setReviewed={setReviewed}
              saving={saving}
              problem={problem}
              reset={reset}
              save={save}
            />
          )}
        </div>
      </Modal>
      {confirmDiscard && <DiscardDraft keep={() => setConfirmDiscard(false)} discard={discardDraft} />}
    </>
  )
}
