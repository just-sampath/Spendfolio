import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { entryField } from '../../src/ui/features/entries/field-contract'
import { keepDraft, fillDraft, savedCustomTitle, titleSlot } from '../../src/ui/features/entries/forms/form-draft'
import type { Draft } from '../../src/ui/features/entries/forms/form-draft'
import { entryCommand } from '../../src/ui/features/entries/commands/entry'
import { entryDefaults, oneNoteEntry } from '../../src/ui/features/entries/commands/entry-defaults'
import Forms from '../../src/ui/features/entries/forms/forms'
import { CustomDescription, EntryMetadata } from '../../src/ui/features/entries/forms/entry/entry-context-fields'
import type { Command, Entry } from '../../src/domain/core/model'
import type { EntryMode, EntryRequest, ScreenProps } from '../../src/ui/shared/core/types'
import { renderedForm } from '../support/rendered-form'
import { entryAfter, submitEntry } from '../support/entry-steps'
import type { EntryState } from '../support/entry-steps'

class InputControl {
  readonly type = 'text'
  dataset: Record<string, string> = {}
  constructor(
    readonly name: string,
    public value: string,
    readonly required = false,
  ) {}
}
const form = (...elements: InputControl[]) => ({ elements }) as unknown as HTMLFormElement
function withControls<T>(run: () => T): T {
  const classes = { HTMLInputElement: InputControl, HTMLSelectElement: class {}, HTMLTextAreaElement: class {} }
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

function descriptionControl(markup: string) {
  const tag = [...markup.matchAll(/<input\b[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes('name="title"'))
  assert.ok(tag, 'Each entry kind has a description control.')
  return new InputControl(
    entryField.title,
    String(renderedForm(markup).data.get(entryField.title) ?? ''),
    /\brequired(?:=""|\s|\/)/.test(tag),
  )
}
const noop = () => {}
async function workspace(): Promise<ScreenProps> {
  const ledger = await demoBook()
  return {
    data: await loadWorkspace(ledger, DEMO_MONTH),
    ledger,
    month: DEMO_MONTH,
    day: DEMO_DATE,
    demo: true,
    rev: await ledger.adapter.revision(),
    todayForAction: () => DEMO_DATE,
    remindersFailed: false,
    navigate: noop,
    open: noop,
    inspect: noop,
    saved: noop,
  }
}
const request = (mode: EntryMode): EntryRequest => ({ kind: 'entry', entryKind: mode, account: 'main' })
const draw = (p: ScreenProps, mode: EntryMode) =>
  renderToStaticMarkup(
    <Forms p={p} req={request(mode)} after={noop} close={noop} saving={false} beginSave={() => noop} />,
  )
async function saveExpense(p: ScreenProps, markup: string, title: string, note: string, operation: string) {
  const f = renderedForm(markup, {
    [entryField.title]: title,
    [entryField.note]: note,
    [entryField.amount]: '22.17',
    [entryField.category]: 'food',
    [entryField.time]: '11:30',
  })
  const req = request('purchase')
  const { command, attachment } = await entryCommand(
    f,
    { operation, record: operation + ':record', day: DEMO_DATE, label: 'Expense' },
    {
      ...entryDefaults(req, p.data),
      mode: 'purchase',
      automaticLabel: oneNoteEntry(req, 'purchase'),
      correct: false,
      accounts: p.data.accounts,
      statements: p.data.statements,
      refundReady: false,
      manualRefund: false,
      useReward: false,
      rewardCard: '',
      rewardPoints: '',
    },
  )
  await p.ledger.command(command, attachment)
  return p.ledger.entry(operation)
}

test('an adjustment description cannot silently override an expense note after returning to Expense', async () => {
  const p = await workspace()
  const expense = draw(p, 'purchase'),
    adjustment = draw(p, 'adjustment')
  assert.match(expense, /class="wide form-details custom-description"/)
  const restored = withControls(() => {
    const draft: Draft = new Map()
    const initial = descriptionControl(expense)
    const note = new InputControl(entryField.note, 'Chai with friends')
    assert.equal(initial.required, false)
    keepDraft(form(initial, note), draft, 'purchase')
    const explicit = descriptionControl(adjustment)
    assert.equal(explicit.required, true)
    fillDraft(form(explicit), draft, 'adjustment')
    explicit.value = 'Cash balance check'
    keepDraft(form(explicit, note), draft, 'adjustment')
    const title = descriptionControl(expense)
    const returnedNote = new InputControl(entryField.note, '')
    fillDraft(form(title, returnedNote), draft, 'purchase')
    return { title: title.value, note: returnedNote.value }
  })
  const entry = await saveExpense(p, expense, restored.title, restored.note, 'description-draft-purchase')
  assert.equal(entry?.amount, 2217)
  assert.equal(entry?.note, 'Chai with friends')
  assert.equal(entry?.label, 'Chai with friends')
})

test('intentional custom labels stay in their own mode, are visible on return, and persist over the shared note', async () => {
  const p = await workspace()
  const expense = draw(p, 'purchase')
  const income = draw(p, 'income')
  const transfer = draw(p, 'transfer')
  const adjustment = draw(p, 'adjustment')
  const refund = draw(p, 'refund')
  const restored = withControls(() => {
    const draft: Draft = new Map()
    const note = new InputControl(entryField.note, 'Chai with friends')
    const expenseTitle = descriptionControl(expense)
    expenseTitle.value = 'Evening cafe'
    keepDraft(form(expenseTitle, note), draft, 'purchase')
    for (const [mode, markup, title] of [
      ['income', income, 'Monthly salary'],
      ['transfer', transfer, 'Wallet transfer'],
      ['adjustment', adjustment, 'Cash balance check'],
      ['refund', refund, 'Refund from shop'],
    ] as const) {
      const next = descriptionControl(markup)
      const sharedNote = new InputControl(entryField.note, '')
      fillDraft(form(next, sharedNote), draft, mode)
      assert.equal(next.value, '', 'Another mode never inherits a description.')
      assert.equal(sharedNote.value, note.value)
      next.value = title
      keepDraft(form(next, sharedNote), draft, mode)
    }
    for (const [mode, markup, title] of [
      ['adjustment', adjustment, 'Cash balance check'],
      ['refund', refund, 'Refund from shop'],
      ['income', income, 'Monthly salary'],
      ['transfer', transfer, 'Wallet transfer'],
    ] as const) {
      const next = descriptionControl(markup)
      fillDraft(form(next), draft, mode)
      assert.equal(next.value, title, 'Returning to the same role restores its own description.')
    }
    const current = descriptionControl(expense)
    const currentNote = new InputControl(entryField.note, '')
    fillDraft(form(current, currentNote), draft, 'purchase')
    const remembered = savedCustomTitle(draft, 'purchase')
    assert.equal(remembered, current.value)
    assert.equal(remembered, 'Evening cafe')
    const disclosed = renderToStaticMarkup(
      <form>
        <CustomDescription mode="purchase" initial={remembered} />
      </form>,
    )
    assert.match(disclosed, /<details[^>]*\bopen=""/, 'A non-empty override stays visible after a mode switch.')
    assert.equal(renderedForm(disclosed).data.get(entryField.title), 'Evening cafe')
    current.value = ''
    keepDraft(form(current, currentNote), draft, 'purchase')
    const cleared = renderToStaticMarkup(
      <form>
        <CustomDescription mode="purchase" initial={savedCustomTitle(draft, 'purchase')} />
      </form>,
    )
    assert.doesNotMatch(cleared, /<details[^>]*\bopen=""/)
    assert.equal(renderedForm(cleared).data.get(entryField.title), '')
    return { title: remembered!, note: currentNote.value }
  })
  const entry = await saveExpense(p, expense, restored.title, restored.note, 'description-draft-intentional')
  assert.equal(entry?.amount, 2217)
  assert.equal(entry?.note, 'Chai with friends')
  assert.equal(entry?.label, 'Evening cafe')
})

test('a note carried to an entry type that folds it away opens its section', async () => {
  const p = await workspace()
  const leave = (typed: Partial<Record<'note' | 'merchant' | 'tags', string>>, next: EntryMode) => (state: EntryState) => {
    state.formRef.current = form(...Object.entries(typed).map(([name, value]) => new InputControl(name, value)))
    state.selectMode(next)
  }
  const open = (noteVisible: boolean, ...steps: ((state: EntryState) => void)[]) =>
    withControls(() => {
      const req = request('income')
      const { html } = entryAfter(p, req, steps, (state) => (
        <EntryMetadata data={p.data} req={req} state={state} singleNote={false} noteVisible={noteVisible} />
      ))
      assert.equal(renderedForm(html).data.has(entryField.note), !noteVisible)
      return /<details[^>]* open=""/.test(html)
    })
  const empty = { note: '', merchant: '', tags: '' }
  const typed = { ...empty, note: 'Chai with friends' }
  assert.equal(open(false), false)
  assert.equal(open(false, leave(empty, 'lend')), false)
  assert.equal(open(false, leave({ ...empty, note: ' \n' }, 'lend')), false)
  for (const mode of ['lend', 'refund', 'card-payment', 'adjustment'] as const)
    assert.equal(open(false, leave(typed, mode)), true, mode)
  // Back where the note has its own place, only what else was typed in the section keeps it open.
  const back = (kept: typeof empty) => open(true, leave(typed, 'lend'), leave(kept, 'income'))
  assert.equal(back(typed), false)
  assert.equal(back({ ...typed, merchant: 'Corner cafe' }), true)
  assert.equal(back({ ...typed, tags: 'weekend' }), true)
})

test('Edit, Correct and Duplicate keep one note for an entry that its note named, and keep a typed name', async () => {
  const p = await workspace()
  let sent: Command | undefined
  const command = p.ledger.command.bind(p.ledger)
  p.ledger.command = (next, attachment) => {
    sent = next
    return command(next, attachment)
  }
  const long = 'A'.repeat(99) + '🪴 and more'
  const everyday = {
    purchase: { funding: [{ account: 'main', amount: 120_00 }], category: 'food', shares: [] },
    income: { account: 'main', amount: 120_00 },
    transfer: { from: 'main', to: 'savings', amount: 120_00 },
  } as const
  const names = { purchase: 'Expense', income: 'Income', transfer: 'Transfer' } as const
  let id = 0
  const post = async (type: keyof typeof everyday, label: string, note?: string, merchant?: string) => {
    const entry = 'named-' + ++id
    await p.ledger.command({ id: entry, day: DEMO_DATE, time: '10:15', type, label, note, merchant, ...everyday[type] } as Command)
    return (await p.ledger.entry(entry))!
  }
  const asked = (source: Entry, how: 'amend' | 'correct' | 'duplicate'): EntryRequest =>
    how === 'amend'
      ? { kind: 'entry', entryKind: 'amend', purchase: source.id, source }
      : { kind: 'entry', entryKind: source.kind as EntryMode, source, action: how }
  const drawn = (req: EntryRequest) =>
    renderToStaticMarkup(<Forms p={p} req={req} after={noop} close={noop} saving={false} beginSave={() => noop} />)
  /** Saves through the form's own submit and returns the entry that now stands. */
  const saved = async (source: Entry, how: 'amend' | 'correct' | 'duplicate', fill: Record<string, string>) => {
    const req = asked(source, how)
    sent = undefined
    await submitEntry(entryAfter(p, req, []).state, renderedForm(drawn(req), { [entryField.time]: '10:15', ...fill }))
    assert.ok(sent, 'The form saved.')
    const { id } = sent as Command
    return (await p.ledger.entry({ amend: source.id, correct: id + ':corrected', duplicate: id }[how]))!
  }
  for (const how of ['amend', 'correct', 'duplicate'] as const) {
    for (const type of ['purchase', 'income', 'transfer'] as const) {
      const source = await post(type, 'Chai with friends', 'Chai with friends\nPlatform 4')
      const markup = drawn(asked(source, how))
      assert.match(markup, /custom-description/, how + ' ' + type)
      const fields = renderedForm(markup)
      assert.deepEqual([fields.data.get('title'), fields.data.get('note')], ['', 'Chai with friends\nPlatform 4'])
      const kept = await saved(source, how, {})
      assert.deepEqual([kept.label, kept.note, kept.amount], [source.label, source.note, source.amount])
      const renamed = await saved(await post(type, 'Tea', 'Tea'), how, { note: 'Filter coffee\nTwo cups' })
      assert.deepEqual([renamed.label, renamed.note], ['Filter coffee', 'Filter coffee\nTwo cups'])
      const cleared = await saved(await post(type, 'Tea', 'Tea'), how, { note: '' })
      assert.deepEqual([cleared.label, cleared.note], [names[type], undefined])
      const custom = await saved(await post(type, 'Tea', 'Tea'), how, { title: 'My own name' })
      assert.deepEqual([custom.label, custom.note], ['My own name', 'Tea'])
      // Without a note, the entry took the name of its type. A note added now names it.
      const added = await saved(await post(type, names[type]), how, { note: 'Lunch' })
      assert.deepEqual([added.label, added.note], ['Lunch', 'Lunch'])
    }
    assert.match(drawn(asked(await post('purchase', 'A'.repeat(99), long), how)), /custom-description/)
    await command({ id: 'credit-' + how, day: DEMO_DATE, label: 'Card credit', note: 'Card credit', type: 'cashback', account: 'card', amount: 5_25 })
    const credit = (await p.ledger.entry('credit-' + how))!
    // A name that was typed, came from a merchant, or belongs to another kind keeps its own required field.
    for (const source of [
      await post('purchase', 'Birthday dinner', 'Table for six'),
      await post('purchase', 'Corner cafe', undefined, 'Corner cafe'),
      await post('income', 'Expense'),
      credit,
    ]) {
      if (source.kind === 'cashback' && how !== 'amend') continue
      const markup = drawn(asked(source, how))
      assert.doesNotMatch(markup, /custom-description/, how + ' ' + source.label)
      assert.equal(renderedForm(markup).data.get('title'), source.label)
      assert.equal((await saved(source, how, { note: 'Another note' })).label, source.label)
    }
  }
})

test('the required and optional roles within a mode cannot restore each other', () =>
  withControls(() => {
    const draft: Draft = new Map()
    const custom = new InputControl(entryField.title, 'Optional cafe label')
    keepDraft(form(custom), draft, 'purchase')
    const required = new InputControl(entryField.title, 'Template title', true)
    fillDraft(form(required), draft, 'purchase')
    assert.equal(required.value, 'Template title')
    required.value = 'Explicit description'
    keepDraft(form(required), draft, 'purchase')
    const next = new InputControl(entryField.title, '')
    fillDraft(form(next), draft, 'purchase')
    assert.equal(next.value, 'Optional cafe label')
    const restored = new InputControl(entryField.title, '', true)
    fillDraft(form(restored), draft, 'purchase')
    assert.equal(restored.value, 'Explicit description')
    assert.notEqual(titleSlot('purchase', false), titleSlot('purchase', true))
    assert.notEqual(titleSlot('adjustment', true), titleSlot('refund', true))
    assert.notEqual(titleSlot('income', false), titleSlot('transfer', false))
  }))
