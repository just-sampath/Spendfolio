import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { billPosition } from '../../../domain/bill-position'
import type { Entry, Statement } from '../../../domain/model'
import { dateName, fmt, newId, remainingBill, remainingMinimum } from '../../../domain/math'
import { Field } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { submittedForm } from '../../shared/form-data'
import { useSave } from '../../shared/save'
import type { BeginEditorSave, ScreenProps } from '../../shared/types'
import { billCreditChange, billLinkCommand } from './commands/journal'
import type { BillChange } from './commands/journal'
import { entryField } from './field-contract'

type Position<K> = Extract<ReturnType<typeof billPosition>, { kind: K }>
interface PartProps {
  busy: boolean
  link: (change: BillChange, done: string) => Promise<void>
}
const billName = (s: Statement) => s.name + ' · closed ' + dateName(s.close, true)

function PaymentPart({ position: { closing, counted }, busy, link }: PartProps & { position: Position<'payment'> }) {
  return (
    <div>
      <p>
        {counted
          ? 'Counted towards ' + billName(closing) + '.'
          : 'Paid on the day this bill closed: ' +
            billName(closing) +
            '. It does not reduce the bill unless your bank took it after closing.'}
      </p>
      <button
        className="button small secondary"
        disabled={busy}
        onClick={() =>
          link(
            counted ? {} : { statement: closing.id },
            counted ? 'Payment taken off that bill' : 'Payment counted towards the bill',
          )
        }
      >
        {counted ? 'Do not count it towards this bill' : 'Count it towards this bill'}
      </button>
    </div>
  )
}

function CreditPart({
  position: { current, open },
  entry,
  chosen,
  choose,
  apply,
  busy,
  link,
}: PartProps & {
  position: Position<'credit'>
  entry: Entry
  chosen?: Statement
  choose: (bill: string) => void
  apply: (event: FormEvent<HTMLFormElement>) => Promise<void>
}) {
  if (current)
    return (
      <div>
        <p>
          {fmt(entry.statementCredit!.amount)} of it reduces {billName(current)}.
        </p>
        <button
          className="button small secondary"
          disabled={busy}
          onClick={() => link({}, 'Credit taken off that bill')}
        >
          Take it off this bill
        </button>
      </div>
    )
  return (
    <form autoComplete="off" className="form-grid" onSubmit={apply}>
      <p className="caption wide">If your bank took this off a bill that had already closed, record it here.</p>
      <Field label="Bill it reduced" wide>
        <select value={chosen?.id ?? ''} required onChange={(e) => choose(e.target.value)}>
          <option value="">Choose…</option>
          {open.map((s) => (
            <option key={s.id} value={s.id}>
              {billName(s)} · {fmt(remainingBill(s))} left
            </option>
          ))}
        </select>
      </Field>
      {chosen && (
        <>
          <Field label="Amount taken off (₹)">
            <input
              key={chosen.id}
              name={entryField.billAmount}
              inputMode="decimal"
              required
              defaultValue={(Math.min(entry.amount, remainingBill(chosen)) / 100).toFixed(2)}
            />
          </Field>
          {remainingMinimum(chosen) > 0 && (
            <Field label="Of that, off the minimum due (₹)" hint="Leave blank unless your bank says so.">
              <input name={entryField.billMinimum} inputMode="decimal" />
            </Field>
          )}
        </>
      )}
      <button className="button small secondary" disabled={busy || !chosen}>
        Apply to this bill
      </button>
    </form>
  )
}

function ChargePart({
  charge: { moved, name, nextCycle, link: billLink },
  day,
  busy,
  link,
}: PartProps & { charge: Position<'charge'>['charges'][number]; day: string }) {
  const { current, covering } = billLink ?? {}
  return (
    <>
      <div>
        <p>
          {moved
            ? 'On the next ' + name + ' bill, though it is dated ' + dateName(day) + '.'
            : 'On the ' + name + ' bill that covers ' + dateName(day) + '.'}
        </p>
        <button
          className="button small secondary"
          disabled={busy}
          onClick={() =>
            link({ nextCycle }, moved ? 'Charge back on the bill of its date' : 'Charge moved to the next bill')
          }
        >
          {moved ? 'Put it back on the bill of its date' : 'My bank put this on the next bill'}
        </button>
      </div>
      {current && (
        <div>
          <p>Linked to {billName(current)}.</p>
          <button
            className="button small secondary"
            disabled={busy}
            onClick={() => link({}, 'Charge unlinked from that bill')}
          >
            Unlink from this bill
          </button>
        </div>
      )}
      {!current && covering && (
        <div>
          <p>{billName(covering)} covers this charge.</p>
          <button
            className="button small secondary"
            disabled={busy}
            onClick={() => link({ statement: covering.id }, 'Charge linked to the bill')}
          >
            Link to this bill
          </button>
        </div>
      )}
      {billLink && !current && !covering && (
        <p className="caption">Add the card statement that covers this charge to link it.</p>
      )}
    </>
  )
}

/** Where an entry sits between a card's bills, and the ways to put that right
 * once the bank's statement shows it. Nothing here moves money. */
export function BillPosition({
  ledger,
  day,
  saved,
  accounts,
  statements,
  entry,
  beginSave,
}: Pick<ScreenProps, 'ledger' | 'day' | 'saved'> &
  Pick<ScreenProps['data'], 'accounts' | 'statements'> & { entry: Entry; beginSave: BeginEditorSave }) {
  const operation = useRef(newId())
  const [choice, setChoice] = useState('')
  const { busy, problem, setProblem, save } = useSave(beginSave)
  const link = (change: BillChange, done: string) =>
    save(
      () => ledger.command(billLinkCommand(operation.current, entry.id, day, change)),
      () => saved(done),
    )
  const position = billPosition(entry, accounts, statements)
  const chosen = position?.kind === 'credit' ? position.open.find((bill) => bill.id === choice) : undefined
  const apply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!chosen) return
    let change
    try {
      change = billCreditChange(submittedForm(event.currentTarget), chosen)
    } catch (error) {
      setProblem(errorText(error))
      return
    }
    await link(change, 'Credit applied to the bill')
  }
  if (!position) return null
  if (position.kind === 'credit' && !position.current && !position.open.length) return null
  if (position.kind === 'charge' && !position.charges.length) return null
  return (
    <section className="receipt-section bill-position" aria-label="Card bill">
      <h3>Card bill</h3>
      {position.kind === 'payment' && <PaymentPart position={position} busy={busy} link={link} />}
      {position.kind === 'credit' && (
        <CreditPart
          position={position}
          entry={entry}
          chosen={chosen}
          choose={setChoice}
          apply={apply}
          busy={busy}
          link={link}
        />
      )}
      {position.kind === 'charge' &&
        position.charges.map((charge) => (
          <ChargePart key={charge.card} charge={charge} day={entry.day} busy={busy} link={link} />
        ))}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
