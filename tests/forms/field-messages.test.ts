import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fmt, parseMoney } from '../../src/domain/core/math'
import { amountInputProps } from '../../src/ui/shared/components/form-controls'
import { fieldMessage, showFieldMessages } from '../../src/ui/shared/forms/field-messages'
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

/** Just enough of a page for the one listener: parts inside parts, attributes, and a next frame to ask for. */
class Part {
  id = ''
  textContent = ''
  dataset: Record<string, string> = {}
  children: Part[] = []
  parentElement?: Part
  attributes = new Map<string, string>()
  constructor(
    readonly tag: string,
    ...inside: Part[]
  ) {
    for (const part of inside) this.append(part)
  }
  get isConnected(): boolean {
    return this.tag === 'page' || Boolean(this.parentElement?.isConnected)
  }
  append(part: Part) {
    part.parentElement = this
    this.children.push(part)
  }
  after(part: Part) {
    this.parentElement!.append(part)
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((part) => part !== this)
    this.parentElement = undefined
  }
  closest(tag: string): Part | null {
    return this.tag === tag ? this : (this.parentElement?.closest(tag) ?? null)
  }
  getAttribute = (name: string) => this.attributes.get(name) ?? null
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value)
  removeAttribute = (name: string) => void this.attributes.delete(name)
}
class Details extends Part {
  open = false
}
class Field extends Part {
  willValidate = true
  validationMessage = ''
  focused = 0
  constructor(
    readonly type: string,
    readonly name: string,
    readonly form: Part,
    readonly validity = { valueMissing: true, valid: false },
  ) {
    super('input')
  }
  focus() {
    this.focused++
  }
}
function openPage(...inside: Part[]) {
  const heard = new Map<string, (event: unknown) => void>()
  const frames: (() => void)[] = []
  const kept = { details: globalThis.HTMLDetailsElement, frame: globalThis.requestAnimationFrame }
  Object.assign(globalThis, { HTMLDetailsElement: Details, requestAnimationFrame: (draw: () => void) => frames.push(draw) })
  const page = new Part('page', ...inside)
  const send = (type: string, target?: Part) => heard.get(type)!({ target, preventDefault: () => {} })
  const draw = () => {
    for (const frame of frames.splice(0)) frame()
  }
  showFieldMessages({
    createElement: (tag: string) => new Part(tag),
    addEventListener: (type: string, listener: (event: unknown) => void) => heard.set(type, listener),
  } as unknown as Document)
  const messages = (part: Part = page): string[] =>
    part.children.flatMap((child) => (child.id.startsWith('field-error') ? [child.textContent] : messages(child)))
  return {
    messages,
    refuse: (...fields: Field[]) => {
      for (const field of fields) send('invalid', field)
      draw()
    },
    change: () => {
      send('change')
      draw()
    },
    close: () =>
      Object.assign(globalThis, { HTMLDetailsElement: kept.details, requestAnimationFrame: kept.frame }),
  }
}

test('a refused choice has one message, which goes when one option is picked', () => {
  const form = new Part('form')
  const options = ['before', 'after'].map(() => new Field('radio', 'side', form))
  const page = openPage(new Part('fieldset', ...options))
  try {
    page.refuse(...options)
    assert.deepEqual(page.messages(), ['Choose one.'])
    for (const option of options)
      assert.deepEqual(
        [option.getAttribute('aria-invalid'), option.getAttribute('aria-describedby')],
        ['true', 'field-error-1'],
      )
    assert.deepEqual(
      options.map((option) => option.focused),
      [1, 0],
    )
    for (const option of options) Object.assign(option.validity, { valueMissing: false, valid: true })
    page.change()
    assert.deepEqual(page.messages(), [])
    for (const option of options) assert.equal(option.attributes.size, 0)
  } finally {
    page.close()
  }
})

test('a message opens the part it is in, and goes when the form asks something else', () => {
  const form = new Part('form')
  form.dataset.mode = 'expense'
  const field = new Field('date', 'day', form)
  const folded = new Details('details', field)
  const page = openPage(folded)
  try {
    page.refuse(field)
    assert.equal(folded.open, true)
    page.change()
    assert.deepEqual(page.messages(), ['Enter a date.'])
    form.dataset.mode = 'income'
    page.change()
    assert.deepEqual(page.messages(), [])
    assert.equal(field.attributes.size, 0)
  } finally {
    page.close()
  }
})

test('a message stays linked to its field when the hint under it comes or goes', () => {
  const field = new Field('date', 'day', new Part('form'))
  const page = openPage(new Part('label', field))
  try {
    page.refuse(field)
    // React writes the hint's own id over what is there, and takes all of it away with the hint.
    field.setAttribute('aria-describedby', 'day-hint')
    page.change()
    assert.equal(field.getAttribute('aria-describedby'), 'day-hint field-error-1')
    field.removeAttribute('aria-describedby')
    page.change()
    assert.equal(field.getAttribute('aria-describedby'), 'field-error-1')
  } finally {
    page.close()
  }
})
