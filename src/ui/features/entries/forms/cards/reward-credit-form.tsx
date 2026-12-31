import { entryField } from '../../field-contract'
import { moneyInput } from '../../fields/reward-fields'
import { useState } from 'react'
import { fmt, localTime } from '../../../../../domain/core/math'
import { CreditApplication } from '../../fields/reward-fields'
import { Field } from '../../../../shared/components/panels'
import type { FormRequest } from '../../../../shared/core/types'
import { safeValue } from '../../../../../domain/cards/rewards'
import type { FormProps } from '../form-shell'
import { useFormBase, FormShell } from '../form-shell'
import { rewardCreditCommand } from '../../commands/rewards'
import { DateInput, NumberInput, Select, TextInput, Tick, TimeInput } from '../../../../shared/components/inputs'

export function RewardCreditForm({ form }: { form: FormProps<Extract<FormRequest, { kind: 'reward-credit' }>> }) {
  const { p, req } = form
  const title = 'Record reward statement credit'
  const base = { ...useFormBase(p, title), day: p.day }
  const [card, setCard] = useState(req.account ?? '')
  const program = p.data.rewardPrograms.find((x) => x.card === card)
  const cards = p.data.accounts.filter((a) => a.kind === 'card' && !a.archived)
  const [points, setPoints] = useState('')
  const value = safeValue(program?.statement, points)
  const history = p.data.rewards.filter((r) => r.card === card)
  const balance = history.reduce((n, r) => n + r.points, 0)

  return (
    <FormShell
      form={form}
      title={title}
      ready={!!program?.statement}
      action="Record credit"
      saved="Saved to your money book"
      command={(f) => rewardCreditCommand(f, base, p.data.statements)}
      footer="On-device records only"
    >
      {' '}
      <Field label="Credit card" wide>
        <Select
          name={entryField.card}
          value={card}
          required
          onChange={(e) => {
            setCard(e.target.value)
            setPoints('')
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
        <p className="notice wide">
          {balance.toLocaleString('en-IN')} points recorded.{' '}
          {program?.statement
            ? 'Minimum ' +
              program.statement.minimumPoints.toLocaleString('en-IN') +
              ' points · ' +
              program.statement.points +
              ' points = ' +
              fmt(program.statement.value)
            : 'Configure statement-credit conversion before redeeming.'}
        </p>
        <Field label="Description" wide>
          <TextInput required name={entryField.title} defaultValue="Issuer reward redemption credit" />
        </Field>
        <Field label="Actual issuer posting date">
          <DateInput name={entryField.day} max={p.day} required defaultValue={p.day} />
        </Field>
        <Field label="Time">
          <TimeInput name={entryField.time} required defaultValue={localTime()} />
        </Field>
        <Field label="Points redeemed">
          <NumberInput
            name={entryField.points}
            min={Math.max(1, program?.statement?.minimumPoints ?? 1)}
            step="1"
            required
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />
        </Field>
        {moneyInput('Actual credited amount (₹)', entryField.actualCredit, undefined, true)}
        <p className="caption wide">
          Converted value: {value === undefined ? 'Enter a valid number of points' : fmt(value)}. Enter the exact credit
          already posted by your issuer, not a request for redemption.
        </p>
        <CreditApplication key={card} statements={p.data.statements} card={card} />
        <Tick wide name={entryField.confirmed} required>
          Issuer has posted this credit and deducted the points.
        </Tick>
      </>
    </FormShell>
  )
}
