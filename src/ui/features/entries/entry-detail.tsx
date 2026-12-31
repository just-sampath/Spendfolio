import { useSave } from '../../shared/save'
import { useEffect, useRef, useState } from 'react'
import { Paperclip, Plus, Trash2 } from 'lucide-react'
import type { Entry, CashbackExpectation, ReceiptLink, Correction, Amendment } from '../../../domain/model'
import { dateName, fmt, must, newId } from '../../../domain/math'
import { queryEvents } from '../../../data/queries'
import { isStandalone, undoable } from '../../../domain/ledger/kinds'
import { expectedCashback } from '../../../domain/rewards'
import { entryReceipts } from '../../../domain/journal-operations'
import { Badge, Money } from '../../shared/components/panels'
import { download } from '../../shared/download'
import { entryNames } from '../../shared/labels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { BillPosition } from './bill-position'
import { DeleteEntry } from './delete-entry'
import { VoidedNote } from './deleted-entries'
import { useReceiptPreview } from './use-receipt-preview'
import type { BeginEditorSave, ScreenProps } from '../../shared/types'
import { Button } from '../../shared/components/button'

export function Detail({
  ledger,
  rev,
  day,
  demo,
  data,
  inspect,
  open,
  navigate,
  saved,
  entry,
  close,
  beginSave,
  saving,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'day' | 'demo' | 'inspect' | 'open' | 'navigate' | 'saved'> & {
  data: Pick<ScreenProps['data'], 'accounts' | 'plans' | 'statements' | 'deletions'>
  entry: Entry
  close: () => void
  beginSave: BeginEditorSave
  saving: boolean
}) {
  const { problem, setProblem, busy, save } = useSave(beginSave)
  const [copied, setCopied] = useState(false)
  const [removedReceipts, setRemovedReceipts] = useState<string[]>([])
  const cashbackRead = useRead(entry.kind === 'purchase' ? entry.id : undefined, rev, async () => {
    const [expectation, credits] = await Promise.all([
      ledger.document<CashbackExpectation>('cashback-expectation:' + entry.id),
      queryEvents(ledger, { kind: 'cashback', linked: entry.id }),
    ])
    return { expectation, actualCredits: credits.items }
  })
  const { expectation, actualCredits = [] } = cashbackRead.value ?? {}
  const detailRead = useRead(entry.id, rev, async () => {
    const [current, links, amendments, originals, replacements, reversals] = await Promise.all([
      ledger.entry(entry.id),
      ledger.related<ReceiptLink>('receipt-link', 'entry', entry.id),
      ledger.related<Amendment>('amendment', 'entry', entry.id),
      ledger.related<Correction>('correction', 'original', entry.id),
      ledger.related<Correction>('correction', 'replacement', entry.id),
      ledger.related<Correction>('correction', 'reversal', entry.id),
    ])
    must(current, 'The entry could not be found.')
    return { current, links, amendments, corrections: [...originals, ...replacements, ...reversals] }
  })
  // Keep the already open entry on a failed refresh, but never show a receipt
  // whose removal this dialog knows committed.
  const detail = detailRead.value ?? detailRead.lastValue
  const loadedEntry = detail?.current ?? entry
  const activeReceipts = entryReceipts(loadedEntry).filter((id) => !removedReceipts.includes(id))
  const current = { ...loadedEntry, receipt: activeReceipts[0], receipts: activeReceipts }
  const { links = [], amendments = [], corrections = [] } = detail ?? {}
  const unrefreshedRemoval = removedReceipts.some((id) => !links.some((link) => link.receipt === id && link.removed))
  const { preview, clearPreview, beginPreview, showPreview } = useReceiptPreview()
  const [remove, setRemove] = useState<string>()
  const removalOperation = useRef<{ id: string; attachment: string; day: string } | undefined>(undefined)
  const [linkedEntry, setLinkedEntry] = useState<{ id: string; error?: string }>()
  const linkRequest = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => linkRequest.current?.abort(), [])
  const receipt = async (id: string, wantPreview: boolean) => {
    setProblem('')
    const request = wantPreview ? beginPreview() : undefined
    try {
      const attachment = await ledger.receipt(id)
      if (request?.signal.aborted) return
      must(attachment, 'No attached receipt could be found.')
      const blob = new Blob([attachment.bytes], { type: attachment.mime })
      if (request && attachment.mime.startsWith('image/')) await showPreview(id, blob, request)
      else download(blob, attachment.name)
    } catch (error) {
      if (!request?.signal.aborted) setProblem(errorText(error))
    }
  }
  async function removeAttachment() {
    if (!remove) return
    const attachment = remove
    await save(
      async () => {
        if (removalOperation.current?.attachment !== attachment)
          removalOperation.current = { id: newId(), attachment, day }
        const operation = removalOperation.current
        await ledger.command({
          id: operation.id,
          type: 'receipt-remove',
          entry: current.id,
          attachment,
          day: operation.day,
          label: 'Remove receipt',
        })
      },
      () => {
        removalOperation.current = undefined
        setRemovedReceipts((ids) => [...ids, attachment])
        clearPreview()
        setRemove(undefined)
        // A local read failure cannot undo the successful removal or reuse its id.
        detailRead.again()
      },
    )
  }
  const openEntry = async (id: string) => {
    linkRequest.current?.abort()
    const request = new AbortController()
    linkRequest.current = request
    setLinkedEntry({ id })
    try {
      const found = await ledger.entry(id)
      must(found, 'The linked entry could not be found.')
      if (!request.signal.aborted) {
        setLinkedEntry(undefined)
        inspect(found)
      }
    } catch (error) {
      if (!request.signal.aborted)
        setLinkedEntry({ id, error: error instanceof Error ? error.message : 'Could not read the linked entry.' })
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current.id)
      setCopied(true)
    } catch {
      setProblem('Copy the reference shown below.')
    }
  }
  const simple = isStandalone(current.kind) ? current.kind : undefined
  const active = !current.voided && current.kind !== 'reversal',
    [deleting, setDeleting] = useState(false)
  return (
    <Modal title={current.label} close={close} className="detail-modal" saving={saving}>
      <fieldset className="entry-detail editor-detail-fields" disabled={saving}>
        <div className="entry-amount">
          <div>
            <Badge>{entryNames[current.kind]}</Badge>
            <p>
              {dateName(current.day, true)} · {current.time ?? 'Time not recorded'}
            </p>
          </div>
          <Money value={current.amount} />
        </div>
        {current.voided && (
          <VoidedNote
            ledger={ledger}
            day={day}
            demo={demo}
            saved={saved}
            deletions={data.deletions}
            entry={current}
            how={current.voided.how}
            openEntry={openEntry}
            beginSave={beginSave}
          />
        )}
        {current.note && <p>{current.note}</p>}
        {current.rewardUse && (
          <div className="notice">
            {current.kind === 'purchase' ? (
              <>
                <strong>Gross checkout {fmt(current.amount + current.rewardUse.value)}</strong>
                <p>
                  Points discount {fmt(current.rewardUse.value)} · {current.rewardUse.points} points
                </p>
                <p>Net actual checkout {fmt(current.amount)}</p>
              </>
            ) : (
              <p>
                {current.rewardUse.points} points · {fmt(current.rewardUse.value)} converted value
              </p>
            )}
          </div>
        )}
        {current.kind === 'loan-contribution' && (
          <p className="notice">
            Contribution received for {data.plans.find((x) => x.id === current.linked)?.name ?? 'the linked loan'}:{' '}
            {fmt(current.amount)} reserved for principal, not personal income.
          </p>
        )}
        {current.kind === 'emi-payment' &&
          data.plans.some((x) => x.id === current.linked && x.loanTerms) &&
          (() => {
            const plan = data.plans.find((x) => x.id === current.linked)
            const row =
              current.installment === current.id + ':actual'
                ? plan?.installments.find((x) => x.id === current.installment)
                : undefined
            return (
              <div className="notice">
                <strong>Actual loan repayment · {plan?.name}</strong>
                <p>
                  Principal {fmt(current.amount - current.spend)} · Interest and fees {fmt(current.spend)}
                  {row ? ' (' + fmt(row.paidInterest) + ' interest / ' + fmt(row.paidFee) + ' fees)' : ''}
                </p>
                {current.loanReserve && (
                  <p>Principal funded from earmarked contributions: {fmt(current.loanReserve.amount)}</p>
                )}
              </div>
            )
          })()}
        {current.statementCredit && (
          <p className="notice">
            Issuer-confirmed application {fmt(current.statementCredit.amount)} to{' '}
            {data.statements.find((s) => s.id === current.statementCredit?.id)?.name ?? 'linked statement'}; separate
            from payment.
          </p>
        )}
        {current.kind === 'cashback' && current.linked && (
          <Button tone="text" onClick={() => openEntry(current.linked!)}>
            View original purchase
          </Button>
        )}
        {linkedEntry && (
          <ReadNotice
            read={{
              loading: !linkedEntry.error,
              updating: false,
              error: linkedEntry.error,
              again: () => {
                if (linkedEntry) openEntry(linkedEntry.id).catch((error) => setProblem(errorText(error)))
              },
            }}
            loading="Reading linked entry…"
          />
        )}
        {current.kind === 'purchase' && (
          <section className="receipt-section">
            <h3>Cashback tracking</h3>
            <ReadNotice
              read={cashbackRead}
              loading="Reading cashback tracking…"
              updating="Updating cashback tracking…"
            />
            {cashbackRead.value && (
              <>
                <p className="caption">
                  {expectation?.rateBps !== undefined || expectation?.amount !== undefined
                    ? 'Expected (not posted): ' +
                      (expectation.rateBps !== undefined ? expectation.rateBps / 100 + '% ' : '') +
                      (expectation.amount !== undefined
                        ? fmt(expectation.amount)
                        : expectation.rateBps !== undefined
                          ? ' (approximately ' + fmt(expectedCashback(current.amount, expectation.rateBps)) + ')'
                          : '')
                    : 'No expectation recorded'}
                </p>
                <h4 className="reward-history-heading">Actual posted cashback</h4>
                {actualCredits.length === 0 && <p className="muted">No actual cashback linked.</p>}
                {actualCredits.length > 0 && (
                  <ul className="simple-list">
                    {actualCredits.map((credit) => (
                      <li key={credit.id}>
                        <Button tone="text" onClick={() => openEntry(credit.id)}>
                          {credit.label} · {dateName(credit.day, true)} · {fmt(credit.amount)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="toolbar inline">
              <Button onClick={() => open({ kind: 'cashback-expectation', purchase: current.id })}>
                Expected cashback
              </Button>
              <Button onClick={() => open({ kind: 'link-cashback', purchase: current.id })}>
                Link existing cashback
              </Button>
            </div>
            {actualCredits.length >= 50 && (
              <Button tone="text" onClick={() => navigate('activity', { kind: 'cashback', linked: current.id })}>
                All linked credits
              </Button>
            )}
          </section>
        )}
        {current.merchant || current.tags?.length ? (
          <div className="inline-actions">
            {current.merchant && <Badge>{current.merchant}</Badge>}
            {current.tags?.map((t) => (
              <Badge key={t}>#{t}</Badge>
            ))}
          </div>
        ) : null}
        <ul className="simple-list">
          <li>
            <strong>Account movements</strong>
          </li>
          {current.legs
            .filter((l) => !l.account.startsWith('@'))
            .map((l) => (
              <li key={l.account}>
                <span>{data.accounts.find((a) => a.id === l.account)?.name ?? l.account}</span>
                <Money value={l.delta} />
              </li>
            ))}
          {current.kind === 'purchase' && (
            <li>
              <strong>Your expense</strong>
              <Money value={current.own} />
            </li>
          )}
        </ul>
        {active && (
          <BillPosition
            ledger={ledger}
            day={day}
            saved={saved}
            accounts={data.accounts}
            statements={data.statements}
            entry={current}
            beginSave={beginSave}
          />
        )}
        <section className="receipt-section">
          <div className="form-set-head">
            <strong>Encrypted receipts</strong>
            <Button tone="text" onClick={() => open({ kind: 'receipt-add', source: current })}>
              <Plus size={16} /> Add receipt
            </Button>
          </div>
          <ReadNotice
            read={{
              ...detailRead,
              error:
                detailRead.error && unrefreshedRemoval
                  ? 'The receipt was removed, but this page could not refresh.'
                  : detailRead.error,
            }}
            loading="Reading entry details…"
            updating="Updating entry details…"
          />
          {activeReceipts.map((id, i) => {
            const l = links.find((x) => x.receipt === id)
            return (
              <div className="receipt-row" key={id}>
                <Paperclip size={16} />
                <span>
                  {l?.name ?? 'Receipt ' + (i + 1)}
                  <small>{l?.size ? Math.ceil(l.size / 1024) + ' KiB · ' : ''}Encrypted local file</small>
                </span>
                <Button size="compact" disabled={busy} onClick={() => receipt(id, true)}>
                  {l?.mime === 'application/pdf' ? 'Download' : 'View'}
                </Button>
                <Button tone="text" disabled={busy} onClick={() => receipt(id, false)}>
                  Save file
                </Button>
                <Button
                  tone="icon"
                  disabled={busy}
                  aria-label={'Remove receipt ' + (i + 1)}
                  onClick={() => setRemove(id)}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            )
          })}
          {!activeReceipts.length && <p className="muted">No active attachments.</p>}
          {links
            .filter((l) => l.removed)
            .map((l) => (
              <p className="caption" key={l.id}>
                Removed {l.name ?? 'attachment'} on {dateName(l.removed!, true)}. Encrypted bytes were deleted; the
                audit record remains.
              </p>
            ))}
          {remove && (
            <div className="notice">
              <div>
                Remove this attachment from the vault? Its bytes are deleted, and its history stays.{' '}
                <div className="toolbar inline">
                  <Button size="compact" disabled={busy} onClick={() => setRemove(undefined)}>
                    Cancel
                  </Button>
                  <Button tone="primary" size="compact" disabled={busy} onClick={removeAttachment}>
                    Remove attachment permanently
                  </Button>
                </div>
              </div>
            </div>
          )}
          {preview && activeReceipts.includes(preview.id) && (
            <div className="receipt-preview">
              <Button tone="text" onClick={clearPreview}>
                Close preview
              </Button>
              <img
                src={preview.url}
                alt="Locally decrypted receipt preview"
                width={preview.width}
                height={preview.height}
              />
            </div>
          )}
        </section>
        <div className="toolbar detail-actions">
          {current.voided?.how !== 'deleted' && (
            <Button onClick={() => open({ kind: 'entry', entryKind: 'amend', purchase: current.id, source: current })}>
              Edit details
            </Button>
          )}
          {simple && active && (
            <>
              <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'correct' })}>
                Correct posting
              </Button>
              <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'duplicate' })}>
                Duplicate
              </Button>
            </>
          )}
          {current.kind === 'purchase' && active && (
            <>
              <Button onClick={() => open({ kind: 'entry', entryKind: 'refund', purchase: current.id })}>Refund</Button>
              <Button
                onClick={() =>
                  open({
                    kind: 'entry',
                    entryKind: 'cashback',
                    purchase: current.id,
                    account: current.split?.find((x) =>
                      data.accounts.some((a) => a.id === x.account && a.kind === 'card'),
                    )?.account,
                  })
                }
              >
                Cashback
              </Button>
              {current.shares?.length ? (
                <Button onClick={() => open({ kind: 'entry', entryKind: 'settle-in', purchase: current.id })}>
                  Settle a share
                </Button>
              ) : null}
              {current.split?.some((x) =>
                data.accounts.some((a) => a.id === x.account && ['card', 'loan'].includes(a.kind)),
              ) && (
                <Button onClick={() => open({ kind: 'plan', purchase: current.id, project: current.project })}>
                  Link EMI
                </Button>
              )}
            </>
          )}
          {simple && active && (
            <Button
              onClick={() => open({ kind: 'entry', entryKind: 'reversal', purchase: current.id, source: current })}
            >
              Reverse
            </Button>
          )}
          {active && undoable.has(current.kind) && (
            <Button onClick={() => setDeleting(true)}>
              <Trash2 size={16} /> Delete
            </Button>
          )}
          <Button tone="text" onClick={copy}>
            {copied ? 'Reference copied' : 'Copy reference'}
          </Button>
        </div>
        {(corrections.length > 0 || amendments.length > 0) && (
          <div className="receipt-section">
            <h3>Audit history</h3>
            {corrections.map((c) => (
              <div key={c.id} className="audit-item">
                <strong>{dateName(c.day, true)}</strong>
                <small>{c.reason}</small>
                <div className="toolbar inline">
                  <Button tone="text" onClick={() => openEntry(c.original)}>
                    Original
                  </Button>
                  <Button tone="text" onClick={() => openEntry(c.reversal)}>
                    Compensating entry
                  </Button>
                  {c.replacement && (
                    <Button tone="text" onClick={() => openEntry(c.replacement!)}>
                      Corrected entry
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {amendments.map((a) => (
              <p key={a.id} className="caption">
                {dateName(a.day, true)} · Previous description: {a.previous.label}
              </p>
            ))}
          </div>
        )}
        <small className="entry-reference">
          Ref. <code>{current.id}</code>
        </small>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
      </fieldset>
      {deleting && (
        <DeleteEntry
          ledger={ledger}
          day={day}
          saved={saved}
          entry={current}
          close={() => setDeleting(false)}
          beginSave={beginSave}
        />
      )}
    </Modal>
  )
}
