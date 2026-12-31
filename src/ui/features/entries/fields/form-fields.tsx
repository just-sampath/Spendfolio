import type { EntryField } from '../field-contract'
import { archiveCategoryField, entryField } from '../field-contract'
import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, Users, Wallet } from 'lucide-react'
import type { Account, Funding, Kind } from '../../../../domain/core/model'
import { fmt, newId, rupees, sum } from '../../../../domain/core/math'
import { typedMoney } from './entry-amount'
import { nextBillCards } from '../commands/read'
import { ownAccounts } from '../../../shared/core/arrange'
import { accountLabels } from '../../../shared/core/labels'
import { Field } from '../../../shared/components/panels'
import { FeedbackField } from '../../../shared/components/inline-validation'
import { amountInputProps, NativeAmount, NativePicker } from '../../../shared/components/form-controls'
import type { ScreenProps } from '../../../shared/core/types'
import { IconPicker, TintPicker } from './editor-controls'
import { Button } from '../../../shared/components/button'
import { DateInput, DecimalInput, TextInput, Tick } from '../../../shared/components/inputs'

const opc = (n: number | undefined) => (n !== undefined ? rupees(n) : '')
export const accOpts = (a: Account[]) =>
  a
    .filter((a) => !a.archived)
    .map((a) => (
      <option value={a.id} key={a.id}>
        {a.name} ({accountLabels[a.kind]})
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
export { optionBlank } from '../../../shared/components/form-controls'
export const Picker = NativePicker<EntryField>
export const Amount = NativeAmount<EntryField>

function amountSum(raw: string[]): number | undefined {
  try {
    const parsed = raw.map(typedMoney)
    return parsed.some((n) => n === undefined || n <= 0) ? undefined : sum(parsed as number[])
  } catch {
    return undefined
  }
}
/** One row as typed, so an unfinished amount survives as it stands. */
export interface RowDraft {
  account: string
  amount: string
}
export const asDraft = (rows?: Funding[]): RowDraft[] | undefined =>
  rows?.map((r) => ({ account: r.account, amount: opc(r.amount) }))
export function FundingRows({
  data,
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
  data: Pick<ScreenProps['data'], 'accounts' | 'statements'>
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
      ? nextBillCards(
          data,
          rows.map((id) => sources[id]),
          day,
          nextBill,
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
      <input type="hidden" name={entryField.fundCount} value={rows.length} />
      <div className="form-set-head">
        <span>
          <Wallet size={17} /> {mode === 'purchase' ? 'Paid with' : 'Payment sources'}
        </span>
        {rows.length < 12 && (
          <Button tone="text" onClick={() => setRows([...rows, next.current++])}>
            <Plus size={15} /> Split funding
          </Button>
        )}
      </div>
      {rows.map((id, i) => (
        <div className={'repeat-row ' + (!showAmounts ? 'single-fund' : '')} key={id}>
          <FeedbackField className="repeat-field">
            <Picker
              name={entryField.fundAccount}
              aria-label={'Funding account ' + (i + 1)}
              initial={prefill?.[id]?.account ?? (i === 0 ? initial : '')}
              items={accOpts(ownAccounts(data).filter((a) => permitted.includes(a.kind)))}
              onPick={(account) => setSources((s) => ({ ...s, [id]: account }))}
            />
          </FeedbackField>
          {showAmounts ? (
            <FeedbackField className="repeat-field">
              <DecimalInput
                aria-label={'Funding amount ' + (i + 1)}
                name={entryField.fundValue}
                {...amountInputProps}
                value={amounts[id] ?? ''}
                onChange={(e) => setAmounts((a) => ({ ...a, [id]: e.target.value }))}
                required
              />
            </FeedbackField>
          ) : (
            <input type="hidden" name={entryField.fundValue} value="" />
          )}
          {i > 0 && (
            <Button
              aria-label={'Remove funding source ' + (i + 1)}
              tone="icon"
              onClick={() => setRows(rows.filter((x) => x !== id))}
            >
              <Trash2 size={16} />
            </Button>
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
                ? fmt(total!) + ' fully allocated'
                : remainder > 0
                  ? fmt(remainder) + ' remaining to allocate'
                  : fmt(-remainder) + ' over the expense amount'}
          </p>
        ))}
      {mode === 'payment' && total !== undefined && (
        <p className="allocation-hint" role="status">
          Total payment: {fmt(total)}
        </p>
      )}
      {cards.map((a) => (
        <Tick key={a.id} name={entryField.nextCycle} value={a.id} defaultChecked={nextBill.includes(a.id)}>
          My bank put this on the next {a.name} bill
        </Tick>
      ))}
    </div>
  )
}
export function ShareRows({
  accounts,
  person,
  prefill,
  gross,
}: {
  accounts: ScreenProps['data']['accounts']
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
  if (!accounts.some((a) => a.kind === 'person' && !a.archived))
    return (
      <div className="form-set wide">
        <div className="form-set-head">
          <span>
            <Users size={17} /> Shared cost
          </span>
        </div>
        <input type="hidden" name={entryField.shareCount} value={rows.length} />
        <small>
          {rows.length
            ? 'Unarchive the friend under Shared money before saving these shares.'
            : 'Add someone under Shared money before assigning a share.'}
        </small>
      </div>
    )
  return (
    <div className="form-set wide">
      <div className="form-set-head">
        <span>
          <Users size={17} /> Who will repay you?
        </span>
        {rows.length < 20 && (
          <Button tone="text" onClick={() => setRows([...rows, next.current++])}>
            <Plus size={15} /> Add a friend
          </Button>
        )}
      </div>
      <input type="hidden" name={entryField.shareCount} value={rows.length} />
      {rows.map((id, i) => (
        <div className="repeat-row" key={id}>
          <FeedbackField className="repeat-field">
            <Picker
              name={entryField.sharePerson}
              aria-label={'Friend ' + (i + 1)}
              initial={prefill?.[id]?.account ?? (i === 0 ? person : '')}
              items={peopleOpts(accounts)}
            />
          </FeedbackField>
          <FeedbackField className="repeat-field">
            <DecimalInput
              aria-label={'Friend share ' + (i + 1)}
              name={entryField.shareValue}
              value={amounts[id] ?? ''}
              onChange={(e) => setAmounts((a) => ({ ...a, [id]: e.target.value }))}
              required
              {...amountInputProps}
            />
          </FeedbackField>
          <Button
            aria-label={'Remove friend ' + (i + 1)}
            tone="icon"
            onClick={() => setRows(rows.filter((x) => x !== id))}
          >
            <Trash2 size={16} />
          </Button>
        </div>
      ))}
      {rows.length > 0 && own !== undefined ? (
        <p className={'allocation-hint ' + (own < 0 ? 'allocation-warn' : '')} role="status">
          {own < 0 ? (
            fmt(-own) + ' over the expense amount'
          ) : (
            <>
              Your share: <strong>{fmt(own)}</strong>. Requested repayment: {fmt(total!)}.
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
export function Rows({ day, card = false }: { day: string; card?: boolean }) {
  const [rows, setRows] = useState([0])
  const next = useRef(1)
  return (
    <div className="wide manual-rows">
      <input type="hidden" name={entryField.instCount} value={rows.length} />
      <div className="form-set-head">
        <span>Exact lender rows</span>
        <Button tone="text" onClick={() => rows.length < 360 && setRows([...rows, next.current++])}>
          <Plus size={16} /> Add instalment
        </Button>
      </div>
      {rows.map((id, i) => (
        <div className="manual-row" key={id}>
          <Field label="Due">
            <DateInput name={entryField.instDue} required defaultValue={i === 0 ? day : ''} />
          </Field>
          <Amount label="Principal ₹" name={entryField.instPrincipal} initial={0} />
          <Amount label="Interest ₹" name={entryField.instInterest} initial={0} />
          <Amount label="Fees ₹" name={entryField.instFee} initial={0} />
          {card && (
            <>
              <Amount label="GST on interest ₹" name={entryField.instGst} required={false} />
              <Amount label="GST on fee ₹" name={entryField.instFeeGst} required={false} />
            </>
          )}
          {rows.length > 1 && (
            <Button
              tone="icon"
              aria-label={'Remove instalment ' + (i + 1)}
              onClick={() => setRows(rows.filter((k) => k !== id))}
            >
              <Trash2 size={16} />
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}
export function Categories({ catalog }: { catalog: ScreenProps['data']['catalog'] }) {
  const [rows, setRows] = useState(catalog.categories)
  return (
    <div className="wide edit-categories">
      <input type="hidden" name={entryField.catCount} value={rows.length} />
      <div className="form-set-head">
        <span>Category names, colors and icons</span>
        <Button tone="text" onClick={() => setRows([...rows, { id: newId(), name: '', icon: 'dot', tint: '#dbc9e8' }])}>
          <Plus size={17} /> Add category
        </Button>
      </div>
      {rows.map((row, i) => (
        <fieldset className="category-edit" key={row.id}>
          <legend>{row.name || 'New category ' + (i + 1)}</legend>
          <input type="hidden" name={entryField.catId} value={row.id} />
          <Field label="Category name">
            <TextInput name={entryField.catName} required maxLength={80} defaultValue={row.name} />
          </Field>
          <Tick name={archiveCategoryField(row.id)} defaultChecked={row.archived}>
            Archive
          </Tick>
          <TintPicker
            name={entryField.catColor}
            label={(row.name || 'New category ' + (i + 1)) + ' colour'}
            initial={row.tint}
            compact
          />
          <IconPicker
            name={entryField.catIcon}
            label={(row.name || 'New category ' + (i + 1)) + ' icon'}
            initial={row.icon}
          />
        </fieldset>
      ))}
    </div>
  )
}

export const finance = (label: string, name: EntryField, initial?: number) => (
  <Field label={label}>
    <DecimalInput required name={name} defaultValue={initial === undefined ? '' : rupees(initial)} />
  </Field>
)
