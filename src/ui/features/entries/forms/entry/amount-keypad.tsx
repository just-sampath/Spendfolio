import { useId } from 'react'
import { Delete, Keyboard, Calculator } from 'lucide-react'
import { typedAmount } from '../../../../../domain/core/math'
import { Button } from '../../../../shared/components/button'

export function AmountKeypad({
  keypadOpen,
  amountMethod,
  showKeypad,
  hideKeypad,
  useDeviceKeyboard,
  saving,
  busy,
  mode,
  amountInput,
  changeAmount,
}: {
  keypadOpen: boolean
  amountMethod: 'keypad' | 'keyboard'
  showKeypad: () => void
  hideKeypad: () => void
  useDeviceKeyboard: () => void
  saving: boolean
  busy: boolean
  mode: string
  amountInput: React.RefObject<HTMLInputElement | null>
  changeAmount: (raw: string) => void
}) {
  const keypadId = useId()
  const amountKey = (key: string) => {
    const target = amountInput.current
    if (!target || target.disabled) return
    const current = typedAmount(target.value).replaceAll(',', '')
    const next =
      key === 'backspace'
        ? current.slice(0, -1)
        : key === 'sign'
          ? current.startsWith('-')
            ? current.slice(1)
            : '-' + current
          : key === '.' && (current === '' || current === '-')
            ? current + '0.'
            : current === '0' && key !== '.'
              ? key === '00'
                ? '0'
                : key
              : current + key
    if (!/^-?\d{0,13}(\.\d{0,2})?$/.test(next)) return
    target.value = next
    changeAmount(next)
  }
  return (
    <>
      <div className="entry-keypad-actions" data-draft-ui="">
        <Button
          className="keypad-toggle"
          size="compact"
          disabled={saving || busy}
          aria-expanded={keypadOpen}
          aria-controls={keypadId}
          onClick={keypadOpen ? hideKeypad : showKeypad}
        >
          <Calculator size={16} aria-hidden="true" />
          {keypadOpen ? 'Hide keypad' : 'Show keypad'}
        </Button>
        {amountMethod === 'keypad' && (
          <Button className="keyboard-toggle" size="compact" disabled={saving || busy} onClick={useDeviceKeyboard}>
            <Keyboard size={16} aria-hidden="true" /> Use device keyboard
          </Button>
        )}
      </div>
      <div className="calculator-keys" id={keypadId} role="group" aria-label="Amount keypad">
        {[
          '7',
          '8',
          '9',
          '4',
          '5',
          '6',
          '1',
          '2',
          '3',
          '.',
          '0',
          mode === 'adjustment' ? 'sign' : '00',
          'backspace',
        ].map((key) => (
          <Button
            key={key}
            className={'key-' + (key === 'backspace' ? 'backspace' : 'digit')}
            aria-label={
              key === 'backspace'
                ? 'Erase last digit'
                : key === 'sign'
                  ? 'Toggle minus sign'
                  : key === '.'
                    ? 'Decimal point'
                    : 'Digit ' + key
            }
            type="button"
            disabled={saving || busy}
            onClick={() => amountKey(key)}
          >
            {key === 'backspace' ? <Delete size={19} aria-hidden="true" /> : key === 'sign' ? '±' : key}
          </Button>
        ))}
      </div>
    </>
  )
}
