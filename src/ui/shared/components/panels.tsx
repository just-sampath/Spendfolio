import { cloneElement, isValidElement, useId } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  Banknote,
  BriefcaseBusiness,
  CircleDollarSign,
  CreditCard,
  FolderOpen,
  Heart,
  Landmark,
  Plus,
  ShieldCheck,
  Wallet,
} from 'lucide-react'
import type { Account } from '../../../domain/core/model'
import { fmt } from '../../../domain/core/math'
import { Button } from './button'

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
export function Section({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <header className="section-head">
      <div>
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
  caption,
  action,
}: {
  className?: string
  children: ReactNode
  title?: string
  caption?: string
  action?: ReactNode
}) {
  return (
    <section className={'panel ' + className}>
      {(title || action) && (
        <header className="panel-head">
          <div>{title && <h2>{title}</h2>}</div>
          {action}
        </header>
      )}
      {caption && <p className="caption panel-caption">{caption}</p>}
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
  /** The whole row, or only on a phone, where half a row would cut the choices in a list. */
  wide?: boolean | 'phone'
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
    <label className={'field ' + (wide === 'phone' ? 'wide-phone' : wide ? 'wide' : '')} htmlFor={id + '-control'}>
      <span id={id + '-caption'}>{label}</span>
      {controlled}
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </label>
  )
}
export function Badge({ children, tone = 'soft' }: { children: ReactNode; tone?: 'soft' | 'green' | 'amber' | 'ink' }) {
  return <span className={'badge ' + tone}>{children}</span>
}
/** A `large` amount takes its size from its card, so that it stays on one line whatever its length. */
export function Money({ value, className = '', large }: { value: number; className?: string; large?: boolean }) {
  const text = fmt(value)
  return (
    <span
      className={'money ' + (large ? 'large ' : '') + className}
      style={large ? ({ '--length': text.length } as CSSProperties) : undefined}
    >
      {text}
    </span>
  )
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
/** Yellow marks the one main action of a page. A second one beside it is `tone="secondary"`. */
export function Add({
  label,
  click,
  tone = 'primary',
}: {
  label: string
  click: () => void
  tone?: 'primary' | 'secondary'
}) {
  return (
    <Button tone={tone} onClick={click}>
      <Plus size={18} />
      {label}
    </Button>
  )
}
