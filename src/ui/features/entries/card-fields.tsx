import type { EntryField } from './field-contract'
import { emiOffers, entryField, firstPeriodNames } from './field-contract'
import { useState } from 'react'
import type { Account, CardTerms, Installment, Plan, Statement } from '../../../domain/model'
import { liquidKinds } from '../../../domain/model'
import { offerNames, expectedRow } from '../../../domain/card-emi'
import { dateName, fmt, localTime, principalLeft, rupees } from '../../../domain/math'
import { Field } from '../../shared/components/panels'

function Amt({
  label,
  name,
  initial,
  required = false,
  hint,
  percent = false,
}: {
  label: string
  name: EntryField
  initial?: number
  required?: boolean
  hint?: string
  percent?: boolean
}) {
  return (
    <Field label={label + (percent ? ' (%)' : ' (₹)')} hint={hint}>
      <input
        name={name}
        inputMode="decimal"
        defaultValue={initial === undefined ? '' : rupees(initial)}
        required={required}
      />
    </Field>
  )
}
export function CardFields({ day }: { day: string }) {
  const [offer, setOffer] = useState<CardTerms['offer']>('upfront')
  return (
    <>
      <Field label="Credit-card offer" wide>
        <select
          name={entryField.offer}
          value={offer}
          onChange={(e) => setOffer(emiOffers.find((id) => id === e.target.value) ?? offer)}
        >
          {Object.entries(offerNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Amt label="Eligible checkout amount" name={entryField.checkout} required />
      <Amt
        label="Actual pay-in-full alternative"
        name={entryField.alternate}
        required
        hint="Use the price you could pay outright, not MRP."
      />
      <Amt label="Non-financed down payment" name={entryField.down} initial={0} />
      <Amt
        label="Booked principal"
        name={entryField.booked}
        hint="Leave blank to infer from the offer or exact rows."
      />
      <Amt
        key={offer}
        label="Lender APR"
        name={entryField.apr}
        percent
        initial={offer === 'zero' ? 0 : 1400}
        required
      />
      <Amt label="GST" name={entryField.gst} percent initial={1800} required />
      <Amt label="Processing fee before GST" name={entryField.feeEx} initial={0} />
      <Amt label="Quoted fee GST override" name={entryField.feeTax} />
      <Field label="Booking date">
        <input name={entryField.booking} type="date" defaultValue={day} required />
      </Field>
      <Field label="First-period basis">
        <select name={entryField.basis}>
          {Object.entries(firstPeriodNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="First-period day count">
        <input name={entryField.firstDays} type="number" min={1} max={180} defaultValue={30} />
      </Field>
      <Amt
        label="Confirmed offer offset"
        name={entryField.offset}
        hint={
          offer === 'upfront' ? 'Already part of the purchase price.' : 'Expected cashback is not money until posted.'
        }
      />
      <Field label="Offset or promised posting date">
        <input name={entryField.offerDate} type="date" />
      </Field>
      <p className="notice wide">
        Use the purchase’s posted net checkout for an upfront discount. On a deferred cashback offer use the full
        checkout. A plan never posts a payment automatically.
      </p>
    </>
  )
}
export const postingTitles: Record<'convert' | 'bill' | 'offset' | 'close', string> = {
  convert: 'Confirm card conversion',
  bill: 'Post issuer installment',
  offset: 'Post cashback or clawback',
  close: 'Post issuer closure',
}
export function CardPosting({
  plan,
  row,
  mode,
  day,
  accounts,
  statements,
}: {
  plan: Plan
  row?: Installment
  mode: keyof typeof postingTitles
  day: string
  accounts: Account[]
  statements: Statement[]
}) {
  const t = plan.cardTerms!
  const expected = row ? expectedRow(row) : undefined
  return (
    <>
      <Field label="Ledger description" wide>
        <input
          name={entryField.title}
          defaultValue={plan.name + ' · ' + postingTitles[mode]}
          required
          maxLength={100}
        />
      </Field>
      <Field label="Actual issuer date">
        <input name={entryField.day} type="date" defaultValue={day} required />
      </Field>
      <Field label="Time">
        <input name={entryField.time} type="time" defaultValue={localTime()} required />
      </Field>
      {mode === 'convert' && (
        <p className="notice wide">
          Move {fmt(t.booked)} from card payable to unbilled EMI principal. This does not record a second purchase.
        </p>
      )}
      {mode === 'offset' && (
        <>
          <Field label="Account credited or charged">
            <select name={entryField.offsetAccount} defaultValue={plan.debt} required>
              {accounts
                .filter((a) => liquidKinds.includes(a.kind) || a.kind === 'card')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </Field>
          <Amt
            label="Actually posted"
            name={entryField.offsetAmount}
            initial={Math.max(0, t.offset - (plan.offsetNet ?? 0))}
            required
          />
          <label className="check wide">
            <input type="checkbox" name={entryField.clawback} /> A posted cashback clawback, not a credit
          </label>
        </>
      )}
      {(mode === 'bill' || mode === 'close') && (
        <>
          <Amt
            label="Principal billed"
            name={entryField.actualPrincipal}
            initial={mode === 'close' ? principalLeft(plan) : expected?.principal}
            required
          />
          <Amt label="Interest" name={entryField.actualInterest} initial={expected?.interest ?? 0} />
          <Amt label="GST on interest" name={entryField.actualInterestGst} initial={expected?.interestGst ?? 0} />
          <Amt label="Fee before GST" name={entryField.actualFee} initial={expected?.fee ?? 0} />
          <Amt label="GST on fee" name={entryField.actualFeeGst} initial={expected?.feeGst ?? 0} />
          <Amt
            label="Signed rounding adjustment"
            name={entryField.actualRounding}
            initial={0}
            hint="Only an issuer-confirmed difference up to ₹1."
          />
          <Amt label="Reported remaining unbilled principal" name={entryField.remaining} />
          <Field label="Statement covering the posting">
            <select name={entryField.actualStatement}>
              <option value="">Link it later from the entry</option>
              {statements
                .filter((s) => s.card === plan.debt)
                .map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name} · {dateName(s.close)}
                  </option>
                ))}
            </select>
          </Field>
          <p className="notice wide">
            Actual principal moves to the card payable. Interest, GST and fees are finance costs. A bank-to-card payment
            only settles the card payable.
          </p>
        </>
      )}
      <label className="check wide">
        <input type="checkbox" required /> The issuer has already posted this movement
      </label>
    </>
  )
}
