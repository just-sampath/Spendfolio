import { useSave } from '../../shared/save'
import { isTime } from '../../../domain/math'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { newId, today } from '../../../domain/math'
import type { Account } from '../../../domain/model'
import type { StatementImport } from '../../../domain/statement-import'
import { defaultStatementPreferences, userClosingRule } from '../../../domain/statement-validation'
import type { StatementPreferences } from '../../../domain/statement-validation'
import { Field, Panel } from '../../shared/components/panels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/types'

export function StatementImportPreferences({
  ledger,
  saved,
}: {
  ledger: ScreenProps['ledger']
  saved: ScreenProps['saved']
}) {
  const [stored, setStored] = useState<StatementPreferences>(),
    [time, setTime] = useState(''),
    [tolerance, setTolerance] = useState('')
  const [id, setId] = useState(newId)
  const { save: submit, busy: pending, problem: error, setProblem: setError } = useSave()
  const read = useRead(
    'statement-preferences',
    ledger,
    async () => (await ledger.document<StatementPreferences>('statement-preferences')) ?? defaultStatementPreferences,
  )
  useEffect(() => {
    const value = read.value
    setStored(value)
    if (value) {
      setTime(value.missingTime)
      setTolerance(String(value.tolerance))
    }
  }, [read.value])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!stored || pending) return
    const minutes = Number(tolerance)
    if (!isTime(time) || !/^\d+$/.test(tolerance) || !Number.isInteger(minutes) || minutes < 0 || minutes > 60) {
      setError('Choose a time and a whole match window from 0 to 60 minutes.')
      return
    }
    const preferences: StatementPreferences = {
      ...defaultStatementPreferences,
      missingTime: time,
      tolerance: minutes,
    }
    await submit(
      () =>
        ledger.command({
          type: 'statement-preferences',
          id,
          day: today(),
          label: 'Statement import settings',
          preferences,
        }),
      () => {
        setId(newId())
        setStored(preferences)
        saved('Statement import defaults saved to this book.')
      },
    )
  }
  return (
    <Panel className="separate statement-preferences" title="Statement import" eyebrow="LOCAL VAULT">
      <p className="caption">
        Saved in your encrypted vault and included in backups. The time applies to future imports with no printed time;
        saved entries keep their time.
      </p>
      <ReadNotice read={read} />
      <form className="form-grid" onSubmit={save}>
        <Field label="Time when the issuer prints none">
          <input
            type="time"
            value={time}
            disabled={!stored || pending}
            required
            onChange={(e) => setTime(e.target.value)}
          />
        </Field>
        <Field label="Matching window (minutes either side)">
          <input
            type="number"
            min={0}
            max={60}
            step={1}
            inputMode="numeric"
            value={tolerance}
            disabled={!stored || pending}
            required
            onChange={(e) => setTolerance(e.target.value)}
          />
        </Field>
        {error && (
          <p className="notice error wide" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions wide">
          <button
            type="submit"
            className="button secondary"
            disabled={!stored || pending || (time === stored.missingTime && Number(tolerance) === stored.tolerance)}
          >
            {pending ? 'Saving…' : 'Save statement settings'}
          </button>
        </div>
      </form>
    </Panel>
  )
}

type ClosingChoice = 'default' | 'next' | 'current'
const choice = (card: Account): ClosingChoice =>
  card.closingDayNextBill === undefined ? 'default' : card.closingDayNextBill ? 'next' : 'current'
export function CardClosingPreference({
  ledger,
  rev,
  saved,
  card,
}: {
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
  saved: ScreenProps['saved']
  card: Account
}) {
  const [value, setValue] = useState<ClosingChoice>(() => choice(card)),
    [id, setId] = useState(newId)
  const { save: submit, busy: pending, problem: error } = useSave()
  useEffect(() => {
    setValue(choice(card))
  }, [card.id, card.closingDayNextBill])
  const issuerRead = useRead(card.id, rev, async () => {
    const imports = await ledger.related<StatementImport>('statement-import', 'card', card.id)
    return {
      issuer: imports
        .filter((statement) => !statement.discarded)
        .toSorted((first, second) =>
          (second.data.period.close ?? second.stagedOn).localeCompare(first.data.period.close ?? first.stagedOn),
        )[0]?.data.issuer,
    }
  })
  const issuerChecked = issuerRead.value !== undefined && !issuerRead.updating
  const needsIssuer = value === 'default' && !issuerChecked
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending || needsIssuer || value === choice(card)) return
    await submit(
      () =>
        ledger.command({
          type: 'card-closing-preference',
          id,
          day: today(),
          label: 'Update closing date preference',
          card: card.id,
          ...(value === 'default' ? {} : { nextBill: value === 'next' }),
        }),
      () => {
        setId(newId())
        saved('Closing date preference saved. Recorded bills are unchanged.')
      },
    )
  }
  return (
    <Panel className="separate statement-preferences" title="Bill timing for this card" eyebrow="BILLING RULE">
      <ReadNotice read={issuerRead} loading="Checking this card’s statement issuer…" />
      <p className="caption">
        {issuerChecked && (
          <>
            The card’s default is{' '}
            {userClosingRule({ ...card, closingDayNextBill: undefined }, issuerRead.value?.issuer)
              ? 'the next bill'
              : 'the bill that closes that day'}
            .{' '}
          </>
        )}
        A PDF that prints the transaction takes precedence. Recorded bills keep their printed totals.
      </p>
      <form className="form-grid" onSubmit={save}>
        <Field label="Purchases made on the closing date">
          <select value={value} disabled={pending} onChange={(e) => setValue(e.target.value as ClosingChoice)}>
            <option value="default">Use issuer default</option>
            <option value="next">Go to the next bill</option>
            <option value="current">Stay on the bill closing that day</option>
          </select>
        </Field>
        <div className="form-actions">
          <button
            type="submit"
            className="button secondary"
            disabled={pending || needsIssuer || value === choice(card)}
          >
            {pending ? 'Saving…' : 'Save bill timing'}
          </button>
        </div>
        {error && (
          <p className="notice error wide" role="alert">
            {error}
          </p>
        )}
      </form>
    </Panel>
  )
}
