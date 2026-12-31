import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { billPosition } from '../../../domain/bill-position'
import type { Command, Entry, Statement } from '../../../domain/model'
import { dateName, fmt, newId, parseMoney, remainingBill, remainingMinimum } from '../../../domain/math'
import { Field } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { asks, checkFormFields, fieldText, submittedForm } from '../../shared/form-data'
import { useSave } from '../../shared/save'
import type { BeginEditorSave, ScreenProps } from '../../shared/types'
import { entryField } from './field-contract'

const billName = (s: Statement) => s.name + ' · closed ' + dateName(s.close, true)
/** Where an entry sits between a card's bills, and the ways to put that right
 * once the bank's statement shows it. Nothing here moves money. */
export function BillPosition({ p, entry, beginSave }: { p: ScreenProps; entry: Entry; beginSave: BeginEditorSave }) {
  const operation = useRef(newId()),
    [choice, setChoice] = useState('')
  const { busy, problem, setProblem, save } = useSave(beginSave)
  const link = async (
    change: Omit<Extract<Command, { type: 'bill-link' }>, 'id' | 'type' | 'day' | 'label' | 'entry'>,
    done: string,
  ) => {
    await save(
      async () => {
        await p.ledger.command({
          id: operation.current,
          type: 'bill-link',
          entry: entry.id,
          day: p.day,
          label: 'Change bill',
          ...change,
        })
      },
      () => p.saved(done),
    )
  }
  const parts: ReactNode[] = []
  const position = billPosition(entry, p.data.accounts, p.data.statements)
  if (position?.kind === 'payment') {
    const { closing, counted } = position
    parts.push(
      <div key="payment">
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
      </div>,
    )
  } else if (position?.kind === 'credit') {
    const { current, open } = position
    const chosen = open.find((s) => s.id === choice)
    const apply = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      const f = submittedForm(e.currentTarget)
      try {
        checkFormFields(f, [entryField.billAmount, entryField.billMinimum])
        const amount = fieldText(f, entryField.billAmount).trim()
        // The box for the minimum is drawn only while the bill still has some of it to pay.
        const hasMinimum = Boolean(chosen && remainingMinimum(chosen) > 0)
        const minimum = asks(f, entryField.billMinimum, hasMinimum) ? fieldText(f, entryField.billMinimum).trim() : ''
        void link(
          {
            statement: choice,
            amount: parseMoney(amount),
            ...(minimum ? { minimum: parseMoney(minimum) } : {}),
          },
          'Credit applied to the bill',
        )
      } catch (x) {
        setProblem(errorText(x))
      }
    }
    if (current)
      parts.push(
        <div key="credit">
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
        </div>,
      )
    else if (open.length)
      parts.push(
        <form autoComplete="off" key="credit" className="form-grid" onSubmit={apply}>
          <p className="caption wide">If your bank took this off a bill that had already closed, record it here.</p>
          <Field label="Bill it reduced" wide>
            <select value={choice} required onChange={(e) => setChoice(e.target.value)}>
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
        </form>,
      )
  } else if (position?.kind === 'charge') {
    for (const { card, moved, name, nextCycle, link: billLink } of position.charges) {
      parts.push(
        <div key={'next:' + card}>
          <p>
            {moved
              ? 'On the next ' + name + ' bill, though it is dated ' + dateName(entry.day) + '.'
              : 'On the ' + name + ' bill that covers ' + dateName(entry.day) + '.'}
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
        </div>,
      )
      if (billLink) {
        const { current, covering } = billLink
        if (current)
          parts.push(
            <div key="posting">
              <p>Linked to {billName(current)}.</p>
              <button
                className="button small secondary"
                disabled={busy}
                onClick={() => link({}, 'Charge unlinked from that bill')}
              >
                Unlink from this bill
              </button>
            </div>,
          )
        else if (covering)
          parts.push(
            <div key="posting">
              <p>{billName(covering)} covers this charge.</p>
              <button
                className="button small secondary"
                disabled={busy}
                onClick={() => link({ statement: covering.id }, 'Charge linked to the bill')}
              >
                Link to this bill
              </button>
            </div>,
          )
        else
          parts.push(
            <p key="posting" className="caption">
              Add the card statement that covers this charge to link it.
            </p>,
          )
      }
    }
  }
  if (!parts.length) return null
  return (
    <section className="receipt-section bill-position" aria-label="Card bill">
      <h3>Card bill</h3>
      {parts}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
