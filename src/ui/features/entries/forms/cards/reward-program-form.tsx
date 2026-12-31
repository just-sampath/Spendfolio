import { entryField } from '../../field-contract'
import { RateInputs } from '../../fields/reward-fields'
import { useState } from 'react'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { rewardProgramCommand } from '../../commands/rewards'
import { NumberInput, Select, TextInput, Tick } from '../../../../shared/components/inputs'

export function RewardProgramForm({
  form,
}: {
  form: FormProps<Extract<FormRequest, { kind: 'reward-program' }>>
  label: string
}) {
  const { p, req } = form
  const title = 'Reward program'
  const base = { ...useFormBase(p, title), day: p.day }
  const [card, setCard] = useState(req.account ?? '')
  const program = p.data.rewardPrograms.find((x) => x.card === card)
  const cards = p.data.accounts.filter((a) => a.kind === 'card' && !a.archived)
  const [checkout, setCheckout] = useState(!!program?.checkout),
    [statement, setStatement] = useState(!!program?.statement)

  return (
    <FormShell
      form={form}
      title={title}
      ready={true}
      action="Save"
      saved="Saved to your money book"
      command={(f) => rewardProgramCommand(f, base, card, checkout, statement)}
      footer="On-device records only"
    >
      {' '}
      <Field label="Credit card" wide>
        <Select
          value={card}
          required
          disabled={!!req.account}
          onChange={(e) => {
            setCard(e.target.value)
          }}
        >
          <option value="">Choose…</option>
          {cards.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <>
        <Field label="Program name" wide>
          <TextInput
            name={entryField.programName}
            defaultValue={program?.name ?? 'Reward points'}
            required
            maxLength={100}
          />
        </Field>
        <fieldset className="wide reward-fieldset">
          <legend>Checkout rewards</legend>
          <Tick checked={checkout} onChange={(e) => setCheckout(e.target.checked)}>
            Allow redemption at purchase checkout
          </Tick>
          {checkout && <RateInputs prefix="checkout" rate={program?.checkout} />}
        </fieldset>
        <fieldset className="wide reward-fieldset">
          <legend>Statement rewards</legend>
          <Tick checked={statement} onChange={(e) => setStatement(e.target.checked)}>
            Allow conversion to issuer statement credit
          </Tick>
          {statement && (
            <>
              <RateInputs prefix="statement" rate={program?.statement} />
              <Field label="Minimum points to redeem">
                <NumberInput
                  name={entryField.minimumPoints}
                  min="1"
                  step="1"
                  required
                  defaultValue={Math.max(1, program?.statement?.minimumPoints ?? 1)}
                />
              </Field>
            </>
          )}
        </fieldset>
        <p className="notice wide">
          Configure each mechanism independently. Direct cashback is a separate actual issuer credit. Points never
          contribute to cash balances or net worth before conversion.
        </p>
      </>
    </FormShell>
  )
}
