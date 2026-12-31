import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { entryField } from '../../src/ui/features/entries/field-contract'
import { keepDraft, fillDraft } from '../../src/ui/features/entries/forms/form-draft'
import type { Draft } from '../../src/ui/features/entries/forms/form-draft'
import { entryCommand } from '../../src/ui/features/entries/commands/entry'
import { entryDefaults, oneNoteEntry } from '../../src/ui/features/entries/commands/entry-defaults'
import { OwedAfter } from '../../src/ui/features/entries/fields/owed-check'
import { holdingKinds } from '../../src/domain/core/model'
import type { Account } from '../../src/domain/core/model'
import { balanceAccountSelection, requireBalanceAccount } from '../../src/ui/features/entries/forms/entry/balance-account'
import Forms from '../../src/ui/features/entries/forms/forms'
import type { EntryMode, EntryRequest, ScreenProps } from '../../src/ui/shared/core/types'
import { renderedForm, submittedControls } from '../support/rendered-form'
import { rupees } from '../../src/domain/core/math'
import { entryAfter, screen } from '../support/entry-steps'
import type { EntryState } from '../support/entry-steps'

class SelectControl {
  type = 'select-one'
  name = entryField.account
  dataset: Record<string, string> = {}
  options = [{ value: '' }, { value: 'card' }, { value: 'cash' }]
  constructor(public value: string) {}
}
class InputControl {
  type = 'text'
  dataset: Record<string, string> = {}
  constructor(
    readonly name: string,
    public value: string,
  ) {}
}
const form = (...elements: (SelectControl | InputControl)[]) => ({ elements }) as unknown as HTMLFormElement
function withControls<T>(run: () => T): T {
  const classes = { HTMLSelectElement: SelectControl, HTMLInputElement: InputControl, HTMLTextAreaElement: class {} }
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

test('an Income account draft cannot redirect a confirmed ₹150 adjustment from the card to Cash', async () => {
  const ledger = await demoBook()
  await ledger.command({
    id: 'synthetic-card-balance',
    day: DEMO_DATE,
    label: 'Synthetic owed balance',
    type: 'adjustment',
    account: 'card',
    amount: -10000,
    absolute: true,
  })
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const card = data.accounts.find((account) => account.id === 'card')!
  assert.equal(card.balance, -10000)
  const selected = withControls(() => {
    const draft: Draft = new Map()
    keepDraft(form(new SelectControl('card'), new InputControl(entryField.amount, '150.00')), draft, 'adjustment')
    keepDraft(form(new SelectControl('cash'), new InputControl(entryField.amount, '60.00')), draft, 'income')
    const restored = new SelectControl('card')
    const amount = new InputControl(entryField.amount, '')
    fillDraft(form(restored, amount), draft, 'adjustment')
    assert.equal(amount.value, '150.00')
    return restored.value
  })
  assert.match(
    renderToStaticMarkup(<OwedAfter kind={card.kind} before={card.balance} change={15000} />),
    /Yes, your bank owes me ₹50.00/,
  )
  const f = submittedControls([
    [entryField.account, selected],
    [entryField.amount, '150.00'],
    [entryField.title, 'Confirmed adjustment'],
    [entryField.day, DEMO_DATE],
    [entryField.time, '11:30'],
    [entryField.note, ''],
    [entryField.merchant, ''],
    [entryField.tags, ''],
    [entryField.receipt, null],
  ])
  const req = { kind: 'entry', entryKind: 'adjustment', account: 'card' } as const
  const beforeCash = (await ledger.document<Account>('cash'))!.balance
  const { command, attachment } = await entryCommand(
    f,
    { operation: 'balance-draft-entry', record: 'balance-draft-record', label: 'Synthetic adjustment', day: DEMO_DATE },
    {
      ...entryDefaults(req, data),
      mode: req.entryKind,
      automaticLabel: oneNoteEntry(req, req.entryKind),
      correct: false,
      accounts: data.accounts,
      statements: data.statements,
      refundReady: false,
      manualRefund: false,
      useReward: false,
      rewardCard: '',
      rewardPoints: '',
    },
  )
  assert.equal(command.type, 'adjustment')
  await ledger.command(command, attachment)
  assert.equal(
    (await ledger.document<Account>('card'))!.balance,
    5000,
    'The confirmed card must move from owed ₹100 to credited ₹50.',
  )
  assert.equal((await ledger.document<Account>('cash'))!.balance, beforeCash, 'Cash must not move.')
  assert.equal(command.account, 'card')
})

test('mode-specific account drafts preserve selections and shared metadata without touching live selectors', () =>
  withControls(() => {
    const draft: Draft = new Map()
    keepDraft(form(new SelectControl('card'), new InputControl(entryField.day, '2026-12-12')), draft, 'adjustment')
    keepDraft(form(new SelectControl('cash'), new InputControl(entryField.day, '2026-12-17')), draft, 'income')
    keepDraft(form(new SelectControl('fd'), new InputControl(entryField.note, 'Review')), draft, 'valuation')
    const income = new SelectControl('')
    const adjustment = new SelectControl('')
    const valuation = new SelectControl('')
    valuation.options.push({ value: 'fd' })
    const day = new InputControl(entryField.day, '')
    const note = new InputControl(entryField.note, '')
    fillDraft(form(income, day, note), draft, 'income')
    fillDraft(form(adjustment), draft, 'adjustment')
    fillDraft(form(valuation), draft, 'valuation')
    assert.deepEqual(
      [income.value, adjustment.value, valuation.value, day.value, note.value],
      ['cash', 'card', 'fd', '2026-12-17', 'Review'],
    )
    const invalidAccount = new SelectControl('')
    invalidAccount.options = [{ value: '' }, { value: 'cash' }]
    fillDraft(form(invalidAccount), draft, 'adjustment')
    assert.equal(invalidAccount.value, '', 'A vanished option is never replaced with another account.')
    const controlled = new SelectControl('cash')
    controlled.dataset.live = ''
    fillDraft(form(controlled), draft, 'adjustment')
    assert.equal(controlled.value, 'cash', 'The controlled selector is owned by the controller, not the DOM draft.')
  }))

test('choosing another holding keeps a typed valuation and replaces only the value of the holding before it', async () => {
  const ledger = await demoBook()
  const p = screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
  const [first, second] = p.data.accounts.filter((account) => !account.archived && holdingKinds.includes(account.kind))
  assert.notEqual(first.balance, second.balance)
  const start: EntryRequest = { kind: 'entry', entryKind: 'valuation', account: first.id }
  const after = (req: EntryRequest, ...steps: Parameters<typeof entryAfter>[2]) => {
    const { state } = entryAfter(p, req, steps)
    return [state.balanceAccount?.id, state.visibleAmount, state.saveAmount]
  }
  const shown = (id: string | undefined, amount: number | undefined) => [id, amount, amount]
  const pick = (id: string) => (state: Parameters<Parameters<typeof entryAfter>[2][number]>[0]) =>
    state.setBalanceAccount(id)

  assert.deepEqual(after(start), shown(first.id, first.balance))
  assert.deepEqual(after(start, pick(second.id)), shown(second.id, second.balance))
  assert.deepEqual(after(start, pick(second.id), pick(first.id)), shown(first.id, first.balance))
  // Nothing was chosen or typed yet, so the first holding fills its own value.
  assert.deepEqual(after({ ...start, account: undefined }, pick(second.id)), shown(second.id, second.balance))
  assert.deepEqual(after(start, pick(''), pick(second.id)), shown(second.id, second.balance))
  // Typed amounts stay, with zero and a cleared box among them. So does one that is not finished.
  for (const [raw, amount] of [
    ['12,34,567.89', 1234567_89],
    ['0', 0],
    ['', undefined],
    ['12.345', undefined],
  ] as const)
    assert.deepEqual(after(start, (state) => state.changeAmount(raw), pick(second.id)), shown(second.id, amount), raw)
  // What was typed stays, also when it is the value that the earlier holding already had.
  assert.deepEqual(
    after(start, (state) => state.changeAmount(rupees(first.balance)), pick(second.id)),
    shown(second.id, first.balance),
  )

  // A copied valuation starts blank for every holding, and keeps what is typed.
  await ledger.command({
    id: 'copied-value',
    day: DEMO_DATE,
    label: 'Copied value',
    type: 'valuation',
    account: first.id,
    amount: first.balance + 1,
    absolute: true,
  })
  const source = (await ledger.entry('copied-value'))!
  const copy: EntryRequest = { kind: 'entry', entryKind: 'valuation', action: 'duplicate', source }
  assert.deepEqual(after(copy, pick(second.id)), shown(second.id, undefined))
  assert.deepEqual(
    after(copy, (state) => state.changeAmount(rupees(first.balance)), pick(second.id)),
    shown(second.id, first.balance),
  )
})

test('an amount cleared on purpose stays blank after changing the entry type, and Save shows no figure', async () => {
  const ledger = await demoBook()
  const p = screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
  const [first, second] = p.data.accounts.filter((account) => !account.archived && holdingKinds.includes(account.kind))
  const saved = p.data.templates[0]
  assert.ok(saved.amount)
  // The amount box, as it stands when the type changes, is what the form keeps.
  const leave = (box: string, next: EntryMode) => (state: EntryState) => {
    state.formRef.current = form(new InputControl(entryField.amount, box))
    state.selectMode(next)
  }
  const clear = (state: EntryState) => state.changeAmount('')
  const after = (req: Omit<EntryRequest, 'kind'>, ...steps: ((state: EntryState) => void)[]) =>
    withControls(() => {
      const { state } = entryAfter(p, { kind: 'entry', ...req }, steps)
      return [state.visibleAmount, state.saveAmount]
    })
  const blank = [undefined, undefined]

  const template = { entryKind: 'income', template: saved.id } as const
  const filled = [saved.amount, saved.amount]
  assert.deepEqual(after(template), filled)
  assert.deepEqual(after(template, clear), blank)
  assert.deepEqual(after(template, clear, leave('', 'transfer')), blank)
  assert.deepEqual(after(template, clear, leave('', 'transfer'), leave('', 'income')), blank)
  const shown = rupees(saved.amount)
  assert.deepEqual(after(template, leave(shown, 'transfer'), leave(shown, 'income')), filled)

  const valuation = { entryKind: 'valuation', account: first.id } as const
  const back = [leave('', 'income'), leave('', 'valuation')]
  assert.deepEqual(after(valuation, clear, ...back), blank)
  assert.deepEqual(after(valuation, clear, ...back, (state) => state.setBalanceAccount(second.id)), blank)
  assert.deepEqual(after(valuation, leave(rupees(first.balance), 'income'), leave('', 'valuation')), [
    first.balance,
    first.balance,
  ])
  // Changing the type and back does not turn the form's own value into a typed one, and keeps a typed one.
  const own = rupees(first.balance)
  const again = [leave(own, 'income'), leave('', 'valuation'), (state: EntryState) => state.setBalanceAccount(second.id)]
  assert.deepEqual(after(valuation, ...again), [second.balance, second.balance])
  assert.deepEqual(after(valuation, (state) => state.changeAmount(own), ...again), [first.balance, first.balance])
  // A box that nobody touched is not a cleared one, so the first holding still fills its value.
  const unset = after({ entryKind: 'valuation' }, ...back, (state) => state.setBalanceAccount(first.id))
  assert.deepEqual(unset, [first.balance, first.balance])
})

test('balance selector, eligible account and guarded submission agree on adjustment and valuation', async () => {
  const ledger = await demoBook()
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const holdings = data.accounts.filter((account) => !account.archived && holdingKinds.includes(account.kind))
  assert.ok(holdings.length)
  const target = holdings[0]
  const card = data.accounts.find((account) => account.id === 'card')!
  const targets = { adjustment: 'card', valuation: target.id }
  assert.equal(balanceAccountSelection(data, 'adjustment', targets).account?.id, 'card')
  assert.equal(balanceAccountSelection(data, 'valuation', targets).account?.id, target.id)
  assert.equal(balanceAccountSelection(data, 'valuation', { ...targets, valuation: 'card' }).account, undefined)
  assert.equal(balanceAccountSelection(data, 'income', targets).account, undefined)
  const archived = {
    ...data,
    accounts: data.accounts.map((account) => (account.id === 'card' ? { ...account, archived: true } : account)),
  }
  assert.equal(balanceAccountSelection(archived, 'adjustment', targets).account, undefined)

  const f = submittedControls([[entryField.account, null]])
  assert.throws(() => requireBalanceAccount('adjustment', card, f), /Choose the account shown/)
  f.data.set(entryField.account, 'cash')
  assert.throws(() => requireBalanceAccount('adjustment', card, f), /Choose the account shown/)
  f.data.set(entryField.account, 'card')
  requireBalanceAccount('adjustment', card, f)
  assert.throws(() => requireBalanceAccount('valuation', undefined, f), /Choose the account shown/)

  const noop = () => {}
  const p: ScreenProps = {
    data,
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
  const draw = (req: EntryRequest, workspace = p) =>
    renderToStaticMarkup(
      <Forms p={workspace} req={req} after={noop} close={noop} saving={false} beginSave={() => noop} />,
    )
  const adjustment = draw({ kind: 'entry', entryKind: 'adjustment', account: 'card' })
  assert.match(adjustment, /<select[^>]*name="account"[^>]*data-live=/)
  assert.equal(renderedForm(adjustment).data.get(entryField.account), 'card')
  const valuation = draw({ kind: 'entry', entryKind: 'valuation', account: target.id })
  assert.equal(renderedForm(valuation).data.get(entryField.account), target.id)
  assert.equal(renderedForm(valuation).data.get(entryField.amount), rupees(target.balance))
  const invalid = draw({ kind: 'entry', entryKind: 'valuation', account: 'card' })
  assert.equal(renderedForm(invalid).data.get(entryField.account), '')
  assert.equal(renderedForm(invalid).data.get(entryField.amount), '')
  assert.match(invalid, /<button(?=[^>]*type="submit")(?=[^>]*disabled)[^>]*>/)
  const missing = draw({ kind: 'entry', entryKind: 'adjustment', account: 'card' }, { ...p, data: archived })
  assert.equal(renderedForm(missing).data.get(entryField.account), '')
  assert.match(missing, /<button(?=[^>]*type="submit")(?=[^>]*disabled)[^>]*>/)
})
