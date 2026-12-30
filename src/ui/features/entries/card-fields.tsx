import { useState } from 'react'
import type { Account, ActualBill, CardTerms, Installment, Plan, Statement } from '../../../domain/model'
import { liquidKinds } from '../../../domain/model'
import { offerNames, expectedRow } from '../../../domain/card-emi'
import { dateName, fmt, localTime, parseMoney, principalLeft, rupees } from '../../../domain/math'
import { Field } from '../../shared/components/panels'

const read = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
const n = (f: FormData, k: string) => (read(f, k) ? parseMoney(read(f, k)) : 0)
const opt = (f: FormData, k: string) => (read(f, k) ? parseMoney(read(f, k)) : undefined)
export function readTerms(f: FormData): CardTerms {
  return {
    offer: read(f, 'offer') as CardTerms['offer'],
    checkout: n(f, 'checkout'),
    payInFull: n(f, 'alternate'),
    down: n(f, 'down'),
    booked: n(f, 'booked'),
    aprBps: n(f, 'apr'),
    booking: read(f, 'booking'),
    basis: read(f, 'basis') as CardTerms['basis'],
    firstDays: Number(read(f, 'first-days')) || undefined,
    gstBps: n(f, 'gst'),
    feeExGst: n(f, 'fee-ex'),
    feeTaxOverride: opt(f, 'fee-tax'),
    offset: n(f, 'offset'),
    offerDate: read(f, 'offer-date') || undefined,
  }
}
export function readActual(f: FormData, day: string): ActualBill {
  return {
    day,
    principal: n(f, 'actual-principal'),
    interest: n(f, 'actual-interest'),
    interestGst: n(f, 'actual-interest-gst'),
    fee: n(f, 'actual-fee'),
    feeGst: n(f, 'actual-fee-gst'),
    adjustment: n(f, 'actual-rounding'),
    remaining: opt(f, 'remaining'),
    statement: read(f, 'actual-statement') || undefined,
  }
}
function Amt({
  label,
  name,
  initial,
  required = false,
  hint,
  percent = false,
}: {
  label: string
  name: string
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
        <select name="offer" value={offer} onChange={(e) => setOffer(e.target.value as CardTerms['offer'])}>
          {Object.entries(offerNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Amt label="Eligible checkout amount" name="checkout" required />
      <Amt
        label="Actual pay-in-full alternative"
        name="alternate"
        required
        hint="Use the price you could pay outright, not MRP."
      />
      <Amt label="Non-financed down payment" name="down" initial={0} />
      <Amt label="Booked principal" name="booked" hint="Leave blank to infer from the offer or exact rows." />
      <Amt key={offer} label="Lender APR" name="apr" percent initial={offer === 'zero' ? 0 : 1400} required />
      <Amt label="GST" name="gst" percent initial={1800} required />
      <Amt label="Processing fee before GST" name="fee-ex" initial={0} />
      <Amt label="Quoted fee GST override" name="fee-tax" />
      <Field label="Booking date">
        <input name="booking" type="date" defaultValue={day} required />
      </Field>
      <Field label="First-period basis">
        <select name="basis">
          <option value="monthly">APR ÷ 12</option>
          <option value="30-day">30-day pro-ration</option>
          <option value="actual-365">Actual first days ÷ 365</option>
        </select>
      </Field>
      <Field label="First-period day count">
        <input name="first-days" type="number" min={1} max={180} defaultValue={30} />
      </Field>
      <Amt
        label="Confirmed offer offset"
        name="offset"
        hint={
          offer === 'upfront' ? 'Already part of the purchase price.' : 'Expected cashback is not money until posted.'
        }
      />
      <Field label="Offset or promised posting date">
        <input name="offer-date" type="date" />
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
  mode: string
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
          name="title"
          defaultValue={plan.name + ' · ' + postingTitles[mode as keyof typeof postingTitles]}
          required
          maxLength={100}
        />
      </Field>
      <Field label="Actual issuer date">
        <input name="day" type="date" defaultValue={day} required />
      </Field>
      <Field label="Time">
        <input name="time" type="time" defaultValue={localTime()} required />
      </Field>
      {mode === 'convert' && (
        <p className="notice wide">
          Move {fmt(t.booked)} from card payable to unbilled EMI principal. This does not record a second purchase.
        </p>
      )}
      {mode === 'offset' && (
        <>
          <Field label="Account credited or charged">
            <select name="offset-account" defaultValue={plan.debt} required>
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
            name="offset-amount"
            initial={Math.max(0, t.offset - (plan.offsetNet ?? 0))}
            required
          />
          <label className="check wide">
            <input type="checkbox" name="clawback" /> A posted cashback clawback, not a credit
          </label>
        </>
      )}
      {(mode === 'bill' || mode === 'close') && (
        <>
          <Amt
            label="Principal billed"
            name="actual-principal"
            initial={mode === 'close' ? principalLeft(plan) : expected?.principal}
            required
          />
          <Amt label="Interest" name="actual-interest" initial={expected?.interest ?? 0} />
          <Amt label="GST on interest" name="actual-interest-gst" initial={expected?.interestGst ?? 0} />
          <Amt label="Fee before GST" name="actual-fee" initial={expected?.fee ?? 0} />
          <Amt label="GST on fee" name="actual-fee-gst" initial={expected?.feeGst ?? 0} />
          <Amt
            label="Signed rounding adjustment"
            name="actual-rounding"
            initial={0}
            hint="Only an issuer-confirmed difference up to ₹1."
          />
          <Amt label="Reported remaining unbilled principal" name="remaining" />
          <Field label="Statement covering the posting">
            <select name="actual-statement">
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
