import { entryField, scheduleField } from '../../field-contract'
import { finance } from '../../fields/form-fields'
import { useRef, useState } from 'react'
import { dateName, fmt, principalLeft, addMonths, dayInUse } from '../../../../../domain/core/math'
import { taxOn } from '../../../../../domain/cards/card-emi'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { Installment } from '../../../../../domain/core/model'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { requoteCommand } from '../../commands/repayments'
import { Button } from '../../../../shared/components/button'
import { DateInput, Select } from '../../../../shared/components/inputs'

export function RequoteForm({ form }: { form: FormProps<Extract<FormRequest, { kind: 'requote' }>>; label: string }) {
  const { p, req } = form
  const day = p.day
  const title = 'Change remaining instalments'
  const base = { ...useFormBase(p, title), day }
  const next = useRef(2)
  const plan = p.data.plans.find((a) => a.id === req.id)
  const [pendingRows, setPendingRows] = useState<Installment[]>(() => plan?.installments.filter((r) => !r.actual) ?? [])
  const addRow = () =>
    setPendingRows((list) => {
      const last = list.at(-1)
      return [
        ...list,
        {
          id: base.operation + ':' + next.current++,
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

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Save"
      saved="Saved to your audit history"
      command={(f) => requoteCommand(f, base, pendingRows, plan)}
      footer="Only confirmed, on-device records"
    >
      {' '}
      <>
        <p className="notice wide">
          Unposted principal must total {fmt(plan ? principalLeft(plan) : 0)}. Actual issuer postings stay unchanged;
          old forecast rows are kept in history.
        </p>
        <Field label="Source" wide>
          <Select name={entryField.certainty} defaultValue="exact">
            <option value="exact">Confirmed lender schedule</option>
            <option value="estimated">Updated estimate</option>
          </Select>
        </Field>
        {pendingRows.map((row, i) => (
          <fieldset className="wide schedule-editor" key={row.id}>
            <legend>
              Instalment {i + 1} · {dateName(row.due, true)}
            </legend>
            <Field label="Due date">
              <DateInput required name={scheduleField('due', row.id)} defaultValue={row.due} />
            </Field>
            {finance('Remaining principal (₹)', scheduleField('principal', row.id), row.principal)}
            {finance('Interest (₹)', scheduleField('interest', row.id), row.interest)}
            {finance(
              'Interest GST (₹)',
              scheduleField('tax', row.id),
              row.interestGst ?? taxOn(row.interest, plan?.cardTerms?.gstBps ?? 0),
            )}
            {finance('Fee (₹)', scheduleField('fee', row.id), row.fee)}
            {finance(
              'Fee GST (₹)',
              scheduleField('fee-tax', row.id),
              row.feeGst ?? taxOn(row.fee, plan?.cardTerms?.gstBps ?? 0),
            )}
            {pendingRows.length > 1 && (
              <Button tone="text" onClick={() => setPendingRows((list) => list.filter((x) => x.id !== row.id))}>
                Remove instalment {i + 1}
              </Button>
            )}
          </fieldset>
        ))}
        {pendingRows.length < 360 && (
          <Button className="wide" onClick={addRow}>
            Add an instalment
          </Button>
        )}
      </>
    </FormShell>
  )
}
