import { typedMoney } from '../../fields/entry-amount'
import { entryField } from '../../field-contract'
import { useState } from 'react'
import { localTime, rupees } from '../../../../../domain/core/math'
import { OwedCheck, owes, signHint } from '../../fields/owed-check'
import { Field, Money } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { reconcileCommand } from '../../commands/tools'
import { DateInput, DecimalInput, TextArea, TimeInput } from '../../../../shared/components/inputs'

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
          {account?.name} · Current recorded balance <Money value={account?.balance ?? 0} />. Enter the actual confirmed
          balance; Spendfolio records only the difference as a separate audited adjustment.
        </p>
        <Field label="Confirmed balance (₹)" hint={owes(account?.kind) ? signHint : undefined}>
          <DecimalInput
            required
            name={entryField.reported}
            value={reported}
            onChange={(e) => setReported(e.target.value)}
          />
        </Field>
        {account && (
          <OwedCheck kind={account.kind} value={typedMoney(reported)} was={account.balance} flip={setReported} />
        )}
        <Field label="Effective date">
          <DateInput name={entryField.day} defaultValue={day} max={day} required />
        </Field>
        <Field label="Time">
          <TimeInput name={entryField.time} defaultValue={localTime()} required />
        </Field>
        <Field label="Why or source of reconciliation" wide>
          <TextArea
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
