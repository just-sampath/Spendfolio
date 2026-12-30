import { useId } from 'react'
import { Delete, Keyboard } from 'lucide-react'

export function AmountKeypad({
  keypadOpen,
  setKeypadOpen,
  saving,
  busy,
  mode,
  amountInput,
  changeAmount,
}: {
  keypadOpen: boolean
  setKeypadOpen: (open: boolean) => void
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
    const current = target.value.replaceAll(',', '')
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
      {' '}
      <button
        type="button"
        className="button secondary keypad-toggle"
        disabled={saving}
        aria-expanded={keypadOpen}
        aria-controls={keypadId}
        onClick={() => setKeypadOpen(!keypadOpen)}
      >
        <Keyboard size={17} aria-hidden="true" />
        {keypadOpen ? 'Hide keypad' : 'Show keypad'}
      </button>
      <div className="calculator-keys" id={keypadId} role="group" aria-label="Amount keypad">
        {[
          '1',
          '2',
          '3',
          '4',
          '5',
          '6',
          '7',
          '8',
          '9',
          '.',
          '0',
          mode === 'adjustment' ? 'sign' : '00',
          'backspace',
        ].map((key) => (
          <button
            key={key}
            className={'button secondary key-' + (key === 'backspace' ? 'backspace' : 'digit')}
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
            {key === 'backspace' ? <Delete size={19} /> : key === 'sign' ? '±' : key}
          </button>
        ))}
      </div>
    </>
  )
}
