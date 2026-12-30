import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowUpFromLine, FileCheck2, FileText, LockKeyhole } from 'lucide-react'
import { dateName, fmt, newId, today } from '../../../domain/math'
import {
  assessStatementImport,
  issuerNames,
  MAX_IMPORT_BYTES,
  newestImports,
  reactivateStatementImport,
  statementImportId,
} from '../../../domain/statement-import'
import type { ParsedStatement, StatementImport } from '../../../domain/statement-import'
import { readStatementFile, StatementPdfError } from '../../../data/statement-pdf/protocol'
import type { ReadProgress, StatementPdfCode } from '../../../data/statement-pdf/protocol'
import { Badge, errorText, Field, Modal, Panel } from '../../shared/components/common'
import type { ScreenProps } from '../../shared/types'
import type { Statement } from '../../../domain/model'
import { canDiscardStatementReview, reviewCreatedBill, reviewId } from '../../../domain/statement-reconciliation'
import { defaultStatementPreferences } from '../../../domain/statement-validation'
import type { StatementPreferences } from '../../../domain/statement-validation'
import { StatementEvidence } from './statement-evidence'
import type { StatementReconciliation } from '../../../domain/statement-reconciliation'
import { loadView } from '../../shared/components/recovery-boundary'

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
const reviewDate = (day?: string) => (day ? dateName(day, true) : 'Not read')
const signed = (paise: number) => (paise > 0 ? '+' + fmt(paise) : fmt(paise))
const nice = (p: unknown) =>
  p instanceof StatementPdfError ? errors[p.code] : 'Could not read this PDF on this device. Nothing was saved.'
const pageSize = 6
type ImportBadge = { label: string; tone: 'soft' | 'amber' | 'green'; canDiscard: boolean; phase?: string }
const StatementReviewDialog = lazy(() =>
  loadView(async () => ({ default: (await import('./statement-reconciliation')).StatementReviewDialog })),
)

export function CardStatementImports({ p, card }: { p: ScreenProps; card: string }) {
  const [open, setOpen] = useState(false),
    [saved, setSaved] = useState<{ item: StatementImport; notice?: string }>()
  const [discard, setDiscard] = useState<StatementImport>(),
    [discarding, setDiscarding] = useState(false),
    [discardError, setDiscardError] = useState('')
  const discardRequest = useRef(false)
  const [items, setItems] = useState<StatementImport[]>([]),
    [next, setNext] = useState<number>(),
    [problem, setProblem] = useState('')
  const [reviewedItems, setReviewedItems] = useState<ReadonlyMap<string, ImportBadge>>(new Map())
  const [loading, setLoading] = useState(true),
    [listRevision, setListRevision] = useState(0)
  const requestId = useRef(0)
  const cardName = p.data.accounts.find((a) => a.id === card)?.name ?? 'Selected card'
  const readMore = async (after = 0) => {
    const n = ++requestId.current
    setLoading(true)
    setProblem('')
    try {
      const all = newestImports(await p.ledger.related<StatementImport>('statement-import', 'card', card)),
        shown = all.slice(after, after + pageSize)
      if (requestId.current !== n) return
      setItems((xs) => (after ? [...xs, ...shown] : shown))
      setNext(all.length > after + pageSize ? after + pageSize : undefined)
      if (!after) setReviewedItems(new Map())
      let bills: Promise<Statement[]> | undefined
      for (const item of shown) {
        if (item.discarded || requestId.current !== n) continue
        let status: ImportBadge = { label: 'Saved for validation', tone: 'soft', canDiscard: false }
        try {
          const review = await p.ledger.document<StatementReconciliation>(reviewId(item.id))
          const last =
            review && !review.decisions.length && (review.undone || !review.origins.length) && !review.bill
              ? await p.ledger.recorded(review.operation)
              : undefined
          status.canDiscard =
            !review ||
            (canDiscardStatementReview(review, last) &&
              !(await reviewCreatedBill(
                p.ledger,
                item.id,
                await (bills ??= p.ledger.related<Statement>('statement', 'card', card)),
              )))
          if (review?.undone) status.label = 'Undone'
          else {
            if (review) status.phase = status.canDiscard ? 'Dates confirmed' : 'Review started'
            const { report, validation } = await p.ledger.statementReview(item.id)
            const count = validation?.counts
            if (report.status === 'reconciled') {
              status.label = 'Reconciled'
              status.tone = 'green'
            } else if (count?.missing) {
              status.label = count.missing + ' missing'
              status.tone = 'amber'
            } else if (count && count['needs-you'] + count.possible) {
              status.label = count['needs-you'] + count.possible + ' need you'
              status.tone = 'amber'
            } else if (count?.['book-only']) {
              status.label = count['book-only'] + ' only in your book'
              status.tone = 'amber'
            } else if (count?.matched) {
              status.label = 'Matches ready'
              status.tone = 'green'
            } else if (review) status.label = 'Review started'
          }
        } catch {
          status.label = 'Open to validate'
        }
        if (requestId.current === n) setReviewedItems((xs) => new Map([...xs, [item.id, status]]))
      }
    } catch (e) {
      if (requestId.current === n) setProblem(errorText(e))
    } finally {
      if (requestId.current === n) setLoading(false)
    }
  }
  useEffect(() => {
    void readMore()
    return () => {
      requestId.current++
    }
  }, [p.ledger, p.rev, card, listRevision])
  async function discardImport() {
    if (!discard || discardRequest.current) return
    discardRequest.current = true
    setDiscarding(true)
    setDiscardError('')
    try {
      await p.ledger.command({
        type: 'statement-import-discard',
        id: newId(),
        day: today(),
        label: 'Discard staged credit card PDF',
        importId: discard.id,
      })
      setDiscard(undefined)
      setListRevision((n) => n + 1)
      p.saved('Import discarded. No transactions or balances changed.')
    } catch (e) {
      setDiscardError(errorText(e))
    } finally {
      discardRequest.current = false
      setDiscarding(false)
    }
  }
  return (
    <Panel title="Statement imports" eyebrow="LOCAL PDF REVIEW" className="separate statement-imports">
      <div className="statement-import-intro">
        <div>
          <p className="caption">
            Read issuer PDFs on this device, including supported scans. Staging the PDF does not change balances.
            Nothing posts without your confirmation.
          </p>
        </div>
        <button type="button" className="button secondary" onClick={() => setOpen(true)}>
          <ArrowUpFromLine size={17} /> Import PDF
        </button>
      </div>
      {p.demo && (
        <p className="caption">
          In the sample book, saved imports are temporary. Try only a synthetic or redacted PDF here.
        </p>
      )}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {items.length > 0 && (
        <ul className="statement-list import-staged-list">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{issuerNames[item.data.issuer]}</strong>
                <small>
                  {item.data.period.close
                    ? 'Closed ' + reviewDate(item.data.period.close)
                    : item.data.period.statementDate
                      ? 'Statement dated ' + reviewDate(item.data.period.statementDate)
                      : 'Cycle not read'}{' '}
                  · {item.data.rows.length} rows · Saved {reviewDate(item.stagedOn)}
                  {item.discarded?.reusedBy ? ' · Reused in a new review' : ''}
                  {reviewedItems.get(item.id)?.phase ? ' · ' + reviewedItems.get(item.id)?.phase : ''}
                </small>
              </div>
              <Badge tone={item.discarded ? 'soft' : (reviewedItems.get(item.id)?.tone ?? 'soft')}>
                {item.discarded ? 'Discarded' : (reviewedItems.get(item.id)?.label ?? 'Checking review')}
              </Badge>
              {!item.discarded && (
                <div className="import-stage-actions">
                  <button type="button" className="button small secondary" onClick={() => setSaved({ item })}>
                    Review import
                  </button>
                  {reviewedItems.get(item.id)?.canDiscard && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setDiscardError('')
                        setDiscard(item)
                      }}
                    >
                      Discard unposted import
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <button className="text-button" type="button" disabled={loading} onClick={() => void readMore(next)}>
          {loading ? 'Reading…' : 'Load more imports'}
        </button>
      )}
      {discard && (
        <Modal
          title="Discard unposted import?"
          close={() => {
            if (!discardRequest.current) setDiscard(undefined)
          }}
        >
          <div className="entry-form">
            <p>
              The saved evidence, confirmed dates and earlier review decisions stay in your local history. You can
              choose a different PDF for this cycle or select this same PDF on the right card to start a fresh review.
              No ledger entries or balances will change.
            </p>
            {discardError && (
              <p role="alert" className="notice error">
                {discardError}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                disabled={discarding}
                onClick={() => setDiscard(undefined)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button primary"
                disabled={discarding}
                onClick={() => void discardImport()}
              >
                {discarding ? 'Discarding…' : 'Discard import'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {open && (
        <ImportDialog
          p={p}
          card={card}
          cardName={cardName}
          close={() => setOpen(false)}
          stored={(item, notice) => {
            setSaved({ item, notice })
            setOpen(false)
            setListRevision((n) => n + 1)
            p.saved()
          }}
        />
      )}
      {saved && (
        <Suspense
          fallback={
            <Modal title="Saved statement import" close={() => setSaved(undefined)}>
              <p className="entry-form" role="status">
                Opening the local statement review…
              </p>
            </Modal>
          }
        >
          <StatementReviewDialog
            p={p}
            item={saved.item}
            initialNotice={saved.notice}
            cardName={cardName}
            close={() => setSaved(undefined)}
          />
        </Suspense>
      )}
    </Panel>
  )
}

function ImportDialog({
  p,
  card,
  cardName,
  close,
  stored,
}: {
  p: ScreenProps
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
  const passwordInput = useRef<HTMLInputElement>(null),
    discardMessageId = useId()
  const hasDraft = Boolean(preview || progress || passwordEntered)
  const effective = preview && assessStatementImport(preview.data)
  const ending = preview?.cardEnding,
    chosen = p.data.accounts.find((a) => a.id === card)?.lastFour
  const mismatch = Boolean(ending && chosen && !chosen.endsWith(ending))
  const likely = mismatch
    ? p.data.accounts.filter((a) => a.kind === 'card' && !a.archived && a.id !== card && a.lastFour?.endsWith(ending!))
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
  useEffect(() => {
    if (!hasDraft) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasDraft])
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
    const f = new FormData(e.currentTarget),
      phrase = String(f.get('pdf-password') ?? '')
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
      const existing = await p.ledger.statementPlacement(sourceHash)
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
        (await p.ledger.document<StatementPreferences>('statement-preferences')) ?? defaultStatementPreferences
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
        await p.ledger.command(c)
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
        await p.ledger.command({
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
                    name="pdf-password"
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
                  {p.data.accounts.find((a) => a.id === preview.previous!.card)?.name ?? 'the earlier card'}. Reuse its
                  saved figures on <strong>{cardName}</strong> in a fresh review. The earlier placement and dates stay
                  in history. No money will move.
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
      {confirmDiscard && (
        <Modal
          title="Discard this draft?"
          role="alertdialog"
          describedBy={discardMessageId}
          className="discard-dialog"
          close={() => setConfirmDiscard(false)}
        >
          <div className="discard-body">
            <p id={discardMessageId}>Your unsaved changes will be lost.</p>
            <div className="discard-actions">
              <button
                type="button"
                className="button secondary"
                data-dialog-initial-focus
                onClick={() => setConfirmDiscard(false)}
              >
                Keep editing
              </button>
              <button type="button" className="button danger" onClick={discardDraft}>
                Discard
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
