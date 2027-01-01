import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fmt, parseMoney } from '../../src/domain/core/math'
import { amountInputProps } from '../../src/ui/shared/components/form-controls'
import { fieldMessage } from '../../src/ui/shared/forms/field-messages'
import type { CheckedControl } from '../../src/ui/shared/forms/field-messages'

const told = (type: string, wrong: keyof ValidityState, more: Partial<CheckedControl> = {}) =>
  fieldMessage({ type, validationMessage: 'the browser’s own words', validity: { [wrong]: true }, ...more })

test('each empty field says what to do in the app’s own words', () => {
  assert.equal(told('text', 'valueMissing', amountInputProps), 'Enter an amount.')
  // The app's own keypad turns the phone's keyboard off.
  assert.equal(told('text', 'valueMissing', { ...amountInputProps, inputMode: 'none' }), 'Enter an amount.')
  assert.equal(told('text', 'valueMissing', { inputMode: 'decimal' }), 'Enter a number.')
  assert.equal(told('text', 'valueMissing'), 'Fill this in.')
  assert.equal(told('select-one', 'valueMissing'), 'Choose one from the list.')
  assert.equal(told('checkbox', 'valueMissing'), 'Tick this to continue.')
  assert.equal(told('file', 'valueMissing'), 'Choose a file.')
  assert.equal(told('date', 'valueMissing'), 'Enter a date.')
  assert.equal(told('time', 'valueMissing'), 'Enter a time.')
})

test('a filled field that is wrong says what is allowed', () => {
  assert.equal(told('text', 'patternMismatch', amountInputProps), 'Enter an amount like 1,250.50.')
  assert.equal(
    told('text', 'patternMismatch', { ...amountInputProps, inputMode: 'none', maxLength: -1 }),
    'Enter an amount like 1,250.50.',
  )
  assert.equal(told('text', 'patternMismatch', { pattern: '[0-9]{4}', maxLength: 4 }), 'Enter 4 digits.')
  // A browser answers -1 for a length that was never set.
  assert.equal(told('text', 'patternMismatch', { pattern: '[A-Z]+', maxLength: -1 }), 'the browser’s own words')
  assert.equal(told('password', 'tooShort', { minLength: 12 }), 'Use at least 12 characters.')
  assert.equal(told('date', 'badInput'), 'Enter the whole date.')
  assert.equal(told('date', 'rangeOverflow', { max: '2026-12-22' }), 'Choose 22 Dec 2026 or earlier.')
  for (const step of [undefined, '', '1']) assert.equal(told('number', 'stepMismatch', { step }), 'Enter a whole number.')
  assert.equal(told('number', 'stepMismatch', { step: '0.01' }), 'Enter a number with fewer decimal places.')
  assert.equal(told('number', 'rangeUnderflow', { min: '1' }), 'Enter 1 or more.')
  assert.equal(told('text', 'customError', { validationMessage: 'Enter a non-zero change.' }), 'Enter a non-zero change.')
})

test('a field takes an amount as the app shows it, and no more than it can read', () => {
  // The browser compiles a pattern with the v flag and matches all of the text.
  const field = new RegExp('^(?:' + amountInputProps.pattern + ')$', 'v')
  for (const typed of ['500', '-500', '1,23,456.07', ' 500 ', '₹ 500.00', fmt(12_34_567_89), fmt(-500_00), '−500.00', '₹-5']) {
    assert.match(typed, field)
    assert.doesNotThrow(() => parseMoney(typed), typed)
  }
  for (const typed of ['', '.50', '12.345', '5 0', 'abc', '₹', '5-', '--5', '-₹-5']) assert.doesNotMatch(typed, field)
})
