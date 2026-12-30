import { typedMoney } from '../entry-amount'
import { entryField } from '../field-contract'
import { useState } from 'react'
import { fmt, localTime, rupees } from '../../../../domain/math'
import { OwedCheck, owes, signHint } from '../owed-check'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { reconcileCommand } from '../commands/tools'

export function ReconcileForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'reconcile' }>>
  label: string
}) {
  const { p, req } = form
  const day = p.day
  const title = 'Reconcile account'
  const base = { ...useFormBase(p, title), day }
  const account = p.data.accounts.find((a) => a.id === req.account)
  const [reported, setReported] = useState(account ? rupees(account.balance) : '')

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Confirm reconciliation"
      saved="Saved to your audit history"
      command={(f) => reconcileCommand(f, base, account)}
      footer="Only confirmed, on-device records"
    >
      {' '}
      <>
        <p className="notice wide">
          {account?.name} · Current recorded balance {fmt(account?.balance ?? 0)}. Enter the actual confirmed balance;
          Spendfolio records only the difference as a separate audited adjustment.
        </p>
        <Field label="Confirmed balance (₹)" hint={owes(account?.kind) ? signHint : undefined}>
          <input
            required
            name={entryField.reported}
            inputMode="decimal"
            value={reported}
            onChange={(e) => setReported(e.target.value)}
          />
        </Field>
        {account && (
          <OwedCheck kind={account.kind} value={typedMoney(reported)} was={account.balance} flip={setReported} />
        )}
        <Field label="Effective date">
          <input type="date" name={entryField.day} defaultValue={day} max={day} required />
        </Field>
        <Field label="Time">
          <input type="time" name={entryField.time} defaultValue={localTime()} required />
        </Field>
        <Field label="Why or source of reconciliation" wide>
          <textarea
            name={entryField.note}
            required
            rows={2}
            placeholder="Bank statement, cash count, or actual reported balance"
          />
        </Field>
      </>
    </FormShell>
  )
}
