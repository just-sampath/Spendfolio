import { moneyInput } from '../reward-fields'
import { useState, useEffect } from 'react'
import { rupees } from '../../../../domain/math'
import { errorText } from '../../../shared/errors'
import { Field } from '../../../shared/components/panels'
import type { FormRequest } from '../../../shared/types'
import type { CashbackExpectation } from '../../../../domain/model'
import type { FormProps } from './form-shell'
import { useFormBase, FormShell } from './form-shell'
import { expectedCashbackCommand } from '../commands/rewards'

export function ExpectedCashbackForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'cashback-expectation' }>>
  label: string
}) {
  const { p, req } = form
  const title = 'Expected cashback'
  const base = { ...useFormBase(p, title), day: p.day }
  const [problem, setProblem] = useState('')
  const [expectation, setExpectation] = useState<CashbackExpectation>(),
    [loading, setLoading] = useState(true)
  useEffect(() => {
    if (req.kind === 'cashback-expectation' && req.purchase)
      p.ledger
        .document<CashbackExpectation>('cashback-expectation:' + req.purchase)
        .then(setExpectation)
        .catch((e) => setProblem(errorText(e)))
        .finally(() => setLoading(false))
  }, [p.ledger, req.kind, req.purchase])

  return (
    <FormShell
      form={form}
      title={title}
      ready={!loading}
      action="Save"
      saved="Saved to your money book"
      command={(f) => expectedCashbackCommand(f, base, req.purchase)}
      footer="On-device records only"
    >
      {problem && (
        <div className="notice error" role="alert">
          {problem}
        </div>
      )}
      {loading ? (
        <p role="status">Reading expectation…</p>
      ) : (
        <>
          <p className="notice wide">
            An expected cashback is a note only. It does not change any account balance or statement outstanding. Link
            or record the actual credit separately when it arrives.
          </p>
          <Field label="Expected cashback rate (%)">
            <input
              name="rate"
              inputMode="decimal"
              defaultValue={expectation?.rateBps === undefined ? '' : rupees(expectation.rateBps)}
            />
          </Field>
          {moneyInput('Expected amount (₹)', 'expected', expectation?.amount)}
          <p className="caption wide">Both fields are optional. Leave both blank to remove the expectation.</p>
        </>
      )}
    </FormShell>
  )
}
