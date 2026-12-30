import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { Plus, Trash2, Users, Wallet } from 'lucide-react'
import type { Account, Funding, Kind } from '../../../domain/model'
import { fmt, newId, parseMoney, rupees, sum } from '../../../domain/math'
import { typedMoney } from './owed-check'
import { nearClose } from '../../../data/card-activity'
import { ownAccounts } from '../../shared/arrange'
import { accountLabels } from '../../shared/labels'
import { Field } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/types'
import { IconPicker, TintPicker } from './editor-controls'

export const value = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
export const optional = (f: FormData, k: string) => value(f, k) || undefined
export const amount = (f: FormData, k: string) => parseMoney(value(f, k))
export const number = (f: FormData, k: string) => Number(value(f, k))
const opc = (n: number | undefined) => (n !== undefined ? rupees(n) : '')
export const select = (f: FormData, k: string) => value(f, k)
export const tags = (f: FormData) =>
  value(f, 'tags')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
const moneyProps = { inputMode: 'decimal' as const, placeholder: '0.00', pattern: '-?[0-9,]+([.][0-9]{1,2})?' }
export const accOpts = (a: Account[]) =>
  a
    .filter((a) => !a.archived)
    .map((a) => (
      <option value={a.id} key={a.id}>
        {a.name} · {accountLabels[a.kind]}
      </option>
    ))
export const peopleOpts = (a: Account[]) =>
  a
    .filter((a) => !a.archived && a.kind === 'person')
    .map((a) => (
      <option value={a.id} key={a.id}>
        {a.name}
      </option>
    ))
export const optionBlank = <option value="">Choose…</option>
export function Picker({
  items,
  name,
  initial = '',
  selected,
  required = true,
  onPick,
  ...access
}: {
  items: ReactNode
  name: string
  initial?: string
  selected?: string
  required?: boolean
  onPick?: (value: string) => void
  id?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-label'?: string
}) {
  return (
    <select
      {...access}
      name={name}
      {...(selected === undefined ? { defaultValue: initial } : { value: selected, 'data-live': '' })}
      required={required}
      onChange={onPick && ((e) => onPick(e.target.value))}
    >
      {required ? optionBlank : <option value="">None</option>}
      {items}
    </select>
  )
}
function amountSum(raw: string[]): number | undefined {
  try {
    const parsed = raw.map(typedMoney)
    return parsed.some((n) => n === undefined || n <= 0) ? undefined : sum(parsed as number[])
  } catch {
    return undefined
  }
}
export function Amount({
  label,
  name,
  initial,
  required = true,
  suffix,
  prominent = false,
  onValue,
  inputRef,
  error,
}: {
  label: string
  name: string
  initial?: number
  required?: boolean
  suffix?: string
  prominent?: boolean
  onValue?: (raw: string) => void
  inputRef?: Ref<HTMLInputElement>
  error?: string
}) {
  const id = useId()
  const input = (
    <input
      ref={inputRef}
      name={name}
      {...moneyProps}
      placeholder={prominent ? '—' : moneyProps.placeholder}
      defaultValue={opc(initial)}
      required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? id : undefined}
      onInput={(e) => onValue?.(e.currentTarget.value)}
    />
  )
  const field = (
    <Field label={label} hint={suffix}>
      {input}
    </Field>
  )
  return prominent ? (
    <div className="fast-amount wide">
      {field}
      {error && (
        <p className="field-error" id={id} role="alert">
          {error}
        </p>
      )}
    </div>
  ) : (
    field
  )
}
export function entryAmountError(raw: string, mode: string) {
  if (!raw.trim()) return 'Enter an amount.'
  const n = typedMoney(raw)
  if (n === undefined) return 'Enter an amount with no more than two decimal places.'
  if (mode === 'valuation') return n < 0 ? 'Enter zero or a positive value.' : ''
  if (mode === 'adjustment') return n === 0 ? 'Enter a non-zero change.' : ''
  return n <= 0 ? 'Enter an amount greater than zero.' : ''
}
/** One row as typed, so an unfinished amount survives as it stands. */
export interface RowDraft {
  account: string
  amount: string
}
export const asDraft = (rows?: Funding[]): RowDraft[] | undefined =>
  rows?.map((r) => ({ account: r.account, amount: opc(r.amount) }))
export function FundingRows({
  p,
  mode,
  initial,
  permitted,
  firstAmount,
  prefill,
  gross,
  day,
  nextBill = [],
  onTotal,
}: {
  p: ScreenProps
  mode: 'purchase' | 'payment'
  initial?: string
  permitted: Kind[]
  firstAmount?: number
  prefill?: RowDraft[]
  gross?: number
  day?: string
  nextBill?: readonly string[]
  onTotal?: (n: number | undefined) => void
}) {
  const start = prefill?.length ? prefill.map((_, i) => i) : [0]
  const [rows, setRows] = useState(start)
  const next = useRef(start.length)
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(start.map((id) => [id, prefill?.[id]?.amount ?? (id === 0 ? opc(firstAmount) : '')])),
  )
  const [sources, setSources] = useState<Record<number, string>>(() =>
    Object.fromEntries(start.map((id) => [id, prefill?.[id]?.account ?? (id === 0 ? (initial ?? '') : '')])),
  )
  const cards =
    mode === 'purchase'
      ? p.data.accounts.filter(
          (a) =>
            a.kind === 'card' &&
            rows.some((id) => sources[id] === a.id) &&
            (nextBill.includes(a.id) || (day && nearClose(a, p.data.statements, day))),
        )
      : []
  const showAmounts = mode === 'payment' || rows.length > 1
  const total = showAmounts ? amountSum(rows.map((id) => amounts[id] ?? '')) : gross
  useEffect(() => {
    onTotal?.(total)
  }, [onTotal, total])
  const remainder = mode === 'purchase' && gross !== undefined && total !== undefined ? gross - total : undefined
  return (
    <div className={'form-set wide ' + (mode === 'purchase' ? 'fast-funding' : '')}>
      <div className="form-set-head">
        <span>
          <Wallet size={17} /> {mode === 'purchase' ? 'Paid with' : 'Payment sources'}
        </span>
        {rows.length < 12 && (
          <button type="button" className="text-button" onClick={() => setRows([...rows, next.current++])}>
            <Plus size={15} /> Split funding
          </button>
        )}
      </div>
      {rows.map((id, i) => (
        <div className={'repeat-row ' + (!showAmounts ? 'single-fund' : '')} key={id}>
          <Picker
            name="fund-account"
            aria-label={'Funding account ' + (i + 1)}
            initial={prefill?.[id]?.account ?? (i === 0 ? initial : '')}
            items={accOpts(ownAccounts(p.data).filter((a) => permitted.includes(a.kind)))}
            onPick={(account) => setSources((s) => ({ ...s, [id]: account }))}
          />
          {showAmounts ? (
            <input
              aria-label={'Funding amount ' + (i + 1)}
              name="fund-value"
              {...moneyProps}
              value={amounts[id] ?? ''}
              onChange={(e) => setAmounts((a) => ({ ...a, [id]: e.target.value }))}
              required
            />
          ) : (
            <input type="hidden" name="fund-value" value="" />
          )}
          {i > 0 && (
            <button
              type="button"
              aria-label={'Remove funding source ' + (i + 1)}
              className="icon-button"
              onClick={() => setRows(rows.filter((x) => x !== id))}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
      {mode === 'purchase' &&
        (rows.length === 1 ? (
          <small>One account covers the full amount.</small>
        ) : (
          <p
            className={'allocation-hint ' + (remainder !== undefined && remainder !== 0 ? 'allocation-warn' : '')}
            role="status"
          >
            {remainder === undefined
              ? 'Enter the exact amount from each account; all sources must add up to the expense.'
              : remainder === 0
                ? 'Fully allocated · ' + fmt(total!)
                : remainder > 0
                  ? fmt(remainder) + ' remaining to allocate'
                  : fmt(-remainder) + ' over the expense amount'}
          </p>
        ))}
      {mode === 'payment' && total !== undefined && (
        <p className="allocation-hint" role="status">
          Total payment · {fmt(total)}
        </p>
      )}
      {cards.map((a) => (
        <label className="check" key={a.id}>
          <input type="checkbox" name="next-cycle" value={a.id} defaultChecked={nextBill.includes(a.id)} /> My bank put
          this on the next {a.name} bill
        </label>
      ))}
    </div>
  )
}
export function ShareRows({
  p,
  person,
  prefill,
  gross,
}: {
  p: ScreenProps
  person?: string
  prefill?: RowDraft[]
  gross?: number
}) {
  const start = prefill?.length ? prefill.map((_, i) => i) : person ? [0] : []
  const [rows, setRows] = useState(start)
  const next = useRef(start.length || 1)
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(start.map((id) => [id, prefill?.[id]?.amount ?? ''])),
  )
  const total = amountSum(rows.map((id) => amounts[id] ?? ''))
  const own = gross !== undefined && total !== undefined ? gross - total : undefined
  if (!p.data.accounts.some((a) => a.kind === 'person' && !a.archived))
    return (
      <div className="form-set wide">
        <div className="form-set-head">
          <span>
            <Users size={17} /> Shared cost
          </span>
        </div>
        <small>Add someone under Shared money before assigning a share.</small>
      </div>
    )
  return (
    <div className="form-set wide">
      <div className="form-set-head">
        <span>
          <Users size={17} /> Who will repay you?
        </span>
        {rows.length < 20 && (
          <button type="button" className="text-button" onClick={() => setRows([...rows, next.current++])}>
            <Plus size={15} /> Add a friend
          </button>
        )}
      </div>
      {rows.map((id, i) => (
        <div className="repeat-row" key={id}>
          <Picker
            name="share-person"
            aria-label={'Friend ' + (i + 1)}
            initial={prefill?.[id]?.account ?? (i === 0 ? person : '')}
            items={peopleOpts(p.data.accounts)}
          />
          <input
            aria-label={'Friend share ' + (i + 1)}
            name="share-value"
            value={amounts[id] ?? ''}
            onChange={(e) => setAmounts((a) => ({ ...a, [id]: e.target.value }))}
            required
            {...moneyProps}
          />
          <button
            aria-label={'Remove friend ' + (i + 1)}
            type="button"
            className="icon-button"
            onClick={() => setRows(rows.filter((x) => x !== id))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      {rows.length > 0 && own !== undefined ? (
        <p className={'allocation-hint ' + (own < 0 ? 'allocation-warn' : '')} role="status">
          {own < 0 ? (
            fmt(-own) + ' over the expense amount'
          ) : (
            <>
              Your share <strong>{fmt(own)}</strong> · Requested repayment {fmt(total!)}
            </>
          )}
        </p>
      ) : (
        <small>
          Enter the amount each friend will actually repay (any amount or ratio). Any unrequested amount stays part of
          your personal expense.
        </small>
      )}
    </div>
  )
}
export function readFunding(f: FormData, fallback?: number): Funding[] {
  const values = f.getAll('fund-value').map((o) => String(o).trim())
  return f
    .getAll('fund-account')
    .map((a, i) => ({ account: String(a), amount: values[i] ? parseMoney(values[i]) : (fallback ?? 0) }))
}
export function Rows({ day, card = false }: { day: string; card?: boolean }) {
  const [rows, setRows] = useState([0])
  const next = useRef(1)
  return (
    <div className="wide manual-rows">
      <div className="form-set-head">
        <span>Exact lender rows</span>
        <button
          className="text-button"
          type="button"
          onClick={() => rows.length < 360 && setRows([...rows, next.current++])}
        >
          <Plus size={16} /> Add installment
        </button>
      </div>
      {rows.map((id, i) => (
        <div className="manual-row" key={id}>
          <Field label="Due">
            <input name="inst-due" type="date" required defaultValue={i === 0 ? day : ''} />
          </Field>
          <Amount label="Principal ₹" name="inst-principal" initial={0} />
          <Amount label="Interest ₹" name="inst-interest" initial={0} />
          <Amount label="Fees ₹" name="inst-fee" initial={0} />
          {card && (
            <>
              <Amount label="GST on interest ₹" name="inst-gst" required={false} />
              <Amount label="GST on fee ₹" name="inst-fee-gst" required={false} />
            </>
          )}
          {rows.length > 1 && (
            <button
              className="icon-button"
              type="button"
              aria-label={'Remove installment ' + (i + 1)}
              onClick={() => setRows(rows.filter((k) => k !== id))}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
export function Categories({ p }: { p: ScreenProps }) {
  const [rows, setRows] = useState(p.data.catalog.categories)
  return (
    <div className="wide edit-categories">
      <div className="form-set-head">
        <span>Category names, colors and icons</span>
        <button
          className="text-button"
          type="button"
          onClick={() => setRows([...rows, { id: newId(), name: '', icon: 'dot', tint: '#dbc9e8' }])}
        >
          <Plus size={17} /> Add category
        </button>
      </div>
      {rows.map((row, i) => (
        <fieldset className="category-edit" key={row.id}>
          <legend>{row.name || 'New category ' + (i + 1)}</legend>
          <input type="hidden" name="cat-id" value={row.id} />
          <Field label="Category name">
            <input name="cat-name" required maxLength={80} defaultValue={row.name} />
          </Field>
          <label className="check">
            <input type="checkbox" name={'archive-' + row.id} defaultChecked={row.archived} /> Archive
          </label>
          <TintPicker
            name="cat-color"
            label={(row.name || 'New category ' + (i + 1)) + ' color'}
            initial={row.tint}
            compact
          />
          <IconPicker name="cat-icon" label={(row.name || 'New category ' + (i + 1)) + ' icon'} initial={row.icon} />
        </fieldset>
      ))}
    </div>
  )
}
