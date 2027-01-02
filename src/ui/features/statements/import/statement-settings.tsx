import { useSave } from '../../../shared/forms/save'
import { isTime } from '../../../../domain/core/math'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Account } from '../../../../domain/core/model'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { defaultStatementPreferences, userClosingRule } from '../../../../domain/statements/statement-validation'
import type { StatementPreferences } from '../../../../domain/statements/statement-validation'
import { Field, Panel } from '../../../shared/components/panels'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import type { ScreenProps } from '../../../shared/core/types'
import { Button } from '../../../shared/components/button'
import { NumberInput, Select, TimeInput } from '../../../shared/components/inputs'
import { closingPreferenceCommand, importPreferencesCommand } from '../commands/staging'

export function StatementImportPreferences({
  ledger,
  rev,
  saved,
}: {
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
  saved: ScreenProps['saved']
}) {
  const [typedTime, setTypedTime] = useState<string>(),
    [typedTolerance, setTypedTolerance] = useState<string>(),
    [savedHere, setSavedHere] = useState<{ replaced: StatementPreferences; value: StatementPreferences }>()
  const { save: submit, busy: pending, problem: error, setProblem: setError, operation } = useSave()
  const recorded = async () =>
    (await ledger.document<StatementPreferences>('statement-preferences')) ?? defaultStatementPreferences
  const read = useRead('statement-preferences', rev, recorded)
  // What was saved here stands until the book has been read again.
  const stored = savedHere && savedHere.replaced === read.value ? savedHere.value : read.value
  const time = typedTime ?? stored?.missingTime ?? '',
    tolerance = typedTolerance ?? (stored ? String(stored.tolerance) : '')
  const timeChanged = typedTime !== undefined && stored !== undefined && typedTime !== stored.missingTime
  const toleranceChanged =
    typedTolerance !== undefined && stored !== undefined && typedTolerance !== String(stored.tolerance)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!stored || pending || (!timeChanged && !toleranceChanged)) return
    const minutes = Number(tolerance)
    if (
      (timeChanged && !isTime(time)) ||
      (toleranceChanged && (!/^\d+$/.test(tolerance) || !Number.isInteger(minutes) || minutes < 0 || minutes > 60))
    ) {
      setError('Choose a time and a whole match window from 0 to 60 minutes.')
      return
    }
    const changes = {
      ...(timeChanged ? { missingTime: time } : {}),
      ...(toleranceChanged ? { tolerance: minutes } : {}),
    }
    let updated: StatementPreferences = { ...stored, ...changes }
    await submit(
      async () => {
        await ledger.command(importPreferencesCommand(operation(changes), changes))
        try {
          updated = await recorded()
        } catch {
          /* The save already succeeded; show the merged local change until rev refreshes. */
        }
      },
      () => {
        if (read.value) setSavedHere({ replaced: read.value, value: updated })
        setTypedTime(undefined)
        setTypedTolerance(undefined)
        saved('Statement import defaults saved to this book.')
      },
    )
  }
  return (
    <Panel className="separate statement-preferences" title="Statement import">
      <p className="caption">
        Saved in your encrypted vault and included in backups. The time applies to future imports with no printed time;
        saved entries keep their time.
      </p>
      <ReadNotice read={read} />
      <form className="form-grid" onSubmit={save}>
        <Field label="Time when the issuer prints none">
          <TimeInput
            value={time}
            disabled={!stored || pending}
            required
            onChange={(e) => setTypedTime(e.target.value === stored?.missingTime ? undefined : e.target.value)}
          />
        </Field>
        <Field label="Matching window (minutes either side)">
          <NumberInput
            min={0}
            max={60}
            step={1}
            inputMode="numeric"
            value={tolerance}
            disabled={!stored || pending}
            required
            onChange={(e) =>
              setTypedTolerance(stored && e.target.value === String(stored.tolerance) ? undefined : e.target.value)
            }
          />
        </Field>
        {error && (
          <p className="notice error wide" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions wide">
          <Button type="submit" disabled={!stored || pending || (!timeChanged && !toleranceChanged)}>
            {pending ? 'Saving…' : 'Save statement settings'}
          </Button>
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
  const recorded = choice(card)
  const [value, setValue] = useState<ClosingChoice>(recorded)
  const { save: submit, busy: pending, problem: error, operation } = useSave()
  useEffect(() => {
    setValue(recorded)
  }, [card.id, recorded])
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
    if (pending || needsIssuer || value === recorded) return
    await submit(
      () => ledger.command(closingPreferenceCommand(operation([card.id, value]), card.id, value)),
      () => {
        saved('Closing date preference saved. Recorded bills are unchanged.')
      },
    )
  }
  return (
    <Panel className="separate statement-preferences" title="Bill timing for this card">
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
          <Select value={value} disabled={pending} onChange={(e) => setValue(e.target.value as ClosingChoice)}>
            <option value="default">Use issuer default</option>
            <option value="next">Go to the next bill</option>
            <option value="current">Stay on the bill closing that day</option>
          </Select>
        </Field>
        <div className="form-actions">
          <Button type="submit" disabled={pending || needsIssuer || value === recorded}>
            {pending ? 'Saving…' : 'Save bill timing'}
          </Button>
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
