import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { cardMovementSelection, inMovementCycle } from '../../src/data/cards/card-activity'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { entryField } from '../../src/ui/features/entries/field-contract'
import { keepDraft, fillDraft } from '../../src/ui/features/entries/forms/form-draft'
import type { Draft } from '../../src/ui/features/entries/forms/form-draft'
import { FundingRows } from '../../src/ui/features/entries/fields/form-fields'
import { entryCommand } from '../../src/ui/features/entries/commands/entry'
import { entryDefaults, oneNoteEntry } from '../../src/ui/features/entries/commands/entry-defaults'
import { drawnNames, renderedForm } from '../support/rendered-form'

/** Minimal native-control stand-ins for the synchronous draft helpers. Control
 * identities for the accounting regression come from real rendered FundingRows. */
class InputControl {
  dataset: Record<string, string> = {}
  constructor(
    readonly name: string,
    public value: string,
    readonly type = 'text',
    public checked = false,
  ) {}
}
class SelectControl {
  dataset: Record<string, string> = {}
  readonly type = 'select-one'
  constructor(
    readonly name: string,
    public value: string,
    readonly options: { value: string }[],
  ) {}
}
class TextareaControl {
  dataset: Record<string, string> = {}
  readonly type = 'textarea'
  constructor(
    readonly name: string,
    public value: string,
  ) {}
}
const form = (...elements: (InputControl | SelectControl | TextareaControl)[]) =>
  ({ elements }) as unknown as HTMLFormElement

function withDraftControls<T>(run: () => T): T {
  const classes = {
    HTMLInputElement: InputControl,
    HTMLSelectElement: SelectControl,
    HTMLTextAreaElement: TextareaControl,
  }
  const originals = Object.keys(classes).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  try {
    for (const [key, value] of Object.entries(classes))
      Object.defineProperty(globalThis, key, { configurable: true, value })
    return run()
  } finally {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

function billChoices(markup: string) {
  return [...markup.matchAll(/<input\b[^>]*name="next-cycle"[^>]*>/g)].map(([tag]) => {
    const value = /\bvalue="([^"]+)"/.exec(tag)?.[1]
    assert.ok(value, 'The rendered choice has the actual card identity.')
    return new InputControl(entryField.nextCycle, value, 'checkbox', /\bchecked(?:=""|\s|\/)/.test(tag))
  })
}

test('a draft moved between entry types and card closing dates cannot move the wrong ₹400 charge', async () => {
  const ledger = await demoBook()
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const split = [
    { account: 'card', amount: '600.00' },
    { account: 'neo', amount: '400.00' },
  ]
  const markup = (day: string) =>
    renderToStaticMarkup(
      <form>
        <FundingRows data={data} mode="purchase" permitted={['card']} prefill={split} gross={100000} day={day} />
      </form>,
    )
  const before = markup('2026-12-10')
  const after = markup('2026-12-17')
  const carried = withDraftControls(() => {
    const initial = billChoices(before)
    assert.deepEqual(
      initial.map(({ value }) => value),
      ['card'],
    )
    initial[0].checked = true
    const draft: Draft = new Map()
    keepDraft(form(new InputControl(entryField.day, '2026-12-10'), ...initial), draft, 'purchase')
    // The date is edited in Income while the Expense choice is not mounted.
    keepDraft(form(new InputControl(entryField.day, '2026-12-17')), draft, 'income')

    const current = billChoices(after)
    assert.deepEqual(
      current.map(({ value }) => value),
      ['neo'],
    )
    const restoredDay = new InputControl(entryField.day, '')
    fillDraft(form(restoredDay, ...current), draft, 'purchase')
    assert.equal(restoredDay.value, '2026-12-17')

    // Returning to the exact same issuer does restore its deliberate choice.
    const same = billChoices(before)
    fillDraft(form(...same), draft, 'purchase')
    assert.equal(same[0].checked, true)
    return current
  })
  const rows = renderedForm(after)
  rows.data.delete(entryField.nextCycle)
  for (const control of carried) if (control.checked) rows.data.append(control.name, control.value)
  const typed = [
    [entryField.day, '2026-12-17'],
    [entryField.time, '12:08'],
    [entryField.title, 'Synthetic split'],
    [entryField.note, ''],
    [entryField.amount, '1000.00'],
    [entryField.category, 'food'],
    [entryField.shareCount, '0'],
  ]
  for (const [name, value] of typed) rows.data.set(name, value)
  // The rest of the editor draws these too, and they stay blank.
  const blank = [entryField.project, entryField.merchant, entryField.tags, entryField.receipt]
  const submitted = { data: rows.data, drawn: drawnNames([...typed.map(([name]) => name), ...blank], rows.drawn) }
  const req = { kind: 'entry', entryKind: 'purchase', account: 'card' } as const
  const { command, attachment } = await entryCommand(
    submitted,
    {
      operation: 'draft-identity-split',
      record: 'draft-identity-record',
      day: DEMO_DATE,
      label: 'Synthetic split',
    },
    {
      ...entryDefaults(req, data),
      mode: req.entryKind,
      correct: false,
      automaticLabel: oneNoteEntry(req, req.entryKind), // The explicit title in submitted still wins.
      accounts: data.accounts,
      statements: data.statements,
      refundReady: false,
      manualRefund: false,
      useReward: false,
      rewardCard: '',
      rewardPoints: '',
    },
  )
  assert.equal(command.type, 'purchase')
  assert.deepEqual(command.funding, [
    { account: 'card', amount: 60000 },
    { account: 'neo', amount: 40000 },
  ])
  await ledger.command(command, attachment)
  const entry = await ledger.entry(command.id)
  assert.equal(entry?.amount, 100000)
  assert.ok(!entry?.nextCycle?.includes('neo'), 'Axis must not inherit the HDFC checkbox selection.')
  const bill = cardMovementSelection('neo', data.statements, 'dec-neo', DEMO_MONTH, DEMO_DATE).movementCycle
  const unbilled = cardMovementSelection('neo', data.statements, 'unbilled', DEMO_MONTH, DEMO_DATE).movementCycle
  assert.ok(entry && inMovementCycle(entry, bill), '₹400 remains in the December Axis bill.')
  assert.ok(!inMovementCycle(entry, unbilled), 'The same ₹400 is not moved to the following bill.')
})

test('checking identity survives reorder and preserves deliberate unchecked and unseen defaults', () =>
  withDraftControls(() => {
    const draft: Draft = new Map()
    const box = (value: string, checked: boolean) => new InputControl('pick', value, 'checkbox', checked)
    const radio = (value: string, checked: boolean) => new InputControl('choice', value, 'radio', checked)
    keepDraft(
      form(box('first', true), box('second', false), radio('red', false), radio('blue', true)),
      draft,
      'purchase',
    )
    keepDraft(form(new InputControl('label', 'Shared lunch')), draft, 'income')
    const reordered = [
      box('second', true),
      box('first', false),
      box('new', true),
      radio('blue', false),
      radio('red', true),
    ]
    fillDraft(form(...reordered), draft, 'purchase')
    assert.deepEqual(
      reordered.map((el) => el.checked),
      [false, true, true, true, false],
    )
    // Checkable identity does not interfere with a text input sharing its name.
    const input = new InputControl('pick', 'A freeform field')
    keepDraft(form(input), draft, 'income')
    const same = box('first', false)
    const text = new InputControl('pick', '')
    fillDraft(form(same, text), draft, 'purchase')
    assert.equal(same.checked, true)
    assert.equal(text.value, 'A freeform field')
    // Explicit unchecking is recorded as false rather than absent.
    same.checked = false
    keepDraft(form(same), draft, 'purchase')
    const previously = box('first', true)
    fillDraft(form(previously), draft, 'purchase')
    assert.equal(previously.checked, false)
  }))

test('normal fields, repeated text, amount slots, and live-only controls keep their existing draft rules', () =>
  withDraftControls(() => {
    const live = new InputControl('confirmation', 'value', 'checkbox', true)
    live.dataset.live = ''
    const draft: Draft = new Map()
    keepDraft(
      form(
        new InputControl(entryField.amount, '100.25'),
        new InputControl('item', 'One'),
        new InputControl('item', 'Two'),
        new TextareaControl('note', 'Remember'),
        new SelectControl('account', 'main', [{ value: 'main' }]),
        live,
      ),
      draft,
      'purchase',
    )
    keepDraft(form(new InputControl(entryField.amount, '-0.99')), draft, 'adjustment')
    const income = new InputControl(entryField.amount, '')
    const adjustment = new InputControl(entryField.amount, '')
    const first = new InputControl('item', '')
    const second = new InputControl('item', '')
    const note = new TextareaControl('note', '')
    const available = new SelectControl('account', 'cash', [{ value: 'cash' }])
    const freshLive = new InputControl('confirmation', 'value', 'checkbox', false)
    freshLive.dataset.live = ''
    fillDraft(form(income, first, second, note, available, freshLive), draft, 'income')
    fillDraft(form(adjustment), draft, 'adjustment')
    assert.deepEqual(
      [income.value, adjustment.value, first.value, second.value, note.value, available.value],
      ['100.25', '-0.99', 'One', 'Two', 'Remember', 'cash'],
    )
    assert.equal(freshLive.checked, false)
  }))

test('a newly saved radio selection replaces an earlier selection no longer rendered', () =>
  withDraftControls(() => {
    const draft: Draft = new Map()
    const radio = (value: string, checked: boolean) => new InputControl('conditional', value, 'radio', checked)
    keepDraft(form(radio('old', true)), draft, 'purchase')
    keepDraft(form(radio('replacement', true)), draft, 'purchase')
    const current = [radio('replacement', false), radio('old', false)]
    fillDraft(form(...current), draft, 'purchase')
    assert.deepEqual(
      current.map((control) => control.checked),
      [true, false],
    )
  }))
