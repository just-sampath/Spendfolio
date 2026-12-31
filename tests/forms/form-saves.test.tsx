import {
  archiveCategoryField,
  batchField,
  batchRowFields,
  checkEditorSubmission,
  entryField,
  refundShareField,
  scheduleField,
} from '../../src/ui/features/entries/field-contract'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import type { Operation } from '../../src/data/core/repository'
import type { Account, Attachment, Claim, Command, Plan } from '../../src/domain/core/model'
import { installmentDue, rupees } from '../../src/domain/core/math'
import Forms from '../../src/ui/features/entries/forms/forms'
import { ExpectedCashbackFields } from '../../src/ui/features/entries/forms/cards/expected-cashback-form'
import { entryAmountError } from '../../src/ui/features/entries/fields/entry-amount'
import { CardFields } from '../../src/ui/features/entries/fields/card-fields'
import { readTerms } from '../../src/ui/features/entries/commands/read'
import { entryCommand } from '../../src/ui/features/entries/commands/entry'
import { entryDefaults, oneNoteEntry } from '../../src/ui/features/entries/commands/entry-defaults'
import type { FormBase } from '../../src/ui/features/entries/commands/meta'
import {
  accountCommand,
  budgetCommand,
  categoriesCommand,
  holdingCommand,
  pointsCommand,
  projectCommand,
  reserveCommand,
  statementCommand,
  subscriptionCommand,
  templateCommand,
} from '../../src/ui/features/entries/commands/records'
import {
  emiPostingCommand,
  installmentCommand,
  loanContributionCommand,
  loanPaymentCommand,
  loanReviseCommand,
  planCommand,
  requoteCommand,
} from '../../src/ui/features/entries/commands/repayments'
import {
  expectedCashbackCommand,
  linkCashbackCommand,
  rewardCreditCommand,
  rewardProgramCommand,
} from '../../src/ui/features/entries/commands/rewards'
import { batchCommand, receiptCommand, reconcileCommand } from '../../src/ui/features/entries/commands/tools'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import type { SubmittedForm } from '../../src/ui/shared/forms/form-data'
import type { EntryMode, EntryRequest, FormMode, FormRequest, ScreenProps } from '../../src/ui/shared/core/types'
import { drawnNames, renderedForm, submittedControls } from '../support/rendered-form'
import type { FilledFields } from '../support/rendered-form'

const noop = () => {}
const base: FormBase = {
  operation: 'verified-form-save',
  record: 'saved-form-record',
  day: DEMO_DATE,
  label: 'Sample save',
}
const date = DEMO_DATE
const time = '11:42'

async function workspace(existing?: ScreenProps['ledger']): Promise<ScreenProps> {
  const ledger = existing ?? (await demoBook())
  return {
    data: await loadWorkspace(ledger, DEMO_MONTH),
    ledger,
    month: DEMO_MONTH,
    day: date,
    demo: true,
    rev: await ledger.adapter.revision(),
    todayForAction: () => date,
    remindersFailed: false,
    navigate: noop,
    open: noop,
    inspect: noop,
    saved: noop,
  }
}

function readControls(p: ScreenProps, req: FormRequest, filled: FilledFields = {}) {
  const markup = renderToStaticMarkup(
    <Forms p={p} req={req} after={noop} close={noop} saving={false} beginSave={() => noop} />,
  )
  const data = renderedForm(markup, filled)
  checkEditorSubmission(data, req.kind, req.kind === 'entry' ? req.entryKind : undefined)
  return data
}

type Prepared = Command | { command: Command; attachment?: Attachment }
async function save(p: ScreenProps, prepared: Prepared, expected: Partial<Record<keyof Command | string, unknown>>) {
  const { command, attachment } = 'command' in prepared ? prepared : { command: prepared, attachment: undefined }
  assertSubset(command, expected)
  const before = await p.ledger.adapter.revision()
  await p.ledger.command(command, attachment)
  assert.equal(await p.ledger.adapter.revision(), before + 1, 'Exactly one committed operation')
  const history = await p.ledger.adapter.get<Operation>('operations', command.id)
  assert.ok(history, 'Command is in the journal')
  assertSubset(history.command, expected)
  return p.ledger.entry(command.id)
}

function assertSubset(actual: unknown, expected: unknown, location = '') {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    assert.ok(actual && typeof actual === 'object', location)
    for (const [key, value] of Object.entries(expected)) {
      assertSubset((actual as Record<string, unknown>)[key], value, location + '.' + key)
    }
  } else assert.deepEqual(actual, expected, location)
}

const entryOptions = (p: ScreenProps, req: EntryRequest, claim?: Claim) => ({
  ...entryDefaults(req, p.data),
  mode: req.entryKind ?? 'purchase',
  automaticLabel: oneNoteEntry(req, req.entryKind ?? 'purchase'),
  correct: req.action === 'correct',
  purchase: req.purchase,
  obligation: req.obligation,
  accounts: p.data.accounts,
  statements: p.data.statements,
  useReward: false,
  rewardCard: '',
  rewardPoints: '',
  refundReady: Boolean(claim),
  manualRefund: false,
  claim,
})

test('rendered purchase saves ₹600 own, ₹400 owed and the note from a ₹1,000 checkout', async () => {
  const p = await workspace()
  const req: EntryRequest = { kind: 'entry', entryKind: 'purchase', account: 'main', person: 'mira' }
  const markup = renderToStaticMarkup(
    <Forms p={p} req={req} after={noop} close={noop} saving={false} beginSave={() => noop} />,
  )
  assert.doesNotMatch(markup, /<form[^>]+novalidate/i, 'Themed feedback does not bypass native validation')
  const nativeControls = markup.match(/<(?:input|select) [^>]+>/g) ?? []
  for (const name of [entryField.amount, entryField.category, entryField.fundAccount, entryField.day, entryField.time])
    assert.ok(nativeControls.some((tag) => tag.includes('name="' + name + '"') && tag.includes(' required=""')), name)
  const data = readControls(p, req, {
    title: 'Shared lunch',
    amount: '1000.00',
    time,
    day: '2026-11-30',
    category: 'food',
    note: 'Lunch & coffee',
    'share-person': 'mira',
    'share-value': '400.00',
  })
  const before = (await p.ledger.document<Account>('mira'))!.balance
  const entry = await save(p, await entryCommand(data, base, entryOptions(p, req)), {
    type: 'purchase',
    day: '2026-11-30',
    time,
    note: 'Lunch & coffee',
    funding: [{ account: 'main', amount: 100000 }],
    shares: [{ person: 'mira', amount: 40000 }],
  })
  assert.equal(entry?.day, '2026-11-30')
  assert.equal(entry?.time, time)
  assert.equal(entry?.amount, 100000)
  assert.equal(entry?.own, 60000)
  assert.equal(entry?.spend, 60000)
  assert.equal((await p.ledger.document<Account>('mira'))!.balance - before, 40000)
})

test('one everyday note supplies the journal label without losing complete detail or merchant identity', async () => {
  const p = await workspace()
  const req: EntryRequest = { kind: 'entry', entryKind: 'purchase', account: 'main' }
  const note = 'A'.repeat(99) + '🪴 after a long first line\nSecond line of the actual note'
  const data = readControls(p, req, { amount: '91.37', category: 'food', time, note, merchant: 'Distinct merchant' })
  assert.equal(data.data.get(entryField.title), '')
  const entry = await save(p, await entryCommand(data, base, entryOptions(p, req)), {
    type: 'purchase',
    label: 'A'.repeat(99),
    note,
    merchant: 'Distinct merchant',
    funding: [{ account: 'main', amount: 9137 }],
  })
  assert.equal(entry?.note, note)
  assert.equal(entry?.label, 'A'.repeat(99))
})
test('an intentionally blank everyday note is valid and falls back to the entry label', async () => {
  const p = await workspace()
  const req: EntryRequest = { kind: 'entry', entryKind: 'income', account: 'main' }
  const data = readControls(p, req, { amount: '7.01', time })
  const entry = await save(p, await entryCommand(data, base, entryOptions(p, req)), {
    type: 'income', label: base.label, amount: 701, note: undefined,
  })
  assert.equal(entry?.amount, 701)
})

test('drifted note, missing or mismatched split fields cannot post a partial purchase', async () => {
  const p = await workspace()
  const req: EntryRequest = { kind: 'entry', entryKind: 'purchase', account: 'main', person: 'mira' }
  const data = readControls(p, req, {
    title: 'Shared lunch',
    amount: '1000.00',
    time,
    category: 'food',
    note: 'Keep this note',
    'share-person': 'mira',
    'share-value': '400.00',
  })
  const changed = (change: (draft: FormData) => void) => {
    const draft = new FormData()
    for (const [name, value] of data.data) draft.append(name, value)
    change(draft)
    return { data: draft, drawn: data.drawn }
  }
  const changes = [
    changed((draft) => {
      draft.delete(entryField.sharePerson)
      draft.delete(entryField.shareValue)
      draft.set('new-friend', 'mira')
      draft.set('new-amount', '400.00')
    }),
    changed((draft) => {
      draft.delete(entryField.note)
      draft.set('new-note', 'Keep this note')
    }),
    changed((draft) => draft.delete(entryField.shareValue)),
    changed((draft) => {
      draft.delete(entryField.sharePerson)
      draft.delete(entryField.shareValue)
    }),
    changed((draft) => {
      draft.delete(entryField.shareCount)
      draft.delete(entryField.sharePerson)
      draft.delete(entryField.shareValue)
    }),
    changed((draft) => draft.delete(entryField.fundValue)),
    changed((draft) => draft.append(entryField.note, 'Colliding note')),
  ]
  const revision = await p.ledger.adapter.revision()
  for (const malformed of changes) {
    await assert.rejects(async () => {
      const { command, attachment } = await entryCommand(malformed, base, entryOptions(p, req))
      await p.ledger.command(command, attachment)
    }, /fields do not match|matching share amount|Complete every funding/)
    assert.equal(await p.ledger.adapter.revision(), revision)
  }
  assert.equal(await p.ledger.entry(base.operation), undefined)
})

test('date-bearing editors reject lost, empty or impossible dates rather than using their opening day', async () => {
  let p = await workspace()
  p = await rewardPlan(p)
  p = await prepareLoan(p)
  const loan = p.data.plans.find((x) => x.id === 'edu-emi')!
  const cardPlan = p.data.plans.find((x) => x.id === 'display-emi')!
  const installment = loan.installments[0]
  const cardRow = cardPlan.installments.find((x) => !x.actual)!
  const account = p.data.accounts.find((x) => x.id === 'main')!
  const req: EntryRequest = { kind: 'entry', entryKind: 'purchase', account: account.id }
  const scenarios: { name: string; data: SubmittedForm; prepare: (data: SubmittedForm) => unknown; timed?: boolean; titled?: boolean }[] = [
    { name: 'entry', data: readControls(p, req, { title: 'Receipt', time, amount: '13.02', category: 'food' }),
      prepare: (data) => entryCommand(data, base, entryOptions(p, req)), timed: true },
    { name: 'account opening', data: readControls(p, { kind: 'account' }, { title: 'New account', time, opening: '123.07' }),
      prepare: (data) => accountCommand(data, base, 'bank'), timed: true },
    { name: 'reward points', data: readControls(p, { kind: 'rewards', account: 'card' }, {points:'2'}),
      prepare: (data) => pointsCommand(data, base) },
    { name: 'statement reward credit', data: readControls(p, { kind: 'reward-credit', account: 'card' }, {points:'10', 'actual-credit':'12.00', confirmed:'on', time}),
      prepare: (data) => rewardCreditCommand(data, base, p.data.statements), timed: true },
    { name: 'loan revised on selected day', data: readControls(p, { kind: 'loan-revise', id:loan.id }, {apr:'8.25', emi:'10000.77', first:'2027-01-07'}),
      prepare: (data) => loanReviseCommand(data, base, loan) },
    { name: 'loan contribution', data: readControls(p, { kind: 'loan-contribution', id:loan.id }, {account:'main', amount:'34.12', time}),
      prepare: (data) => loanContributionCommand(data, base, loan), timed: true, titled: true },
    { name: 'loan payment', data: readControls(p, { kind: 'loan-payment', id:loan.id }, {account:'main', principal:'100.42', interest:'12.02', first:'2027-01-07', time}),
      prepare: (data) => loanPaymentCommand(data, base, loan), timed: true, titled: true },
    { name: 'installment payment', data: readControls(p, { kind: 'installment', id:loan.id, schedule:installment.id }, {'fund-account':'main', time}),
      prepare: (data) => installmentCommand(data, base, p.data.statements, loan, installment), timed: true, titled: true },
    { name: 'reconciled balance', data: readControls(p, { kind: 'reconcile', account:account.id }, {reported:rupees(account.balance), time}),
      prepare: (data) => reconcileCommand(data, base, account), timed: true },
    ...(['convert','bill','offset','close'] as const).map(mode => ({
      name: 'issuer ' + mode,
      data: readControls(p, {kind:'card-emi-post' as const, id:cardPlan.id, entryKind:mode, schedule:cardRow.id}, {time, confirmed:'on'}),
      prepare: (data:SubmittedForm) => emiPostingCommand(data, base, mode, cardPlan, cardRow), timed: true, titled: true,
    })),
  ]
  const revision = await p.ledger.adapter.revision()
  for (const scenario of scenarios) {
    const { data, prepare, name } = scenario
    assert.ok(data.data.has(entryField.day), name + ' actually renders Date')
    for (const bad of [undefined, '', '2026-11-31']) {
      const next = new FormData()
      for (const [field, value] of data.data) next.append(field, value)
      if (bad === undefined) next.delete(entryField.day)
      else next.set(entryField.day, bad)
      await assert.rejects(async () => prepare({ data: next, drawn: data.drawn }), /Choose a valid date/, name)
    }
    if (scenario.timed) {
      assert.ok(data.data.has(entryField.time), name + ' actually renders Time')
      const original = data.data.get(entryField.time)!
      data.data.delete(entryField.time)
      await assert.rejects(async () => prepare(data), /valid local time/, name)
      data.data.set(entryField.time, original)
    }
    if (scenario.titled) {
      assert.ok(data.data.has(entryField.title), name + ' actually renders Description')
      data.data.delete(entryField.title)
      await assert.rejects(async () => prepare(data), /Complete the ledger description/, name)
      data.data.set(entryField.title, '')
      await assert.rejects(async () => prepare(data), /Complete the ledger description/, name)
    }
  }
  assert.equal(await p.ledger.adapter.revision(), revision)
  const edited = readControls(p, {kind:'account', id:account.id})
  assert.equal(edited.data.has(entryField.day), false)
  assert.equal(accountCommand(edited, base, account.kind, account).day, base.day)
})

test('required numeric or text controls cannot silently become zero or a generic label', async () => {
  const p = await workspace()
  const opening = readControls(p, {kind:'account'}, {title:'Account', time, opening:'0.00'})
  const open = accountCommand(opening, base, 'bank')
  assert.equal(open.type === 'account' && open.opening, 0)
  for (const bad of [undefined, '']) {
    if (bad === undefined) opening.data.delete(entryField.opening)
    else opening.data.set(entryField.opening, bad)
    assert.throws(() => accountCommand(opening, base, 'bank'), /rupees/)
  }
  const loan = p.data.plans.find((x) => x.id === 'edu-emi')!
  const revised = readControls(p, {kind:'loan-revise',id:loan.id}, {apr:'0', emi:'10000.00', first:'2027-01-07'})
  const zero = loanReviseCommand(revised, base, loan)
  assert.equal(zero.type === 'loan-revise' && zero.terms.aprBps, 0)
  revised.data.delete(entryField.apr)
  assert.throws(() => loanReviseCommand(revised, base, loan), /numeric field/)
  const fields = renderedForm(renderToStaticMarkup(<form><CardFields day={date} /></form>),
    {checkout:'1000.00', alternate:'1000.00', apr:'0.00', gst:'0.00'})
  const offer = readTerms(fields)
  assert.equal(offer.aprBps, 0)
  assert.equal(offer.gstBps, 0)
  for (const field of [entryField.checkout, entryField.alternate, entryField.apr, entryField.gst]) {
    const original = fields.data.get(field)!
    fields.data.delete(field)
    assert.throws(() => readTerms(fields), /rupees/)
    fields.data.set(field, original)
  }
  const req: EntryRequest = {kind:'entry',entryKind:'income',account:'main'}
  const data = readControls(p, req, {amount:'7.32',time,note:'Saved exact note'})
  data.data.delete(entryField.note)
  await assert.rejects(entryCommand(data, base, entryOptions(p, req)), /note field is missing/)
  data.data.set(entryField.note,'Saved exact note')
  data.data.delete(entryField.title)
  await assert.rejects(entryCommand(data, base, entryOptions(p, req)), /entry description/)
  const cardPlan = p.data.plans.find((x) => x.id === 'display-emi')!
  const rows = cardPlan.installments.filter((x) => !x.actual)
  const requote = readControls(p,{kind:'requote',id:cardPlan.id})
  requote.data.delete(entryField.certainty)
  assert.throws(() => requoteCommand(requote, base, rows, cardPlan), /schedule source/)
})

test('explicit zero survives complete schedule and category columns', async () => {
  const p = await workspace()
  const schedule = readControls(
    p,
    { kind: 'plan', account: 'card', purchase: 'stand' },
    {
      title: 'Confirmed plan',
      'inst-principal': '200.00',
      'inst-interest': '0.00',
      'inst-fee': '0.00',
    },
  )
  const command = planCommand(schedule, base, false, 'exact', 'stand')
  assert.equal(command.type, 'plan')
  assert.deepEqual(
    [command.plan.installments[0].principal, command.plan.installments[0].interest, command.plan.installments[0].fee],
    [20000, 0, 0],
  )
  schedule.data.delete(entryField.instFee)
  assert.throws(() => planCommand(schedule, base, false, 'exact', 'stand'), /Complete every lender schedule row/)
  const catalog = readControls(p, { kind: 'catalog' })
  catalog.data.delete(entryField.catIcon)
  assert.throws(() => categoriesCommand(catalog, base), /Complete every category row/)
  for (const field of [entryField.catId, entryField.catName, entryField.catColor]) catalog.data.delete(field)
  assert.throws(() => categoriesCommand(catalog, base), /Complete every category row/)
})

type EntryCase = {
  req?: Omit<EntryRequest, 'kind' | 'entryKind'>
  fill?: FilledFields
  amount?: number
  expected: Record<string, unknown>
}
const entryCases = {
  purchase: {
    req: { account: 'main' },
    fill: { amount: '9.31', category: 'food' },
    amount: 931,
    expected: { shares: [], funding: [{ account: 'main', amount: 931 }] },
  },
  income: { req: { account: 'main' }, fill: { amount: '10.11' }, amount: 1011, expected: { account: 'main' } },
  transfer: {
    req: { account: 'main' },
    fill: { amount: '20.12', to: 'savings' },
    amount: 2012,
    expected: { from: 'main', to: 'savings' },
  },
  refund: {
    req: { account: 'card', purchase: 'stand' },
    fill: { amount: '50.86' },
    amount: 5086,
    expected: { purchase: 'stand', account: 'card' },
  },
  cashback: {
    req: { account: 'card' },
    fill: { amount: '7.75' },
    amount: 775,
    expected: { account: 'card', purchase: undefined },
  },
  'card-payment': {
    req: { account: 'card', statement: 'dec-hdfc' },
    fill: { 'fund-account': 'main', 'fund-value': '100.42' },
    amount: 10042,
    expected: { card: 'card', funding: [{ account: 'main', amount: 10042 }], statement: 'dec-hdfc' },
  },
  adjustment: {
    req: { account: 'main' },
    fill: { amount: '-4.55' },
    expected: { account: 'main', amount: -455, absolute: false },
  },
  valuation: {
    req: { account: 'fund' },
    fill: { amount: '388888.91' },
    expected: { account: 'fund', amount: 38888891, absolute: true },
  },
  lend: {
    req: { account: 'main', person: 'rohan' },
    fill: { amount: '12.89' },
    amount: 1289,
    expected: { person: 'rohan', account: 'main' },
  },
  borrow: {
    req: { account: 'wallet', person: 'asha' },
    fill: { amount: '23.97' },
    amount: 2397,
    expected: { person: 'asha', account: 'wallet' },
  },
  'settle-in': {
    req: { account: 'main', person: 'mira', purchase: 'homestay' },
    fill: { amount: '30.09' },
    amount: 3009,
    expected: { person: 'mira', purchase: 'homestay' },
  },
  'settle-out': {
    req: { account: 'wallet', person: 'asha' },
    fill: { amount: '40.44' },
    amount: 4044,
    expected: { person: 'asha', account: 'wallet' },
  },
  'loan-draw': {
    req: { account: 'loan' },
    fill: { account: 'main', amount: '51.01' },
    amount: 5101,
    expected: { loan: 'loan', account: 'main' },
  },
  reversal: { req: { purchase: 'form-source' }, expected: { entry: 'form-source' } },
  amend: {
    req: { purchase: 'form-source' },
    fill: { note: 'Metadata only' },
    expected: { entry: 'form-source', note: 'Metadata only' },
  },
} satisfies Record<EntryMode, EntryCase>

for (const [mode, entryCase] of Object.entries(entryCases) as [EntryMode, EntryCase][]) {
  test('rendered entry ' + mode + ' saves through the ledger', async () => {
    const ledger = await demoBook()
    const req: EntryRequest = { kind: 'entry', entryKind: mode, ...entryCase.req }
    if (mode === 'reversal' || mode === 'amend') {
      await ledger.command({
        type: 'income',
        id: 'form-source',
        day: date,
        time,
        label: 'Original',
        account: 'main',
        amount: 5000,
      })
      req.source = await ledger.entry('form-source')
    }
    const p = await workspace(ledger)
    const rendered = readControls(p, req, { title: 'Test ' + mode, time, ...entryCase.fill })
    // The category list appears once the purchase is read, which a still drawing cannot do.
    const listed = mode === 'refund' ? [entryField.refundCategory] : []
    const data = { data: rendered.data, drawn: drawnNames(listed, rendered.drawn) }
    const claim = mode === 'refund' ? await ledger.document<Claim>(req.purchase!) : undefined
    const amountField = [entryField.amount, entryField.fundValue].find((field) => data.data.get(field))
    if (amountField) {
      const typed = data.data.get(amountField)!
      data.data.set(amountField, '')
      await assert.rejects(entryCommand(data, base, entryOptions(p, req, claim)), /rupees/)
      data.data.set(amountField, typed)
    } else assert.ok(mode === 'reversal' || mode === 'amend', mode + ' needs an amount')
    const entry = await save(p, await entryCommand(data, base, entryOptions(p, req, claim)), {
      type: mode,
      time,
      ...entryCase.expected,
    })
    if (entryCase.amount !== undefined) assert.equal(entry?.amount, entryCase.amount)
  })
}

async function rewardPlan(p: ScreenProps) {
  await p.ledger.command({
    id: 'configured-rewards',
    day: date,
    label: 'Rewards setup',
    type: 'reward-program',
    program: {
      type: 'reward-program',
      id: 'reward-program:card',
      card: 'card',
      name: 'Example rewards',
      checkout: { points: 2, value: 200 },
      statement: { points: 10, value: 1200, minimumPoints: 10 },
    },
  })
  return workspace(p.ledger)
}

async function prepareLoan(p: ScreenProps) {
  await p.ledger.command({
    id: 'configured-loan',
    day: date,
    label: 'Loan setup',
    type: 'loan-revise',
    plan: 'edu-emi',
    terms: { aprBps: 900, emi: 1000000, months: 12, first: '2027-01-07', mode: 'emi', effective: date },
  })
  return workspace(p.ledger)
}

type FormCase = (p: ScreenProps) => Promise<unknown>
const forms: Record<Exclude<FormMode, 'entry'>, FormCase> = {
  async account(p) {
    const data = readControls(p, { kind: 'account' }, { title: 'Sample bank', opening: '100.37', time })
    return save(p, accountCommand(data, base, 'bank'), {
      type: 'account',
      opening: 10037,
      account: { name: 'Sample bank' },
    })
  },
  async project(p) {
    const data = readControls(
      p,
      { kind: 'project', id: 'coorg' },
      { goal: '35000.41', note: 'Shared trip & transport' },
    )
    return save(p, projectCommand(data, { ...base, record: 'coorg' }, p.data.accounts.filter((account) => account.kind === 'person')), {
      type: 'save',
      record: {
        type: 'project',
        goal: 3500041,
        people: ['asha', 'mira', 'rohan'].sort(),
        notes: 'Shared trip & transport',
      },
    })
  },
  async plan(p) {
    const data = readControls(
      p,
      { kind: 'plan', account: 'card', purchase: 'stand' },
      { title: 'Stand schedule', 'inst-principal': '900.21', 'inst-interest': '13.11', 'inst-fee': '0.00' },
    )
    return save(p, planCommand(data, base, false, 'exact', 'stand'), {
      type: 'plan',
      plan: {
        debt: 'card',
        purchase: 'stand',
        installments: [
          {
            id: base.operation + ':0',
            due: date,
            principal: 90021,
            interest: 1311,
            fee: 0,
            interestGst: undefined,
            feeGst: undefined,
            paidPrincipal: 0,
            paidInterest: 0,
            paidFee: 0,
          },
        ],
      },
    })
  },
  async installment(p) {
    const plan = p.data.plans.find((plan) => plan.id === 'edu-emi')!
    const next = plan.installments[1]
    const funded = installmentDue(next)
    const data = readControls(
      p,
      { kind: 'installment', id: plan.id, schedule: next.id },
      { 'fund-account': 'main', time },
    )
    return save(p, installmentCommand(data, base, p.data.statements, plan, next), {
      type: 'emi-payment',
      plan: plan.id,
      installment: next.id,
      funding: [{ account: 'main', amount: funded }],
    })
  },
  async statement(p) {
    const bill = p.data.statements.find(({ id }) => id === 'dec-hdfc')!
    const data = readControls(
      p,
      { kind: 'statement', id: bill.id, account: bill.card },
      { title: 'Verified December bill' },
    )
    return save(p, statementCommand(data, { ...base, record: bill.id }, bill.card), {
      type: 'statement',
      statement: { card: bill.card, close: bill.close, total: bill.total, minimum: bill.minimum, rounding: true },
    })
  },
  async rewards(p) {
    const data = readControls(p, { kind: 'rewards', account: 'card' }, { points: '83' })
    return save(p, pointsCommand(data, base), { type: 'reward', card: 'card', points: 83, kind: 'earn' })
  },
  async subscription(p) {
    const data = readControls(
      p,
      { kind: 'subscription' },
      { title: 'Cloud storage', amount: '125.43', category: 'tools', account: 'cash', next: '2027-01-02' },
    )
    return save(p, subscriptionCommand(data, base), {
      type: 'save',
      record: { type: 'subscription', amount: 12543, account: 'cash', next: '2027-01-02', reminder: false },
    })
  },
  async holding(p) {
    const data = readControls(p, { kind: 'holding', id: 'fd-note' }, { expected: '430500.64' })
    return save(p, holdingCommand(data, { ...base, record: 'fd-note' }), {
      type: 'save',
      record: { type: 'holding', account: 'fd', invested: 37500000, expected: 43050064 },
    })
  },
  async budget(p) {
    const data = readControls(p, { kind: 'budget', id: 'budget:2026-12:food' }, { amount: '8500.85' })
    return save(p, budgetCommand(data, base), {
      type: 'save',
      record: { type: 'budget', id: 'budget:2026-12:food', amount: 850085 },
    })
  },
  async reserve(p) {
    const data = readControls(p, { kind: 'reserve', id: 'reserve' }, { amount: '50000.22', goal: '' })
    return save(p, reserveCommand(data, { ...base, record: 'reserve' }), {
      type: 'save',
      record: { type: 'reserve', amount: 5000022, goal: undefined },
    })
  },
  async catalog(p) {
    const data = readControls(p, { kind: 'catalog' }, { merchant: 'New café', tag: 'example' })
    const command = categoriesCommand(data, base)
    assert.equal(command.type, 'catalog')
    assert.ok(command.categories)
    assert.equal(command.categories.length, p.data.catalog.categories.length)
    assert.ok(command.categories.some((category) => category.id === 'food' && category.icon && category.tint))
    return save(p, command, { type: 'catalog', merchant: 'New café', tag: 'example', categories: command.categories })
  },
  async template(p) {
    const data = readControls(p, { kind: 'template', id: 'coffee-template' }, { amount: '120.33', note: '0' })
    return save(p, templateCommand(data, { ...base, record: 'coffee-template' }), {
      type: 'save',
      record: { type: 'template', amount: 12033, note: '0' },
    })
  },
  async 'card-emi-post'(p) {
    const plan = p.data.plans.find((plan) => plan.id === 'display-emi')!
    const installment = plan.installments.find((row) => !row.actual)!
    const data = readControls(
      p,
      { kind: 'card-emi-post', id: plan.id, entryKind: 'bill', schedule: installment.id },
      { time, confirmed: 'on' },
    )
    return save(p, emiPostingCommand(data, base, 'bill', plan, installment), {
      type: 'emi-bill',
      plan: plan.id,
      installment: installment.id,
      time,
      actual: { principal: installment.principal, day: date },
    })
  },
  async reconcile(p) {
    const account = p.data.accounts.find((account) => account.id === 'main')!
    const data = readControls(
      p,
      { kind: 'reconcile', account: account.id },
      { reported: rupees(account.balance), time, note: 'Exact balance' },
    )
    return save(p, reconcileCommand(data, base, account), {
      type: 'reconcile',
      reported: account.balance,
      note: 'Exact balance',
      time,
    })
  },
  async batch(p) {
    const data = readControls(
      p,
      { kind: 'batch' },
      {
        'label-0': 'Coffee',
        'label-1': 'Bun',
        'amount-0': '12.03',
        'amount-1': '4.86',
        'account-0': 'main',
        'account-1': 'cash',
        'category-0': 'food',
        'category-1': 'food',
        'time-0': time,
        'time-1': time,
      },
    )
    return save(p, batchCommand(data, base, [0, 1]), {
      type: 'batch',
      postings: [0, 1].map((id) => ({
        id: base.operation + ':' + id,
        day: date,
        time,
        manual: true,
        label: ['Coffee', 'Bun'][id],
        type: 'purchase',
        funding: [{ account: ['main', 'cash'][id], amount: [1203, 486][id] }],
        category: 'food',
        shares: [],
      })),
    })
  },
  async 'receipt-add'(p) {
    const source = (await p.ledger.entry('stand'))!
    const receipt = new File(['synthetic image'], 'receipt.png', { type: 'image/png' })
    const data = readControls(p, { kind: 'receipt-add', source }, { receipt })
    const prepared = await receiptCommand(data, base, source)
    await save(p, prepared, { type: 'receipt-add', entry: 'stand', receipt: 'receipt:' + base.operation })
    assert.equal((await p.ledger.entry('stand'))!.receipt, 'receipt:' + base.operation)
  },
  async requote(p) {
    const plan = p.data.plans.find((plan) => plan.id === 'display-emi')!
    const rows = plan.installments.filter((item) => !item.actual)
    const data = readControls(p, { kind: 'requote', id: plan.id })
    const command = requoteCommand(data, base, rows, plan)
    assert.equal(command.type, 'requote')
    assert.deepEqual(
      command.installments.map((row) => row.principal),
      rows.map((row) => row.principal),
    )
    return save(p, command, { type: 'requote', certainty: 'exact', plan: plan.id, installments: command.installments })
  },
  async 'reward-program'(p) {
    p = await rewardPlan(p)
    const data = readControls(
      p,
      { kind: 'reward-program', account: 'card' },
      { 'statement-value': '1.23', 'checkout-value': '2.34' },
    )
    return save(p, rewardProgramCommand(data, base, 'card', true, true), {
      type: 'reward-program',
      program: { checkout: { points: 2, value: 234 }, statement: { points: 10, value: 123, minimumPoints: 10 } },
    })
  },
  async 'reward-credit'(p) {
    p = await rewardPlan(p)
    const data = readControls(
      p,
      { kind: 'reward-credit', account: 'card' },
      { 'actual-credit': '12.00', points: '10', time, confirmed: 'on' },
    )
    return save(p, rewardCreditCommand(data, base, p.data.statements), {
      type: 'reward-credit',
      points: 10,
      amount: 1200,
      time,
    })
  },
  async 'cashback-expectation'(p) {
    // Server rendering first shows the pending read. Exercise the production
    // editable fields independently once that read has resolved.
    const markup = renderToStaticMarkup(
      <Forms
        p={p}
        req={{ kind: 'cashback-expectation', purchase: 'stand' }}
        after={noop}
        close={noop}
        saving={false}
        beginSave={() => noop}
      />,
    )
    assert.match(markup, /Reading expectation/)
    const data = renderedForm(
      renderToStaticMarkup(
        <form>
          <ExpectedCashbackFields />
        </form>,
      ),
      {
        rate: '2.50',
        expected: '10.34',
      },
    )
    checkEditorSubmission(data, 'cashback-expectation')
    return save(p, expectedCashbackCommand(data, base, 'stand'), {
      type: 'cashback-expectation',
      purchase: 'stand',
      rateBps: 250,
      amount: 1034,
    })
  },
  async 'link-cashback'(p) {
    await p.ledger.command({
      id: 'example-credit',
      day: date,
      label: 'Recorded credit',
      type: 'cashback',
      account: 'card',
      amount: 352,
    })
    p = await workspace(p.ledger)
    const data = readControls(p, { kind: 'link-cashback', purchase: 'stand' }, { 'credit-reference': 'example-credit' })
    return save(p, linkCashbackCommand(data, base, 'stand'), {
      type: 'link-cashback',
      purchase: 'stand',
      credit: 'example-credit',
    })
  },
  async 'loan-revise'(p) {
    const plan = p.data.plans.find((plan) => plan.id === 'edu-emi')!
    const data = readControls(
      p,
      { kind: 'loan-revise', id: plan.id },
      { apr: '8.25', emi: '10000.77', first: '2027-01-07' },
    )
    return save(p, loanReviseCommand(data, base, plan), {
      type: 'loan-revise',
      plan: plan.id,
      terms: { aprBps: 825, emi: 1000077, first: '2027-01-07' },
    })
  },
  async 'loan-contribution'(p) {
    const plan = p.data.plans.find((plan) => plan.id === 'edu-emi')!
    const data = readControls(
      p,
      { kind: 'loan-contribution', id: plan.id },
      { account: 'main', amount: '201.09', time },
    )
    return save(p, loanContributionCommand(data, base, plan), {
      type: 'loan-contribution',
      plan: plan.id,
      account: 'main',
      amount: 20109,
      time,
    })
  },
  async 'loan-payment'(p) {
    p = await prepareLoan(p)
    const plan = p.data.plans.find((plan) => plan.id === 'edu-emi')! as Plan
    const data = readControls(
      p,
      { kind: 'loan-payment', id: plan.id },
      { account: 'main', principal: '500.25', interest: '10.32', fee: '0.00', first: '2027-01-07', time },
    )
    return save(p, loanPaymentCommand(data, base, plan), {
      type: 'emi-payment',
      plan: plan.id,
      funding: [{ account: 'main', amount: 51057 }],
      loanActual: { principal: 50025, interest: 1032, fee: 0, reserve: 0, next: '2027-01-07' },
    })
  },
}

for (const [kind, run] of Object.entries(forms)) {
  test('rendered form ' + kind + ' prepares and saves its command', async () => {
    await run(await workspace())
  })
}

test('a purchase with no saved friends submits an explicit zero share count', async () => {
  const p = await workspace()
  const solo = { ...p, data: { ...p.data, accounts: p.data.accounts.filter((account) => account.kind !== 'person') } }
  const req: EntryRequest = { kind: 'entry', entryKind: 'purchase', account: 'main' }
  const data = readControls(solo, req, { title: 'Coffee', amount: '172.09', time, category: 'food' })
  assert.equal(data.data.get(entryField.shareCount), '0')
  const entry = await save(p, await entryCommand(data, base, entryOptions(p, req)), {
    type: 'purchase',
    shares: [],
    funding: [{ account: 'main', amount: 17209 }],
  })
  assert.equal(entry?.own, 17209)
})

test('a card payment cannot silently lose both fields of an entire funding row', async () => {
  const p = await workspace()
  const req: EntryRequest = { kind: 'entry', entryKind: 'card-payment', account: 'card' }
  const data = readControls(p, req, { title: 'Split payment', 'fund-account': 'main', 'fund-value': '900.51', time })
  const split = new FormData()
  for (const [key, value] of data.data) split.append(key, value)
  split.set(entryField.fundCount, '2')
  split.append(entryField.fundAccount, 'cash')
  split.append(entryField.fundValue, '122.09')
  const { command } = await entryCommand({ data: split, drawn: data.drawn }, base, entryOptions(p, req))
  assert.equal(command.type, 'card-payment')
  assert.deepEqual(command.funding, [
    { account: 'main', amount: 90051 },
    { account: 'cash', amount: 12209 },
  ])
  data.data.set(entryField.fundCount, '2')
  await assert.rejects(entryCommand(data, base, entryOptions(p, req)), /Complete every funding/)
})

test('manual EMI bill and close distinguish missing components from confirmed blank and zero', async () => {
  const p = await workspace()
  const plan = p.data.plans.find((item) => item.id === 'display-emi')!
  const row = plan.installments.find((item) => !item.actual)!
  const amounts = {
    [entryField.actualPrincipal]: '500.51',
    [entryField.actualInterest]: '100.00',
    [entryField.actualInterestGst]: '18.00',
    [entryField.actualFee]: '',
    [entryField.actualFeeGst]: '0.00',
    [entryField.actualRounding]: '-0.11',
  }
  for (const mode of ['bill', 'close'] as const) {
    const data = readControls(
      p,
      { kind: 'card-emi-post', id: plan.id, entryKind: mode, schedule: row.id },
      { ...amounts, [entryField.remaining]: '0.00', time, confirmed: 'on' },
    )
    const command = emiPostingCommand(data, base, mode, plan, row)
    assert.ok(command.type === 'emi-bill' || command.type === 'emi-close')
    assert.deepEqual(command.actual, {
      day: date,
      principal: 50051,
      interest: 10000,
      interestGst: 1800,
      fee: 0,
      feeGst: 0,
      adjustment: -11,
      remaining: 0,
      statement: undefined,
    })
    for (const [field, value] of Object.entries(amounts)) {
      data.data.delete(field)
      assert.throws(() => emiPostingCommand(data, base, mode, plan, row), /every actual installment component/)
      data.data.set(field, value)
    }
  }
  const convert = readControls(p, { kind: 'card-emi-post', id: plan.id, entryKind: 'convert' }, { time, confirmed: 'on' })
  assert.equal(emiPostingCommand(convert, base, 'convert', plan).type, 'emi-convert')
  const offset = readControls(
    p,
    { kind: 'card-emi-post', id: plan.id, entryKind: 'offset' },
    {
      [entryField.offsetAccount]: 'main',
      [entryField.offsetAmount]: '3.01',
      time,
      confirmed: 'on',
    },
  )
  assert.equal(emiPostingCommand(offset, base, 'offset', plan).type, 'emi-offset')
})

test('only actual batch row IDs are accepted and every rendered type is explicit', async () => {
  const p = await workspace()
  const data = readControls(
    p,
    { kind: 'batch' },
    {
      'label-0': 'Coffee',
      'label-1': 'Transport',
      'amount-0': '123.45',
      'amount-1': '567.89',
      'account-0': 'main',
      'account-1': 'main',
      'time-0': time,
      'time-1': time,
    },
  )
  const second = new Map(batchRowFields(1).map((field) => [field, data.data.get(field)]))
  for (const [field, value] of second) if (value !== null) data.data.set(field.replace(/-1$/, '-2'), value)
  assert.throws(() => batchCommand(data, base, [0, 1]), /fields do not match/)
  for (const field of second.keys()) data.data.delete(field)
  // The second row is now the one numbered 2.
  const renumbered = { data: data.data, drawn: drawnNames([...data.drawn.keys()].map((name) => name.replace(/-1$/, '-2'))) }
  const command = batchCommand(renumbered, base, [0, 2])
  assert.equal(command.type, 'batch')
  assert.equal(command.postings.length, 2)
  assert.equal(command.postings[1].label, 'Transport')
  assertSubset(command.postings[1], { type: 'purchase', funding: [{ account: 'main', amount: 56789 }] })
  renumbered.data.delete(batchField('kind', 0))
  assert.throws(() => batchCommand(renumbered, base, [0, 2]), /type for each batch row/)
})

test('unused category, schedule and refund row keys are rejected rather than ignored', async () => {
  const p = await workspace()
  const catalog = readControls(p, { kind: 'catalog' })
  catalog.data.set(archiveCategoryField('food'), 'on')
  const accepted = categoriesCommand(catalog, base)
  assert.equal(accepted.type, 'catalog')
  assert.equal(accepted.categories?.find((category) => category.id === 'food')?.archived, true)
  catalog.data.set(archiveCategoryField('not-a-rendered-category'), 'on')
  assert.throws(() => categoriesCommand(catalog, base), /fields do not match/)
  const plan = p.data.plans.find((plan) => plan.id === 'display-emi')!
  const rows = plan.installments.filter((item) => !item.actual)
  const schedule = readControls(p, { kind: 'requote', id: plan.id })
  schedule.data.set(scheduleField('fee-tax', 'not-a-pending-installment'), '18.23')
  assert.throws(() => requoteCommand(schedule, base, rows, plan), /fields do not match/)
  const req: EntryRequest = { kind: 'entry', entryKind: 'refund', account: 'card', purchase: 'stand' }
  const refund = readControls(p, req, { title: 'Refund', amount: '10', time })
  const claim = await p.ledger.document<Claim>('stand')
  refund.data.set(refundShareField('not-a-purchase-share'), '5.50')
  await assert.rejects(entryCommand(refund, base, entryOptions(p, req, claim)), /fields do not match/)
})

test('entry editor amount feedback preserves normal, signed, and absolute-zero input rules', () => {
  assert.equal(entryAmountError('125.50', 'purchase'), '')
  assert.match(entryAmountError('125.501', 'purchase'), /no more than two decimal places/)
  assert.match(entryAmountError('0', 'purchase'), /greater than zero/)
  assert.match(entryAmountError('', 'purchase'), /Enter an amount/)
  assert.equal(entryAmountError('-125.50', 'adjustment'), '')
  assert.match(entryAmountError('0', 'adjustment'), /non-zero/)
  assert.equal(entryAmountError('0', 'valuation'), '')
  assert.match(entryAmountError('-1', 'valuation'), /zero or a positive value/)
})

test('a repayment form without its plan asks for the plan, not for a lost field', () => {
  // Without a plan these forms draw only their notice.
  const blank = submittedControls([])
  assert.throws(() => emiPostingCommand(blank, base, 'bill'), /Choose an Indian credit card EMI plan/)
  for (const command of [loanReviseCommand, loanContributionCommand, loanPaymentCommand])
    assert.throws(() => command(blank, base), /Choose a loan plan/)
  assert.throws(() => installmentCommand(blank, base, []), /Choose an installment first/)
})
