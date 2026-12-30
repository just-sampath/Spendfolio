import { cloneElement, isValidElement, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BriefcaseBusiness,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  FolderOpen,
  Heart,
  Landmark,
  Plus,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react'
import type { Account, Entry } from '../../../domain/model'
import { dateName, fmt } from '../../../domain/math'
import { iconStyle } from '../tint'
import { CategoryIcon } from './category-icon'
import type { ReadStatus } from '../types'
export { CategoryIcon } from './category-icon'

export function Mark({ className = '' }: { className?: string }) {
  return (
    <svg className={'book-mark ' + className} width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="9" fill="var(--brand-body)" />
      <path
        d="M26 12c-1.7-1.8-3.8-2.5-6.2-2.5-4.2 0-7 2.4-7 5.5 0 3.2 2.2 4.7 6.7 5.9 3.4.9 4.2 1.7 4.2 3 0 1.5-1.4 2.3-3.7 2.3-2.5 0-4.7-1-6.4-2.8l-2.4 2.7c2.4 2.5 5.4 3.7 8.7 3.7 4.7 0 7.8-2.4 7.8-6.1 0-3.2-2-4.8-6.6-6-3.5-1-4.3-1.6-4.3-2.9 0-1.3 1.2-2.1 3.1-2.1 1.8 0 3.2.6 4.5 1.8z"
        fill="var(--brand-letter)"
      />
      <path d="M14 33h12" stroke="var(--action)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
export function Section({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <header className="section-head">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title.replace(/[.]$/, '')}</h1>
        {description && <p className="desc">{description}</p>}
      </div>
      {action && <div className="head-action">{action}</div>}
    </header>
  )
}
export function Panel({
  className = '',
  children,
  title,
  eyebrow,
  action,
}: {
  className?: string
  children: ReactNode
  title?: string
  eyebrow?: string
  action?: ReactNode
}) {
  return (
    <section className={'panel ' + className}>
      {(title || action) && (
        <header className="panel-head">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            {title && <h2>{title}</h2>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}
export function Empty({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="squared empty-icon">
        <FolderOpen size={24} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  )
}
export function Field({
  label,
  hint,
  children,
  wide = false,
}: {
  label: string
  hint?: string
  children: ReactNode
  wide?: boolean
}) {
  const id = useId()
  const controlled = isValidElement<{ id?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string }>(children)
    ? cloneElement(children, {
        id: id + '-control',
        'aria-labelledby': id + '-caption',
        ...(hint
          ? { 'aria-describedby': [children.props['aria-describedby'], id + '-hint'].filter(Boolean).join(' ') }
          : {}),
      })
    : children
  return (
    <label className={'field ' + (wide ? 'wide' : '')} htmlFor={id + '-control'}>
      <span id={id + '-caption'}>{label}</span>
      {controlled}
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </label>
  )
}
export function Badge({ children, tone = 'soft' }: { children: ReactNode; tone?: 'soft' | 'green' | 'amber' | 'ink' }) {
  return <span className={'badge ' + tone}>{children}</span>
}
export function Money({ value, className = '' }: { value: number; className?: string }) {
  return <span className={'money ' + className}>{fmt(value)}</span>
}
export function LedgerSum({
  label,
  lines,
}: {
  label: string
  lines: readonly { label: string; value: number; operator?: '+' | '−' | '='; detail?: string }[]
}) {
  return (
    <dl className="ledger-sum" aria-label={label}>
      {lines.map((line) => (
        <div key={line.label} className={line.operator === '=' ? 'ledger-total' : ''}>
          <span className="ledger-sign" aria-hidden="true">
            {line.operator ?? ''}
          </span>
          <dt>
            {line.label}
            {line.detail && <small>{line.detail}</small>}
          </dt>
          <dd>
            <Money value={line.value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
export const accountLabels: Record<Account['kind'], string> = {
  bank: 'Bank account',
  wallet: 'Wallet',
  cash: 'Cash',
  card: 'Credit card',
  loan: 'Loan',
  person: 'Person',
  investment: 'Investment',
  fd: 'Fixed deposit',
  insurance: 'Insurance',
}
export function AccountIcon({ account, size = 19 }: { account: Account['kind']; size?: number }) {
  const Icons = {
    bank: Landmark,
    wallet: Wallet,
    cash: Banknote,
    card: CreditCard,
    loan: CircleDollarSign,
    person: Heart,
    investment: BriefcaseBusiness,
    fd: Landmark,
    insurance: ShieldCheck,
  }
  const Icon = Icons[account]
  return <Icon size={size} />
}
export const entryNames: Record<Entry['kind'], string> = {
  purchase: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  opening: 'Opening balance',
  adjustment: 'Adjustment',
  refund: 'Refund',
  cashback: 'Cashback',
  'reward-credit': 'Reward statement credit',
  'card-payment': 'Card payment',
  lend: 'Lent',
  borrow: 'Borrowed',
  'settle-in': 'Reimbursement',
  'settle-out': 'Repaid',
  'loan-draw': 'Loan draw',
  'loan-contribution': 'Loan contribution',
  'emi-payment': 'EMI payment',
  valuation: 'Valuation',
  reversal: 'Reversal',
  'emi-convert': 'EMI conversion',
  'emi-bill': 'EMI statement charge',
  'emi-offset': 'EMI cashback adjustment',
  'emi-close': 'EMI closure',
  'emi-adopt': 'Opening EMI debt',
  'emi-tax': 'Delayed EMI interest GST',
  'statement-rounding': 'Issuer rounding adjustment',
}
/** How an entry was taken out of the totals, including by an earlier version. */
export const voidedAs = (e: Entry, marks: ReadonlyMap<string, 'corrected' | 'reversed'>) =>
  e.voided?.how ?? marks.get(e.id)
export const voidedNames = { corrected: 'Corrected', reversed: 'Reversed', deleted: 'Deleted' }
export function EntryList({
  items,
  accounts,
  categories,
  inspect,
  voided,
  dates = true,
}: {
  items: Entry[]
  voided: ReadonlyMap<string, 'corrected' | 'reversed'>
  accounts: Account[]
  categories: { id: string; name: string; icon: string; tint: string }[]
  inspect: (e: Entry) => void
  dates?: boolean
}) {
  return (
    <ul className="entry-list">
      {items.map((e) => {
        const category = categories.find((c) => c.id === e.category)
        const outgoing = e.split?.[0]?.account ?? e.legs.find((l) => !l.account.startsWith('@'))?.account
        const account = accounts.find((a) => a.id === outgoing)
        const direct =
          e.kind === 'purchase'
            ? -e.own
            : e.kind === 'income' ||
                e.kind === 'cashback' ||
                e.kind === 'reward-credit' ||
                e.kind === 'refund' ||
                e.kind === 'settle-in'
              ? e.amount
              : e.kind === 'emi-payment'
                ? -e.amount
                : 0
        const gone = voidedAs(e, voided)
        const displayedDay = e.issuerDay ?? e.day
        return (
          <li key={e.id}>
            <button className={'entry-row ' + (gone ? 'voided' : '')} onClick={() => inspect(e)}>
              <span className="entry-icon" style={iconStyle(category?.tint)}>
                {e.kind === 'income' ? (
                  <ArrowDownLeft size={19} />
                ) : e.kind === 'transfer' ? (
                  <ArrowLeftRight size={17} />
                ) : e.kind === 'refund' || e.kind === 'cashback' || e.kind === 'reward-credit' ? (
                  <ArrowUpRight size={18} />
                ) : (
                  <CategoryIcon name={category?.icon} />
                )}
              </span>
              <span className="row-title">
                <strong>{e.label}</strong>
                <small>
                  {gone && <Badge>{voidedNames[gone]}</Badge>} {category?.name ?? entryNames[e.kind]}
                  {e.timeFilled ? ' · time filled in' : ''}
                  {e.shares?.length ? ' · Shared' : ''}
                  <span className="compact-account"> · {account?.name ?? 'Ledger'}</span>
                </small>
              </span>
              {dates && (
                <span className="row-date">
                  <time className="row-day" dateTime={displayedDay}>
                    {dateName(displayedDay)}
                  </time>
                  {e.time && (
                    <time className="row-time" dateTime={e.time}>
                      {e.time}
                    </time>
                  )}
                  {displayedDay !== e.day && (
                    <small className="entry-accounting-day">
                      <span>Counts on</span> <time dateTime={e.day}>{dateName(e.day)}</time>
                    </small>
                  )}
                </span>
              )}
              <span className="row-account">{account?.name ?? '—'}</span>
              <span className="row-amount">
                <Money
                  value={e.kind === 'purchase' ? direct : direct === 0 ? e.amount : direct}
                  className={direct > 0 && !gone ? 'positive' : ''}
                />
                <small>{e.shares?.length && e.kind === 'purchase' ? 'Your share' : entryNames[e.kind]}</small>
              </span>
              <ChevronRight className="row-chevron" size={14} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
function showDialog(dialog: HTMLDialogElement) {
  dialog.showModal()
  dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus()
}
export function Modal({
  title,
  close,
  children,
  className = '',
  role,
  describedBy,
  headerFeedback,
  saving,
}: {
  title: string
  close: () => void
  children: ReactNode
  className?: string
  role?: 'alertdialog'
  describedBy?: string
  headerFeedback?: ReactNode
  saving?: boolean
}) {
  const dialogRef = useRef<HTMLDialogElement>(null),
    unmounting = useRef(false)
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    unmounting.current = false
    showDialog(dialog)
    // Close while still connected so the browser can restore the opener's focus.
    return () => {
      unmounting.current = true
      dialog.close()
    }
  }, [])
  return (
    <dialog
      className={'modal ' + className}
      ref={dialogRef}
      aria-label={title}
      role={role}
      aria-describedby={describedBy}
      onCancel={(event) => {
        // An input picker or a nested dialog can report its own cancellation.
        if (event.target !== event.currentTarget || !event.cancelable) return
        event.preventDefault()
        close()
      }}
      onClose={(event) => {
        const dialog = event.currentTarget
        if (event.target !== dialog || unmounting.current || !dialog.isConnected || dialog.open) return
        // Repeated platform close requests can be non-cancelable. Restore the
        // surface before asking React whether the user's work may be discarded.
        showDialog(dialog)
        close()
      }}
    >
      <div className="modal-inner">
        <header className="modal-head">
          <div>
            <span className="eyebrow">Spendfolio</span>
            <h2>{title}</h2>
            {headerFeedback}
            {saving !== undefined && (
              <span className="caption" role="status">
                {saving ? 'Saving… Please wait.' : ''}
              </span>
            )}
          </div>
          <button type="button" className="icon-button" disabled={saving} onClick={close} aria-label="Close dialog">
            <X size={21} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function errorText(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'This browser is out of storage. Nothing was saved. Make room and retry the same entry.'
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was saved.'
}

/** A read can only answer for its selection and request. Keep a prior successful
 * answer for the same selection during refresh, never after a failed refresh. */
export function useRead<T>(id: string | undefined, version: unknown, read: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => ({ id, version, attempt }), [id, version, attempt])
  const [last, setLast] = useState<{ request: typeof request; value: T }>()
  const [failed, setFailed] = useState<{ request: typeof request; message: string }>()
  const reader = useRef(read)
  useLayoutEffect(() => {
    reader.current = read
  }, [read])
  useLayoutEffect(() => {
    if (request.id === undefined) return
    const controller = new AbortController(),
      run = reader.current
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return
        const value = await run(controller.signal)
        if (!controller.signal.aborted) {
          setLast({ request, value })
          setFailed(undefined)
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setFailed({
            request,
            message: error instanceof Error && error.message ? error.message : 'Could not read the ledger.',
          })
      })
    // Some readers cannot be cancelled; their late result is still ignored.
    return () => controller.abort()
  }, [request])
  const again = useCallback(() => setAttempt((value) => value + 1), [])
  const error = failed?.request === request ? failed.message : undefined
  const available = id !== undefined && last?.request.id === id && failed?.request.id !== id ? last : undefined
  return {
    value: available?.value,
    error,
    loading: id !== undefined && !available && !error,
    updating: !!available && available.request !== request,
    again,
    lastValue: last?.value,
    lastVersion: last?.request.version,
  }
}

export function ReadNotice({
  read,
  loading = 'Reading…',
  updating = 'Updating…',
}: {
  read: ReadStatus
  loading?: string
  updating?: string
}) {
  if (read.error)
    return (
      <div className="notice error">
        <span role="alert">{read.error}</span>{' '}
        <button type="button" className="text-button" onClick={read.again}>
          Try again
        </button>
      </div>
    )
  if (read.loading || read.updating)
    return (
      <p className="muted" role="status">
        {read.loading ? loading : updating}
      </p>
    )
  return null
}

export function Add({ label, click }: { label: string; click: () => void }) {
  return (
    <button className="button primary" onClick={click}>
      <Plus size={18} />
      {label}
    </button>
  )
}
