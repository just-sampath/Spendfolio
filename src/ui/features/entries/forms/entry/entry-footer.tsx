import { Check, ShieldCheck } from 'lucide-react'
import { fmt } from '../../../../../domain/core/math'
import { Button } from '../../../../shared/components/button'
import type { EntryRequest } from '../../../../shared/core/types'
import { AmountKeypad } from './amount-keypad'
import type { FormProps } from '../form-shell'
import type { EntryState } from './entry-section-props'

/** The keypad and the Save button of the entry form. */
export function EntryFooter({
  action,
  fast,
  hasKeypad,
  saving,
  close,
  mode,
  busy,
  keypadOpen,
  setKeypadOpen,
  amountMethod,
  showKeypad,
  useDeviceKeyboard,
  amountInput,
  changeAmount,
  sourceBlocked,
  useReward,
  discount,
  visibleAmount,
  saveAmount,
}: Pick<
  EntryState,
  | 'mode'
  | 'busy'
  | 'keypadOpen'
  | 'setKeypadOpen'
  | 'amountMethod'
  | 'showKeypad'
  | 'useDeviceKeyboard'
  | 'amountInput'
  | 'changeAmount'
  | 'sourceBlocked'
  | 'useReward'
  | 'discount'
  | 'visibleAmount'
  | 'saveAmount'
> &
  Pick<EntryRequest, 'action'> &
  Pick<FormProps, 'saving' | 'close'> & { fast: boolean; hasKeypad: boolean }) {
  return (
    <div
      className={
        'modal-foot ' +
        (hasKeypad ? 'calculator-deck' + (keypadOpen ? ' keypad-open' : ' keypad-closed') : fast ? '' : 'form-feedback')
      }
    >
      {hasKeypad && (
        <AmountKeypad
          keypadOpen={keypadOpen}
          amountMethod={amountMethod}
          showKeypad={showKeypad}
          hideKeypad={() => setKeypadOpen(false)}
          useDeviceKeyboard={useDeviceKeyboard}
          saving={saving}
          busy={busy}
          mode={mode}
          amountInput={amountInput}
          changeAmount={changeAmount}
        />
      )}
      <div className="save-actions">
        <p>
          <ShieldCheck size={15} /> Stays on this device
        </p>
        <Button tone="secondary" disabled={saving || busy} onClick={close}>
          Cancel
        </Button>
        <Button
          type="submit"
          tone="primary"
          disabled={
            saving ||
            busy ||
            sourceBlocked ||
            (useReward && (discount === undefined || visibleAmount === undefined || discount > visibleAmount))
          }
        >
          {busy ? (
            'Saving…'
          ) : (
            <>
              <Check size={17} />{' '}
              {action === 'correct'
                ? 'Save correction'
                : fast && mode !== 'amend' && mode !== 'reversal'
                  ? saveAmount !== undefined
                    ? 'Save ' + fmt(saveAmount)
                    : 'Record entry'
                  : mode === 'reversal'
                    ? 'Record reversal'
                    : 'Save'}
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
