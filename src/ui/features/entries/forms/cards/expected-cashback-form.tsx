import { entryField } from '../../field-contract'
import { ReadNotice, useRead } from '../../../../shared/components/reading'
import { moneyInput } from '../../fields/reward-fields'
import { rupees } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { CashbackExpectation } from '../../../../../domain/core/model'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { expectedCashbackCommand } from '../../commands/rewards'
import { DecimalInput } from '../../../../shared/components/inputs'

export function ExpectedCashbackForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'cashback-expectation' }>>
  label: string
}) {
  const { p, req } = form
  const title = 'Expected cashback'
  const base = { ...useFormBase(p, title), day: p.day }
  const read = useRead(req.purchase, p.ledger, () =>
    p.ledger.document<CashbackExpectation>('cashback-expectation:' + req.purchase),
  )
  const expectation = read.value
  const ready = !read.loading && !read.error
  return (
    <FormShell
      form={form}
      title={title}
      ready={ready}
      action="Save"
      saved="Saved to your money book"
      command={(f) => expectedCashbackCommand(f, base, req.purchase)}
      footer="On-device records only"
    >
      {!ready && (
        <div className="wide">
          <ReadNotice read={read} loading="Reading expectation…" />
        </div>
      )}
      {ready && <ExpectedCashbackFields expectation={expectation} />}
    </FormShell>
  )
}

/** The editor waits for the read; the content and its form contract are independent. */
export function ExpectedCashbackFields({ expectation }: { expectation?: CashbackExpectation }) {
  return (
    <>
      <p className="notice wide">
        An expected cashback is a note only. It does not change any account balance or statement outstanding. Link or
        record the actual credit separately when it arrives.
      </p>
      <Field label="Expected cashback rate (%)">
        <DecimalInput
          name={entryField.rate}
          defaultValue={expectation?.rateBps === undefined ? '' : rupees(expectation.rateBps)}
        />
      </Field>
      {moneyInput('Expected amount (₹)', entryField.expected, expectation?.amount)}
      <p className="caption wide">Both fields are optional. Leave both blank to remove the expectation.</p>
    </>
  )
}
