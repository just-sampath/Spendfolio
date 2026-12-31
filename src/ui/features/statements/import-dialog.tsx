import { statementField } from './field-contract'
import { asks, fieldText, submittedForm } from '../../shared/form-data'
import { useLeaveWarning } from '../../shared/leave-warning'
import { DiscardDraft } from '../../shared/components/discard-dialog'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { FileCheck2, FileText, LockKeyhole } from 'lucide-react'
import { fmt, newId, today } from '../../../domain/math'
import {
  assessStatementImport,
  MAX_IMPORT_BYTES,
  reactivateStatementImport,
  statementImportId,
} from '../../../domain/statement-import'
import type { ParsedStatement, StatementImport } from '../../../domain/statement-import'
import { readStatementFile, StatementPdfError } from '../../../data/statement-pdf/protocol'
import type { ReadProgress, StatementPdfCode } from '../../../data/statement-pdf/protocol'
import { Field } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/types'
import { defaultStatementPreferences } from '../../../domain/statement-validation'
import type { StatementPreferences } from '../../../domain/statement-validation'
import { StatementEvidence } from './statement-evidence'

const errors: Record<StatementPdfCode, string> = {
  password: 'This issuer PDF needs a password. Enter it to open the file on this device.',
  'wrong-password': 'That password did not open this PDF. Try the issuer’s password again.',
  'invalid-file': 'This file is not a readable PDF. Download the original statement from your issuer and try again.',
  'too-big': 'This PDF exceeds the 24 MiB on-device limit.',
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
const signed = (paise: number) => (paise > 0 ? '+' + fmt(paise) : fmt(paise))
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
  const [preview, setPreview] = useState<{
    data: ParsedStatement
    cardEnding?: string
    sourceHash: string
    previous?: StatementImport
  }>()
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
    const f = submittedForm(e.currentTarget)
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
      // The password box is drawn only once a PDF has asked for one.
      const phrase = asks(f, statementField.password, password) ? fieldText(f, statementField.password) : ''
      const { bytes, sourceHash } = await readStatementFile(file, signal)
      const existing = await ledger.statementPlacement(sourceHash)
      if (signal.aborted || live.current !== controller) return
      if (existing) {
        if (existing.discarded) {
          // Its figures are saved, but not its card number. Read that again.
          const { readCardEnding } = await import('../../../data/statement-pdf/pdf'),
            cardEnding = await readCardEnding(bytes, phrase, signal)
          if (signal.aborted || live.current !== controller) return
          setPreview({ data: existing.data, cardEnding, sourceHash, previous: existing })
          setFile(undefined)
        } else if (existing.card === card) stored(existing, 'This PDF is already saved. Opened its existing review.')
        else setProblem('This exact PDF is already saved under a different card. It cannot be saved twice.')
        return
      }
      const { decodeStatementPdf } = await import('../../../data/statement-pdf/pdf')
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
      if (preview.previous) {
        const c = {
          type: 'statement-import-reactivate' as const,
          id: newId(),
          day,
          label: 'Reuse discarded credit card PDF',
          previous: preview.previous.id,
          card,
          defaultTime,
          ...(issuerRounding === undefined ? {} : { issuerRounding }),
        }
        const item = reactivateStatementImport(preview.previous, c)
        await ledger.command(c)
        stored(item, 'PDF reused in a fresh review. No transactions or balances changed.')
      } else {
        const item: StatementImport = {
          type: 'statement-import',
          id: statementImportId(preview.sourceHash),
          card,
          sourceHash: preview.sourceHash,
          stagedOn: day,
          data: preview.data,
          reviewed: { defaultTime, ...(issuerRounding === undefined ? {} : { issuerRounding }) },
        }
        await ledger.command({
          type: 'statement-import',
          id: newId(),
          day,
          label: 'Staged credit card PDF',
          staged: item,
        })
        stored(item, 'Statement saved for review. No transactions posted.')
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
              <strong>{cardName}</strong> · Read and save locally. The PDF and its password are not saved.
            </span>
          </p>
          {!preview ? (
            <form autoComplete="off" className="form-grid" onSubmit={read} noValidate>
              <Field label="Credit card statement PDF" wide>
                <input
                  type="file"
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
                {MAX_IMPORT_BYTES / (1024 * 1024)} MiB and 36 pages.
              </p>
              {password && (
                <Field label="PDF password" wide>
                  <input
                    ref={passwordInput}
                    type="password"
                    name={statementField.password}
                    autoComplete="off"
                    onChange={(event) => setPasswordEntered(Boolean(event.currentTarget.value))}
                    maxLength={1024}
                    required
                    placeholder="Enter the issuer PDF password"
                  />
                </Field>
              )}
              <label className="check wide">
                <input
                  type="checkbox"
                  checked={scan}
                  disabled={Boolean(progress)}
                  onChange={(e) => setScan(e.target.checked)}
                />{' '}
                Read pages as scans instead of using embedded text
              </label>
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
                  <button type="button" className="button secondary" onClick={cancelRead}>
                    Cancel reading
                  </button>
                ) : (
                  <>
                    <button type="button" className="button secondary" onClick={dismiss}>
                      Close
                    </button>
                    <button type="submit" className="button primary" disabled={!file}>
                      <FileText size={16} />
                      {password ? 'Open with password' : 'Read PDF'}
                    </button>
                  </>
                )}
              </div>
            </form>
          ) : (
            <>
              {preview.previous && (
                <p className="notice">
                  This is the same PDF previously discarded on{' '}
                  {accounts.find((a) => a.id === preview.previous!.card)?.name ?? 'the earlier card'}. Reuse its saved
                  figures on <strong>{cardName}</strong> in a fresh review. The earlier placement and dates stay in
                  history. No money will move.
                </p>
              )}
              {mismatch ? (
                <div className="notice error" role="alert">
                  <strong>This statement may belong to another card.</strong> It is printed for a card ending {ending},
                  and {cardName} ends {chosen}.
                  {likely.length === 1 &&
                    ' ' +
                      likely[0].name +
                      ' ends ' +
                      likely[0].lastFour +
                      '. Close this and import the PDF from that card.'}
                </div>
              ) : !ending && preview.previous && chosen ? (
                <p className="caption">
                  The card number could not be read again from this PDF, so it was not compared with {cardName}. Check
                  it yourself.
                </p>
              ) : (
                ending &&
                !chosen && (
                  <p className="caption">
                    This statement is printed for a card ending {ending}. Add the last four digits to {cardName} and the
                    app will compare them next time.
                  </p>
                )
              )}
              <StatementEvidence data={preview.data} />
              {effective?.roundingCandidate !== undefined && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={rounding}
                    onChange={(e) => setRounding(e.target.checked)}
                    disabled={saving}
                  />{' '}
                  The issuer explicitly rounded the printed bill by {signed(effective.roundingCandidate)}. Keep the
                  difference in the review.
                </label>
              )}
              {mismatch && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={otherNumber}
                    onChange={(e) => setOtherNumber(e.target.checked)}
                    disabled={saving}
                  />{' '}
                  The numbers differ, but this statement is for {cardName}, for example after a replacement card.
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                  disabled={saving}
                />{' '}
                I checked this is the right card and statement. Save its extracted figures for review only.
              </label>
              {problem && (
                <p className="notice error" role="alert">
                  {problem}
                </p>
              )}
              <div className="form-actions">
                <button type="button" className="button secondary" onClick={reset} disabled={saving}>
                  Choose another PDF
                </button>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => void save()}
                  disabled={!reviewed || (mismatch && !otherNumber) || saving}
                >
                  <FileCheck2 size={16} />
                  {saving ? 'Saving review…' : preview.previous ? 'Reuse on this card' : 'Save for review'}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>
      {confirmDiscard && <DiscardDraft keep={() => setConfirmDiscard(false)} discard={discardDraft} />}
    </>
  )
}
