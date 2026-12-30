import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Command, Attachment, SimpleCommand, Installment } from '../../../domain/model'
import { holdingKinds, liquidKinds } from '../../../domain/model'
import {
  addMonths,
  dateName,
  dayInUse,
  fmt,
  localTime,
  must,
  newId,
  parseMoney,
  principalLeft,
  rupees,
} from '../../../domain/math'
import { taxOn } from '../../../domain/card-emi'
import { MAX_RECEIPT, receiptTypes } from '../../../data/repository'
import { ownAccounts } from '../../shared/arrange'
import { Field } from '../../shared/components/panels'
import { Modal } from '../../shared/components/dialog'
import { errorText } from '../../shared/errors'
import { OwedCheck, owes, signHint, typedMoney } from './owed-check'
import type { BeginEditorSave, FormRequest, ScreenProps } from '../../shared/types'

interface Props {
  p: ScreenProps
  req: FormRequest
  close: () => void
  after: (s: string) => void
  beginSave: BeginEditorSave
  saving: boolean
}
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
const val = (f: FormData, k: string) => parseMoney(text(f, k))
const finance = (label: string, name: string, initial?: number) => (
  <Field label={label}>
    <input required name={name} inputMode="decimal" defaultValue={initial === undefined ? '' : rupees(initial)} />
  </Field>
)
const powerTitles: Record<'reconcile' | 'batch' | 'receipt-add' | 'requote', string> = {
  reconcile: 'Reconcile account',
  batch: 'Batch manual entry',
  'receipt-add': 'Attach a receipt',
  requote: 'Change remaining instalments',
}
export default function PowerForms({ p, req, close, after, beginSave, saving }: Props) {
  const day = p.day,
    [operation] = useState(newId),
    [problem, setProblem] = useState(''),
    [busy, setBusy] = useState(false)
  const next = useRef(2),
    [rows, setRows] = useState([0, 1])
  const account = p.data.accounts.find((a) => a.id === req.account),
    plan = p.data.plans.find((a) => a.id === req.id)
  const [reported, setReported] = useState(account ? rupees(account.balance) : '')
  const [pendingRows, setPendingRows] = useState<Installment[]>(() => plan?.installments.filter((r) => !r.actual) ?? [])
  const addRow = () =>
    setPendingRows((list) => {
      const last = list.at(-1)
      return [
        ...list,
        {
          id: operation + ':' + next.current++,
          due: last
            ? addMonths(
                last.due,
                1,
                dayInUse(
                  last.due,
                  [...(plan?.installments ?? []), ...list].map((r) => r.due),
                ),
              )
            : day,
          principal: 0,
          interest: 0,
          fee: 0,
          interestGst: 0,
          feeGst: 0,
          paidPrincipal: 0,
          paidInterest: 0,
          paidFee: 0,
        },
      ]
    })
  const categories = p.data.catalog.categories.filter((c) => !c.archived)
  const validAccounts = ownAccounts(p.data).filter(
    (a) => !a.archived && [...liquidKinds, 'card', 'loan', ...holdingKinds].includes(a.kind),
  )
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const release = beginSave()
    if (!release) return
    setBusy(true)
    setProblem('')
    try {
      const f = new FormData(event.currentTarget)
      let attachment: Attachment | undefined, command: Command
      const meta = {
        id: operation,
        label: powerTitles[req.kind as keyof typeof powerTitles],
        day: text(f, 'day') || day,
        ...(req.kind === 'reconcile' ? { time: text(f, 'time'), manual: true } : {}),
        note: text(f, 'note') || undefined,
      }
      if (req.kind === 'reconcile') {
        must(account, 'Choose an account.')
        command = { ...meta, type: 'reconcile', account: account.id, reported: val(f, 'reported') }
      } else if (req.kind === 'receipt-add') {
        const file = f.get('receipt')
        must(
          req.source &&
            file instanceof File &&
            file.size &&
            file.size <= MAX_RECEIPT &&
            receiptTypes.includes(file.type),
          'Choose a JPEG, PNG, WebP or PDF receipt under 5 MiB.',
        )
        attachment = {
          id: 'receipt:' + operation,
          name: file.name,
          mime: file.type,
          bytes: new Uint8Array(await file.arrayBuffer()),
        }
        command = {
          ...meta,
          type: 'receipt-add',
          entry: req.source.id,
          attachment: attachment.id,
          receipt: attachment.id,
        }
      } else if (req.kind === 'requote') {
        must(plan?.cardTerms, 'Choose a card plan.')
        const installments: Installment[] = pendingRows.map((row) => ({
          id: row.id,
          due: text(f, 'due-' + row.id),
          principal: val(f, 'principal-' + row.id),
          interest: val(f, 'interest-' + row.id),
          fee: val(f, 'fee-' + row.id),
          interestGst: val(f, 'tax-' + row.id),
          feeGst: val(f, 'fee-tax-' + row.id),
          paidPrincipal: 0,
          paidInterest: 0,
          paidFee: 0,
        }))
        command = {
          ...meta,
          type: 'requote',
          plan: plan.id,
          installments,
          certainty: text(f, 'certainty') === 'estimated' ? 'estimated' : 'exact',
        }
      } else {
        const postings: SimpleCommand[] = rows.map((id, i) => {
          const item = {
            id: operation + ':' + i,
            day: text(f, 'day-' + id),
            time: text(f, 'time-' + id),
            manual: true,
            label: text(f, 'label-' + id),
          }
          const amount = val(f, 'amount-' + id),
            account = text(f, 'account-' + id),
            kind = text(f, 'kind-' + id)
          if (kind === 'income') return { ...item, type: 'income', amount, account }
          if (kind === 'transfer') return { ...item, type: 'transfer', amount, from: account, to: text(f, 'to-' + id) }
          return {
            ...item,
            type: 'purchase',
            funding: [{ account, amount }],
            category: text(f, 'category-' + id),
            shares: [],
          }
        })
        command = { ...meta, type: 'batch', postings }
      }
      await p.ledger.command(command, attachment)
    } catch (e) {
      setProblem(errorText(e))
      setBusy(false)
      return
    } finally {
      release()
    }
    after(
      req.kind === 'batch'
        ? 'All batch entries saved together'
        : req.kind === 'receipt-add'
          ? 'Encrypted attachment saved'
          : 'Saved to your audit history',
    )
  }
  const accountOptions = validAccounts.map((a) => (
    <option value={a.id} key={a.id}>
      {a.name}
    </option>
  ))
  return (
    <Modal title={powerTitles[req.kind as keyof typeof powerTitles]} close={close} saving={saving}>
      <form autoComplete="off" className="entry-form" onSubmit={submit}>
        <fieldset className="form-grid editor-fields" disabled={saving}>
          {req.kind === 'reconcile' && (
            <>
              <p className="notice wide">
                {account?.name} · Current recorded balance {fmt(account?.balance ?? 0)}. Enter the actual confirmed
                balance; Spendfolio records only the difference as a separate audited adjustment.
              </p>
              <Field label="Confirmed balance (₹)" hint={owes(account?.kind) ? signHint : undefined}>
                <input
                  required
                  name="reported"
                  inputMode="decimal"
                  value={reported}
                  onChange={(e) => setReported(e.target.value)}
                />
              </Field>
              {account && (
                <OwedCheck kind={account.kind} value={typedMoney(reported)} was={account.balance} flip={setReported} />
              )}
              <Field label="Effective date">
                <input type="date" name="day" defaultValue={day} max={day} required />
              </Field>
              <Field label="Time">
                <input type="time" name="time" defaultValue={localTime()} required />
              </Field>
              <Field label="Why or source of reconciliation" wide>
                <textarea
                  name="note"
                  required
                  rows={2}
                  placeholder="Bank statement, cash count, or actual reported balance"
                />
              </Field>
            </>
          )}
          {req.kind === 'receipt-add' && (
            <>
              <p className="notice wide">
                Attach a receipt to {req.source?.label}. Stored encrypted on this device only; bytes are loaded when you
                choose to view them.
              </p>
              <Field label="Receipt file" wide>
                <input required type="file" name="receipt" accept={receiptTypes.join(',')} />
              </Field>
            </>
          )}
          {req.kind === 'requote' && (
            <>
              <p className="notice wide">
                Unposted principal must total {fmt(plan ? principalLeft(plan) : 0)}. Actual issuer postings stay
                unchanged; old forecast rows are kept in history.
              </p>
              <Field label="Source" wide>
                <select name="certainty" defaultValue="exact">
                  <option value="exact">Confirmed lender schedule</option>
                  <option value="estimated">Updated estimate</option>
                </select>
              </Field>
              {pendingRows.map((row, i) => (
                <fieldset className="wide schedule-editor" key={row.id}>
                  <legend>
                    Instalment {i + 1} · {dateName(row.due, true)}
                  </legend>
                  <Field label="Due date">
                    <input required type="date" name={'due-' + row.id} defaultValue={row.due} />
                  </Field>
                  {finance('Remaining principal (₹)', 'principal-' + row.id, row.principal)}
                  {finance('Interest (₹)', 'interest-' + row.id, row.interest)}
                  {finance(
                    'Interest GST (₹)',
                    'tax-' + row.id,
                    row.interestGst ?? taxOn(row.interest, plan?.cardTerms?.gstBps ?? 0),
                  )}
                  {finance('Fee (₹)', 'fee-' + row.id, row.fee)}
                  {finance(
                    'Fee GST (₹)',
                    'fee-tax-' + row.id,
                    row.feeGst ?? taxOn(row.fee, plan?.cardTerms?.gstBps ?? 0),
                  )}
                  {pendingRows.length > 1 && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setPendingRows((list) => list.filter((x) => x.id !== row.id))}
                    >
                      Remove instalment {i + 1}
                    </button>
                  )}
                </fieldset>
              ))}
              {pendingRows.length < 360 && (
                <button type="button" className="button secondary wide" onClick={addRow}>
                  Add an instalment
                </button>
              )}
            </>
          )}
          {req.kind === 'batch' && (
            <>
              <p className="notice wide">
                Record up to 25 actual expenses, income or account transfers at once. Every row is validated and saved
                together, or nothing changes. Add splits and receipt files separately.
              </p>
              {rows.map((id, i) => (
                <BatchRow
                  key={id}
                  id={id}
                  number={i + 1}
                  day={day}
                  options={accountOptions}
                  categories={categories}
                  remove={() => setRows(rows.filter((x) => x !== id))}
                  removable={rows.length > 1}
                />
              ))}
              {rows.length < 25 && (
                <button
                  className="button secondary wide"
                  type="button"
                  onClick={() => setRows([...rows, next.current++])}
                >
                  Add another row
                </button>
              )}
            </>
          )}
        </fieldset>
        <div className="modal-foot form-feedback">
          {problem && (
            <div className="notice error" role="alert">
              {problem}
            </div>
          )}
          <div className="save-actions">
            <p>Only confirmed, on-device records</p>
            <button type="button" className="button secondary" disabled={saving || busy} onClick={close}>
              Cancel
            </button>
            <button className="button primary" disabled={saving || busy}>
              {busy
                ? 'Saving…'
                : req.kind === 'batch'
                  ? 'Save batch'
                  : req.kind === 'reconcile'
                    ? 'Confirm reconciliation'
                    : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
function BatchRow({
  id,
  number,
  day,
  options,
  categories,
  remove,
  removable,
}: {
  id: number
  number: number
  day: string
  options: React.ReactNode
  categories: { id: string; name: string }[]
  remove: () => void
  removable: boolean
}) {
  const [kind, setKind] = useState('purchase')
  return (
    <fieldset className="wide batch-row">
      <legend>Posting {number}</legend>
      <Field label={'Type ' + number}>
        <select name={'kind-' + id} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="purchase">Expense</option>
          <option value="income">Income</option>
          <option value="transfer">Transfer</option>
        </select>
      </Field>
      <Field label={'Date ' + number}>
        <input required type="date" name={'day-' + id} defaultValue={day} max={day} />
      </Field>
      <Field label={'Time ' + number}>
        <input type="time" name={'time-' + id} defaultValue={localTime()} required />
      </Field>
      <Field label={'Description ' + number} wide>
        <input required name={'label-' + id} maxLength={100} />
      </Field>
      {finance('Amount ' + number + ' (₹)', 'amount-' + id)}
      <Field label={'Account ' + number}>
        <select required name={'account-' + id}>
          <option value="">Choose…</option>
          {options}
        </select>
      </Field>
      {kind === 'purchase' && (
        <Field label={'Category ' + number}>
          <select required name={'category-' + id}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {kind === 'transfer' && (
        <Field label={'To account ' + number}>
          <select required name={'to-' + id}>
            <option value="">Choose…</option>
            {options}
          </select>
        </Field>
      )}
      {removable && (
        <button type="button" className="text-button" onClick={remove}>
          Remove posting {number}
        </button>
      )}
    </fieldset>
  )
}
