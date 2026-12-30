import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ChevronDown, ChevronRight, RotateCcw, Trash2 } from 'lucide-react'
import type { Command, Entry, Reconciliation, Statement } from '../../../domain/model'
import { entryNow } from '../../../data/queries'
import { offBill } from '../../../data/card-activity'
import { dateName, fmt, newId, parseMoney, remainingBill, remainingMinimum, today } from '../../../domain/math'
import { restorableUntil } from '../../../domain/journal-operations'
import { canCreditBill, canPostNextCycle, cardDelta, isPayment, paidCard } from '../../../domain/statements'
import { onNextBill } from '../../../data/card-activity'
import { Badge, Field, Money } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { Modal } from '../../shared/components/dialog'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { voidedAs, voidedNames } from '../../shared/labels'
import type { BeginEditorSave, ScreenProps } from '../../shared/types'
import { restoreEntryOutcome } from './restore-entry'

/** Ask before an action, then keep the dialog open if the ledger refuses it. */
export function Confirm({
  title,
  action,
  danger = false,
  close,
  run,
  children,
  beginSave,
}: {
  title: string
  action: string
  danger?: boolean
  close: () => void
  run: () => Promise<void>
  children: ReactNode
  beginSave?: BeginEditorSave
}) {
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const confirm = async () => {
    if (busy) return
    const release = beginSave?.()
    if (beginSave && !release) return
    setBusy(true)
    setProblem('')
    try {
      await run()
    } catch (e) {
      setProblem(errorText(e))
      setBusy(false)
    } finally {
      release?.()
    }
  }
  return (
    <Modal
      title={title}
      className="confirm-modal"
      close={() => {
        if (!busy) close()
      }}
      saving={busy}
    >
      <div className="confirm-body">{children}</div>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <div className="modal-foot">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>
          Keep it
        </button>
        <button type="button" className={'button ' + (danger ? 'danger' : 'primary')} disabled={busy} onClick={confirm}>
          {busy ? 'Saving…' : action}
        </button>
      </div>
    </Modal>
  )
}
export function DeleteEntry({
  p,
  entry,
  close,
  beginSave,
}: {
  p: ScreenProps
  entry: Entry
  close: () => void
  beginSave: BeginEditorSave
}) {
  const [id] = useState(newId)
  return (
    <Confirm
      title="Delete this entry?"
      action="Delete entry"
      danger
      beginSave={beginSave}
      close={close}
      run={async () => {
        await p.ledger.command({ id, type: 'delete', entry: entry.id, day: p.day, label: 'Delete entry' })
        p.saved('Entry deleted. You can restore it from the end of Activity.')
      }}
    >
      <p>
        {entry.kind === 'purchase'
          ? fmt(entry.amount) + ' goes back to the accounts that paid.'
          : 'Its ' + fmt(entry.amount) + ' is taken out of every balance, bill and total.'}{' '}
        You can restore the entry for 30 days, from the end of Activity.
      </p>
    </Confirm>
  )
}
export function RestoreEntry({
  p,
  entry,
  small = false,
  beginSave,
}: {
  p: ScreenProps
  entry: Entry
  small?: boolean
  beginSave?: BeginEditorSave
}) {
  const [id] = useState(newId),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const restore = async () => {
    if (busy) return
    const release = beginSave?.()
    if (beginSave && !release) return
    setBusy(true)
    setProblem('')
    try {
      let notice: string
      try {
        notice = await restoreEntryOutcome(
          p.ledger,
          { id, type: 'restore', entry: entry.id, day: p.demo ? p.day : today(), label: 'Restore entry' },
          Boolean(entry.statementCredit),
        )
      } catch (e) {
        setProblem(errorText(e))
        setBusy(false)
        return
      }
      p.saved(notice)
    } finally {
      release?.()
    }
  }
  return (
    <>
      <button
        className={'button secondary ' + (small ? 'small' : '')}
        disabled={busy}
        onClick={restore}
        aria-label={'Restore ' + entry.label}
      >
        <RotateCcw size={15} /> Restore
      </button>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}
/** The last row of Activity: what was deleted and can still come back. */
export function RecentlyDeleted({ p }: { p: ScreenProps }) {
  const [open, setOpen] = useState(false),
    deletions = p.data.deletions
  const read = useRead(
    open && deletions.length ? JSON.stringify(deletions.map((deletion) => deletion.entry)) : undefined,
    p.rev,
    async () => {
      const entries = await Promise.all(deletions.map((deletion) => p.ledger.entry(deletion.entry)))
      return entries.flatMap((entry) => (entry ? [entry] : []))
    },
  )
  const entries = read.value ?? []
  return (
    <section className="deleted-entries">
      <button type="button" className="deleted-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Trash2 size={17} />
        <span>
          <strong>Recently deleted</strong>
          <small>
            {deletions.length === 0
              ? 'Deleted entries stay here for 30 days'
              : deletions.length === 1
                ? 'You can still restore it'
                : 'You can still restore them'}
          </small>
        </span>
        <span>{deletions.length === 1 ? '1 entry' : deletions.length + ' entries'}</span>
        <ChevronDown size={16} />
      </button>
      {open &&
        (deletions.length === 0 ? (
          <p className="muted">Nothing deleted lately</p>
        ) : (
          <>
            <p className="caption">
              Not counted in any balance or total. Each one can be restored for 30 days after you deleted it.
            </p>
            <ReadNotice read={read} loading="Reading deleted entries…" updating="Updating deleted entries…" />
            <ul className="simple-list" aria-label="Recently deleted entries">
              {deletions.map((d) => {
                const e = entries.find((x) => x.id === d.entry)
                return (
                  e && (
                    <li key={d.id}>
                      <button className="deleted-entry" onClick={() => p.inspect(e)}>
                        <strong>{e.label}</strong>
                        <small>
                          {dateName(e.day, true)} · Kept until {dateName(restorableUntil(d.day))}
                        </small>
                      </button>
                      <Money value={e.amount} />
                      <RestoreEntry p={p} entry={e} small />
                    </li>
                  )
                )
              })}
            </ul>
          </>
        ))}
    </section>
  )
}

const billName = (s: Statement) => s.name + ' · closed ' + dateName(s.close, true)
/** Where an entry sits between a card's bills, and the ways to put that right
 * once the bank's statement shows it. Nothing here moves money. */
export function BillPosition({ p, entry, beginSave }: { p: ScreenProps; entry: Entry; beginSave: BeginEditorSave }) {
  const operation = useRef(newId()),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(''),
    [choice, setChoice] = useState('')
  const link = async (
    change: Omit<Extract<Command, { type: 'bill-link' }>, 'id' | 'type' | 'day' | 'label' | 'entry'>,
    done: string,
  ) => {
    const release = beginSave()
    if (!release) return
    setBusy(true)
    setProblem('')
    try {
      await p.ledger.command({
        id: operation.current,
        type: 'bill-link',
        entry: entry.id,
        day: p.day,
        label: 'Change bill',
        ...change,
      })
    } catch (e) {
      setProblem(errorText(e))
      setBusy(false)
      return
    } finally {
      release()
    }
    p.saved(done)
  }
  const account = (id: string) => p.data.accounts.find((a) => a.id === id),
    bills = (card: string) => p.data.statements.filter((s) => s.card === card)
  const parts: ReactNode[] = []
  if (isPayment(entry)) {
    const card = paidCard(entry),
      closing = card && account(card)?.kind === 'card' ? bills(card).find((s) => s.close === entry.day) : undefined
    if (closing) {
      const counted = entry.statementAllocations?.some((a) => a.id === closing.id)
      parts.push(
        <div key="payment">
          <p>
            {counted
              ? 'Counted towards ' + billName(closing) + '.'
              : 'Paid on the day this bill closed: ' +
                billName(closing) +
                '. It does not reduce the bill unless your bank took it after closing.'}
          </p>
          <button
            className="button small secondary"
            disabled={busy}
            onClick={() =>
              link(
                counted ? {} : { statement: closing.id },
                counted ? 'Payment taken off that bill' : 'Payment counted towards the bill',
              )
            }
          >
            {counted ? 'Do not count it towards this bill' : 'Count it towards this bill'}
          </button>
        </div>,
      )
    }
  } else if (canCreditBill(entry.kind)) {
    const card = entry.legs.find((l) => l.delta > 0 && account(l.account)?.kind === 'card')?.account
    if (card) {
      const current = p.data.statements.find((s) => s.id === entry.statementCredit?.id),
        open = bills(card).filter((s) => s.close <= entry.day && remainingBill(s) > 0)
      const chosen = open.find((s) => s.id === choice)
      const apply = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget),
          text = (k: string) => String(f.get(k) ?? '').trim()
        try {
          void link(
            {
              statement: choice,
              amount: parseMoney(text('bill-amount')),
              ...(text('bill-minimum') ? { minimum: parseMoney(text('bill-minimum')) } : {}),
            },
            'Credit applied to the bill',
          )
        } catch (x) {
          setProblem(errorText(x))
        }
      }
      if (current)
        parts.push(
          <div key="credit">
            <p>
              {fmt(entry.statementCredit!.amount)} of it reduces {billName(current)}.
            </p>
            <button
              className="button small secondary"
              disabled={busy}
              onClick={() => link({}, 'Credit taken off that bill')}
            >
              Take it off this bill
            </button>
          </div>,
        )
      else if (open.length)
        parts.push(
          <form autoComplete="off" key="credit" className="form-grid" onSubmit={apply}>
            <p className="caption wide">If your bank took this off a bill that had already closed, record it here.</p>
            <Field label="Bill it reduced" wide>
              <select value={choice} required onChange={(e) => setChoice(e.target.value)}>
                <option value="">Choose…</option>
                {open.map((s) => (
                  <option key={s.id} value={s.id}>
                    {billName(s)} · {fmt(remainingBill(s))} left
                  </option>
                ))}
              </select>
            </Field>
            {chosen && (
              <>
                <Field label="Amount taken off (₹)">
                  <input
                    key={chosen.id}
                    name="bill-amount"
                    inputMode="decimal"
                    required
                    defaultValue={(Math.min(entry.amount, remainingBill(chosen)) / 100).toFixed(2)}
                  />
                </Field>
                {remainingMinimum(chosen) > 0 && (
                  <Field label="Of that, off the minimum due (₹)" hint="Leave blank unless your bank says so.">
                    <input name="bill-minimum" inputMode="decimal" />
                  </Field>
                )}
              </>
            )}
            <button className="button small secondary" disabled={busy || !chosen}>
              Apply to this bill
            </button>
          </form>,
        )
    }
  } else if (canPostNextCycle(entry.kind)) {
    const cards = entry.legs
      .filter((l) => account(l.account)?.kind === 'card' && cardDelta(entry, l.account) < 0)
      .map((l) => l.account)
    for (const card of cards) {
      const moved = onNextBill(entry, card),
        name = account(card)!.name
      parts.push(
        <div key={'next:' + card}>
          <p>
            {moved
              ? 'On the next ' + name + ' bill, though it is dated ' + dateName(entry.day) + '.'
              : 'On the ' + name + ' bill that covers ' + dateName(entry.day) + '.'}
          </p>
          <button
            className="button small secondary"
            disabled={busy}
            onClick={() =>
              link(
                { nextCycle: moved ? entry.nextCycle!.filter((x) => x !== card) : [...(entry.nextCycle ?? []), card] },
                moved ? 'Charge back on the bill of its date' : 'Charge moved to the next bill',
              )
            }
          >
            {moved ? 'Put it back on the bill of its date' : 'My bank put this on the next bill'}
          </button>
        </div>,
      )
      if (entry.kind !== 'purchase') {
        const current = p.data.statements.find((s) => s.id === entry.statement)
        const covering = moved
          ? bills(card)
              .filter((s) => s.start > entry.day)
              .at(-1)
          : bills(card).find((s) => s.start <= entry.day && entry.day <= s.close)
        if (current)
          parts.push(
            <div key="posting">
              <p>Linked to {billName(current)}.</p>
              <button
                className="button small secondary"
                disabled={busy}
                onClick={() => link({}, 'Charge unlinked from that bill')}
              >
                Unlink from this bill
              </button>
            </div>,
          )
        else if (covering)
          parts.push(
            <div key="posting">
              <p>{billName(covering)} covers this charge.</p>
              <button
                className="button small secondary"
                disabled={busy}
                onClick={() => link({ statement: covering.id }, 'Charge linked to the bill')}
              >
                Link to this bill
              </button>
            </div>,
          )
        else
          parts.push(
            <p key="posting" className="caption">
              Add the card statement that covers this charge to link it.
            </p>,
          )
      }
    }
  }
  if (!parts.length) return null
  return (
    <section className="receipt-section bill-position" aria-label="Card bill">
      <h3>Card bill</h3>
      {parts}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
/** Payments made on the day a bill closed count only once confirmed. */
export function ClosingDayPayments({ p, bill }: { p: ScreenProps; bill: Statement }) {
  const read = useRead(
    remainingBill(bill) > 0 ? JSON.stringify([bill.id, bill.card, bill.close]) : undefined,
    p.rev,
    async () => {
      const entries = await p.ledger.movements(bill.card, bill.close, bill.close)
      return entries.filter(
        (entry) =>
          entry.kind !== 'reversal' &&
          !entry.voided &&
          !p.data.voided.has(entry.id) &&
          isPayment(entry) &&
          !entry.statementAllocations?.some((allocation) => allocation.id === bill.id),
      )
    },
  )
  if (read.loading || read.error) return <ReadNotice read={read} loading="Reading closing-day payments…" />
  const found = read.value ?? []
  if (!found.length) return null
  return (
    <div className="notice closing-payments">
      <ReadNotice read={read} updating="Updating closing-day payments…" />
      <p>
        {found.length === 1 ? 'A payment' : 'These payments'} on the closing day {found.length === 1 ? 'is' : 'are'} not
        counted towards this bill yet.
      </p>
      {found.map((e) => (
        <button key={e.id} className="text-button" onClick={() => p.inspect(e)}>
          {e.label} · {fmt(e.amount)} <ChevronRight size={14} />
        </button>
      ))}
    </div>
  )
}
const EntryLinks = ({ p, entries }: { p: ScreenProps; entries: Entry[] }) =>
  entries.map((e) => (
    <button type="button" key={e.id} className="text-button" onClick={() => p.inspect(e)}>
      {e.label} · {fmt(e.amount)} · {dateName(e.day)} <ChevronRight size={14} />
    </button>
  ))
/** Payments and credits that a changed closing date took off this bill. */
export function ReleasedFromBill({ p, bill }: { p: ScreenProps; bill: Statement }) {
  const ids = (bill.released ?? []).map((record) => record.entry)
  const read = useRead(
    ids.length && remainingBill(bill) > 0 ? JSON.stringify([bill.id, bill.close, ids]) : undefined,
    p.rev,
    async () => {
      const entries = await Promise.all(ids.map((id) => entryNow(p.ledger, id)))
      return entries.flatMap((entry) =>
        entry &&
        !voidedAs(entry, p.data.voided) &&
        !entry.statementCredit &&
        !canPostNextCycle(entry.kind) &&
        !(isPayment(entry) && entry.day > bill.close)
          ? [entry]
          : [],
      )
    },
  )
  if (read.loading || read.error)
    return (
      <div className="wide">
        <ReadNotice read={read} loading="Reading entries taken off this bill…" />
      </div>
    )
  const found = read.value ?? []
  if (!found.length) return null
  const inside = found.filter((e) => e.day < bill.close),
    left = found.filter((e) => e.day >= bill.close)
  return (
    <div className="notice wide closing-payments">
      <ReadNotice read={read} updating="Updating entries taken off this bill…" />
      {inside.length > 0 && (
        <>
          <p>
            {inside.length === 1 ? 'This' : 'These'} came off the bill when its dates changed. With the closing date of{' '}
            {dateName(bill.close, true)}, the bank’s total should already include {inside.length === 1 ? 'it' : 'them'}.
            If that date is wrong, correct it and {inside.length === 1 ? 'it counts' : 'they count'} again.
          </p>
          <EntryLinks p={p} entries={inside} />
        </>
      )}
      {left.length > 0 && (
        <>
          <p>
            {left.length === 1 ? 'This' : 'These'} came off the bill when it was changed. Open{' '}
            {left.length === 1 ? 'it' : 'each one'} to count it towards the bill again.
          </p>
          <EntryLinks p={p} entries={left} />
        </>
      )}
    </div>
  )
}
/** Before a changed closing date is saved: what will no longer count towards the bill. */
export function ClosingDateEffect({ p, bill, closing }: { p: ScreenProps; bill: Statement; closing: string }) {
  const read = useRead(
    closing > bill.close ? JSON.stringify([bill.id, bill.card, bill.close, closing]) : undefined,
    p.rev,
    async () => {
      const entries = await p.ledger.movements(bill.card, bill.close, closing)
      return entries.filter((entry) => !voidedAs(entry, p.data.voided) && offBill(entry, bill, closing))
    },
  )
  if (read.loading || read.error)
    return (
      <div className="wide">
        <ReadNotice read={read} loading="Reading the effect of this closing date…" />
      </div>
    )
  const found = read.value ?? []
  if (!found.length) return null
  return (
    <div className="notice wide closing-payments" role="status">
      <ReadNotice read={read} updating="Updating the effect of this closing date…" />
      <p>
        With this closing date, {found.length === 1 ? 'this no longer counts' : 'these no longer count'} towards the
        bill, because the bank’s total should already include {found.length === 1 ? 'it' : 'them'}. Putting the date
        back counts {found.length === 1 ? 'it' : 'them'} again.
      </p>
      <ul>
        {found.map((e) => (
          <li key={e.id}>
            {e.label} · {fmt(e.amount)} · {dateName(e.day)}
          </li>
        ))}
      </ul>
    </div>
  )
}
/** A saved balance check or valuation, marked when its posting no longer counts. */
export function CheckRecord({
  p,
  record,
  title,
  detail,
  open,
}: {
  p: ScreenProps
  record: Reconciliation
  title: string
  detail: string
  open: string
}) {
  const read = useRead(record.entry, p.rev, () => entryNow(p.ledger, record.entry!))
  const entry = read.value
  const gone = entry && voidedAs(entry, p.data.voided)
  return (
    <li className={gone ? 'voided' : undefined}>
      <div>
        <strong>{title}</strong>
        <small>
          {gone && <Badge>{voidedNames[gone]}</Badge>} {detail}
        </small>
        <ReadNotice read={read} loading="Reading the balance check…" updating="Updating the balance check…" />
      </div>
      <Money value={record.change} />
      {entry && (
        <button className="text-button" onClick={() => p.inspect(entry)}>
          {open}
        </button>
      )}
    </li>
  )
}
export function VoidedNote({
  p,
  entry,
  how,
  openEntry,
  beginSave,
}: {
  p: ScreenProps
  entry: Entry
  how: 'corrected' | 'reversed' | 'deleted'
  openEntry: (id: string) => void
  beginSave: BeginEditorSave
}) {
  const deletion = p.data.deletions.find((d) => d.entry === entry.id)
  if (how === 'deleted')
    return (
      <div className="notice">
        <p>
          {deletion
            ? 'Deleted on ' +
              dateName(deletion.day, true) +
              '. You can restore it until ' +
              dateName(restorableUntil(deletion.day), true) +
              '.'
            : 'Deleted. The 30 days to restore it have passed, or a restored copy has replaced it.'}
        </p>
        {deletion && <RestoreEntry p={p} entry={entry} beginSave={beginSave} />}
      </div>
    )
  return (
    <div className="notice">
      <p>
        <Badge>{how === 'corrected' ? 'Corrected' : 'Reversed'}</Badge>{' '}
        {how === 'corrected' ? 'A corrected entry replaced this one.' : 'This entry was reversed.'} It no longer counts
        in your totals.
      </p>
      {entry.voided && (
        <button className="text-button" onClick={() => openEntry(entry.voided!.by)}>
          Open the reversing entry
        </button>
      )}
    </div>
  )
}
