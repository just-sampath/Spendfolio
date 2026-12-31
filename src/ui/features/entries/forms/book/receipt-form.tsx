import { entryField } from '../../field-contract'
import { receiptTypes } from '../../../../../data/core/repository'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { receiptCommand } from '../../commands/tools'
import { FileInput } from '../../../../shared/components/inputs'

export function ReceiptForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'receipt-add' }>>
  label: string
}) {
  const { p, req } = form
  const day = p.day
  const title = 'Attach a receipt'
  const base = { ...useFormBase(p, title), day }

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Save"
      saved="Encrypted attachment saved"
      command={(f) => receiptCommand(f, base, req.source)}
      footer="Only confirmed, on-device records"
    >
      {' '}
      <>
        <p className="notice wide">
          Attach a receipt to {req.source?.label}. Stored encrypted on this device only; bytes are loaded when you
          choose to view them.
        </p>
        <Field label="Receipt file" wide>
          <FileInput required name={entryField.receipt} accept={receiptTypes.join(',')} />
        </Field>
      </>
    </FormShell>
  )
}
