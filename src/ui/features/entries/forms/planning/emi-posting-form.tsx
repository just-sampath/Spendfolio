import { CardPosting, postingTitles } from '../../fields/card-fields'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { emiPostingCommand } from '../../commands/repayments'

export function EmiPostingForm({
  form,
  label,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'card-emi-post' }>>
  label: string
}) {
  const { p, req } = form
  const { data } = p
  const base = useFormBase(p, label, req.id)
  const plan = data.plans.find((x) => x.id === req.id),
    installment = plan?.installments.find((i) => i.id === req.schedule)
  const formDate = base.day
  const copy = {
    convert: ['Record conversion', 'EMI conversion recorded'],
    bill: ['Record instalment', 'Issuer instalment recorded'],
    offset: ['Record adjustment', 'EMI cashback adjustment recorded'],
    close: ['Record closure', 'EMI closure recorded'],
  }[req.entryKind]

  return (
    <FormShell
      form={form}
      title={req.entryKind === 'bill' ? 'Record issuer instalment' : (postingTitles[req.entryKind] ?? label)}
      ready={true}
      action={copy[0]}
      saved={copy[1]}
      command={(f) => emiPostingCommand(f, base, req.entryKind, plan, installment)}
    >
      {plan?.cardTerms ? (
        <CardPosting
          plan={plan}
          row={installment}
          mode={req.entryKind ?? 'bill'}
          day={formDate}
          accounts={data.accounts}
          statements={data.statements}
        />
      ) : (
        <p className="notice wide">Choose a card plan first.</p>
      )}
    </FormShell>
  )
}
