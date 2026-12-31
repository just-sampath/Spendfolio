import { dateName } from '../../../../../domain/core/math'
import { Money } from '../../../../shared/components/panels'
import { Button } from '../../../../shared/components/button'
import type { EntryMode, ScreenProps } from '../../../../shared/core/types'
import { everyday } from '../../commands/entry-defaults'
import { EntryTypeMenu } from '../../fields/editor-controls'
import { entryField } from '../../field-contract'
import { Amount } from '../../fields/form-fields'
import { amountSlot, titleSlot } from '../form-draft'
import { owes } from '../../fields/owed-check'
import { NameField } from '../../fields/fields'
import type { EntryState } from './entry-section-props'
import { entryModeLabels as types } from './use-entry-controller'

export function EntryTypeSwitch({ mode, selectMode }: Pick<EntryState, 'mode' | 'selectMode'>) {
  return (
    <div className="entry-type wide">
      <div className="segmented" role="group" aria-label="Common entry types">
        {everyday.map((k) => (
          <Button tone="bare" key={k} aria-pressed={mode === k} onClick={() => selectMode(k)}>
            {types[k]}
          </Button>
        ))}
      </div>
      <EntryTypeMenu types={types} selected={mode} pick={selectMode} />
    </div>
  )
}

export function SettlementPreview({
  settlement,
  accounts,
}: {
  settlement: NonNullable<EntryState['defaults']['settlement']>
  accounts: ScreenProps['data']['accounts']
}) {
  return (
    <div className="settlement-preview wide" role="group" aria-label="Linked settlement">
      <div>
        <span className="inline-caption">{settlement.remaining > 0 ? 'Reimbursement' : 'Repayment'}</span>
        <strong>{settlement.label}</strong>
        <small>
          {accounts.find((a) => a.id === settlement.person)?.name} · {dateName(settlement.day, true)}
        </small>
      </div>
      <div className="settlement-remaining">
        <small>Outstanding</small>
        <Money value={Math.abs(settlement.remaining)} />
      </div>
      <p>The outstanding amount is filled in. Change it for a partial settlement.</p>
    </div>
  )
}

export function EntryAmountField({
  mode,
  entryDefault,
  changeAmount,
  amountInput,
  amountMethod,
  amountProblem,
  adjusting,
}: Pick<
  EntryState,
  'entryDefault' | 'changeAmount' | 'amountInput' | 'amountMethod' | 'amountProblem' | 'adjusting'
> & { mode: EntryMode }) {
  return (
    <Amount
      key={amountSlot(mode)}
      label={
        mode === 'purchase'
          ? 'Full amount (₹)'
          : mode === 'valuation'
            ? 'Absolute holding value (₹)'
            : mode === 'adjustment'
              ? 'Signed change (₹)'
              : 'Amount (₹)'
      }
      name={entryField.amount}
      initial={entryDefault}
      prominent
      onValue={changeAmount}
      inputRef={amountInput}
      inputMode={amountMethod === 'keypad' ? 'none' : 'decimal'}
      error={amountProblem}
      suffix={
        mode === 'valuation'
          ? 'Enter the confirmed value; only its difference is posted.'
          : mode === 'adjustment'
            ? owes(adjusting?.kind)
              ? 'Use a minus sign to add to what you owe.'
              : 'Use a minus sign to reduce this balance.'
            : undefined
      }
    />
  )
}

/** The description that an entry type requires, filled in from what the form started with. */
export function EntryDescription({
  mode,
  originalEntry,
  defaults,
}: Pick<EntryState, 'mode' | 'originalEntry'> & {
  defaults: Pick<EntryState['defaults'], 'dup' | 'sub' | 'insurance' | 'template' | 'settlement'>
}) {
  const { dup, sub, insurance, template, settlement } = defaults
  return (
    <NameField
      key={titleSlot(mode, true)}
      mode={mode}
      initial={
        mode === 'reversal'
          ? 'Reversal · ' + (originalEntry?.label ?? 'entry')
          : mode === 'amend'
            ? originalEntry?.label
            : (dup?.label ??
              sub?.name ??
              insurance?.name ??
              template?.name ??
              (settlement
                ? ((settlement.remaining > 0 ? 'Reimbursement · ' : 'Repayment · ') + settlement.label).slice(0, 100)
                : undefined))
      }
      caption="Description"
    />
  )
}
