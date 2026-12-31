import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReactNode } from 'react'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { estimateCardEmi } from '../../src/domain/cards/card-emi'
import { estimatedSchedule, installmentDue, principalLeft, rupees } from '../../src/domain/core/math'
import type { Command, Entry, Obligation, Plan } from '../../src/domain/core/model'
import { shareId } from '../../src/domain/ledger/obligations'
import type { StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewPosting } from '../../src/domain/statements/statement-reconciliation'
import type { ReviewView } from '../../src/domain/statements/statement-reconciliation-work'
import { BillPosition } from '../../src/ui/features/entries/detail/bill-position'
import { readStatementCredit } from '../../src/ui/features/entries/commands/read'
import { checkEditorSubmission, entryField } from '../../src/ui/features/entries/field-contract'
import { FundingRows, Rows } from '../../src/ui/features/entries/fields/form-fields'
import { recentEntryLink, referencedEntryLink } from '../../src/ui/features/entries/fields/entry-link'
import type { EntryLink } from '../../src/ui/features/entries/fields/entry-link'
import { CreditApplication } from '../../src/ui/features/entries/fields/reward-fields'
import { CycleForm } from '../../src/ui/features/statements/review/cycle-form'
import { asks, choice, fieldText, sentValue, submittedForm, ticked } from '../../src/ui/shared/forms/form-data'
import type { SubmittedForm } from '../../src/ui/shared/forms/form-data'
import { PostForm } from '../../src/ui/features/statements/posting/post-form'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import type { EntryMode, EntryRequest, FormMode, FormRequest } from '../../src/ui/shared/core/types'
import { screen } from '../support/entry-steps'
import type { EntryState } from '../support/entry-steps'
import { elements, find, openEditor, openForm, settled, submitForm } from '../support/open-form'
import type { Component, Props, Step } from '../support/open-form'
import { renderedControls, submittedControls } from '../support/rendered-form'
import type { DrawnControl, FilledFields } from '../support/rendered-form'

/** One state of a form: the boxes that it must draw, what is typed, and its own Save. */
interface Case {
  boxes: string
  html: string
  fill?: FilledFields
  save: (fields: SubmittedForm) => Promise<unknown>
}
type Cases = () => Promise<Case>[]

const usual: FilledFields = {
  title: 'Checked name',
  note: 'Checked note',
  merchant: 'Checked merchant',
  tags: 'one, two',
  day: DEMO_DATE,
  time: '11:42',
  receipt: new File(['synthetic image'], 'receipt.png', { type: 'image/png' }),
}
/** Blank is accepted for these two required texts: the form's own name stands in. No figure depends on them. */
const blankAllowed = ['rewards title', 'reconcile note']
/** The form keeps this answer itself, so its box is not read on submit. It only suggests the next due date. */
const keptByForm: string[] = [entryField.covers]

const rowId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}.*$/
const formHtml = (html: string) => {
  const form = html.includes('<form') ? html : '<form>' + html + '</form>'
  return form.slice(form.indexOf('<form'), form.lastIndexOf('</form>') + '</form>'.length)
}
/** Every box in order. One without a name shows what it is instead. */
const boxesIn = (html: string) =>
  [...formHtml(html).matchAll(/<(input|select|textarea)\b([^>]*)>/g)].map(([, tag, attributes]) => {
    const at = (name: string) => new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(attributes)?.[1]
    return { name: at('name') ?? '(' + (at('type') ?? tag) + ')', required: at('required') !== undefined }
  })
const boxNames = (html: string) => boxesIn(html).map(({ name }) => name)
function shownBoxes(html: string) {
  const counts = new Map<string, number>()
  for (const box of boxNames(html)) {
    const name = box.replace(rowId, '<row>')
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].map(([name, count]) => (count > 1 ? name + '×' + count : name)).join(' ')
}
function filledIn({ html, fill = {} }: Case) {
  const names = boxNames(html)
  const common = Object.fromEntries(Object.entries(usual).filter(([name]) => names.includes(name)))
  return renderedControls(formHtml(html), { ...common, ...fill })
}

const column = /^(fund|share|inst|cat)-(?!count$)/
const numbered = new RegExp(
  '^(?:(?:kind|day|time|label|amount|account|category|to|fund-account|fund-amount)-(\\d+)' +
    '|(?:due|principal|interest|fee|tax|fee-tax)-(' +
    rowId.source.slice(0, -1) +
    '))$',
)
/** The repeated row that a box belongs to, if any. */
function rowOf(fields: DrawnControl[], index: number) {
  const [name] = fields[index]
  const own = numbered.exec(name)
  if (own) return own[1] ?? own[2]
  const table = column.exec(name)?.[1]
  return table && table + ' ' + fields.slice(0, index).filter(([other]) => other === name).length
}

/** Loses each box in turn, which must always stop the save. Then leaves each one blank or
 * unticked: that must stop for a required box, a row count or any part of a repeated row, and
 * must change what any other filled box saves, or the form draws a box that nothing reads.
 * Returns the boxes that were read. */
async function readBoxes(form: string, name: string, shown: Case) {
  const fields = filledIn(shown)
  const required = new Set(boxesIn(shown.html).flatMap((box) => (box.required ? box.name : [])))
  const save = async (controls: DrawnControl[]) => JSON.stringify(await shown.save(submittedControls(controls)))
  const without = (left: (index: number) => boolean) => save(fields.filter((_, index) => !left(index)))
  const complete = await without(() => false)
  assert.ok(complete, name + ' saves when it is complete')
  assert.equal(await without(() => false), complete, name + ' saves the same thing twice')
  const read = new Set<string>()
  for (const [index, [field, value]] of fields.entries()) {
    if (keptByForm.includes(field)) continue
    const lost = await without((other) => other === index)
    assert.equal(lost, undefined, name + ' stops when ' + field + ' is lost')
    const blank = await save(fields.map((control, other) => (other === index ? [field, null] : control)))
    const needed = required.has(field) && !blankAllowed.includes(form + ' ' + field)
    if (needed || field.endsWith('-count') || rowOf(fields, index))
      assert.equal(blank, undefined, name + ' stops when ' + field + ' is blank')
    if (blank !== complete) read.add(field)
    else assert.equal(value ?? '', '', name + ' reads ' + field)
  }
  for (const row of new Set(fields.flatMap((_, index) => rowOf(fields, index) ?? [])))
    assert.equal(
      await without((index) => rowOf(fields, index) === row),
      undefined,
      name + ' stops when all of row ' + row + ' is lost',
    )
  return read
}

/** Each case draws exactly its expected boxes, and together they fill and read every one. */
async function checkForm(name: string, cases: Promise<Case>[], accepted: string[] = []) {
  const drawn = new Set<string>()
  const read = new Set<string>(keptByForm)
  for (const [index, shown] of (await Promise.all(cases)).entries()) {
    const title = name + ' ' + (index + 1)
    assert.equal(shownBoxes(shown.html), shown.boxes, title)
    for (const field of boxNames(shown.html)) if (!field.startsWith('(')) drawn.add(field)
    for (const field of await readBoxes(name, title, shown)) read.add(field)
  }
  const missing = (from: Iterable<string>, among: Set<string>) => [...from].filter((field) => !among.has(field))
  assert.deepEqual(missing(drawn, read), [], name + ' draws boxes that no case fills')
  assert.deepEqual(missing(accepted, drawn), [], name + ' accepts fields that it never draws')
}
/** The fields that an editor accepts, without the ones that every editor accepts
 * and any that only look like the name of one of its rows. */
function acceptedFields(form: FormMode, mode?: EntryMode) {
  const accepts = (field: string) => {
    try {
      checkEditorSubmission(submittedControls([[field, '']]), form, mode)
      return true
    } catch {
      return false
    }
  }
  return Object.values(entryField).filter((field) => !(field in usual) && accepts(field) && !accepts(field + '-row'))
}

const call = (props: Props, name: string, value: unknown) => (props[name] as (value: unknown) => void)(value)
/** Chooses a value in a list that the form keeps to itself, so the list has no name. */
const pick =
  (value: string): Step =>
  (tree) => {
    const offers = (props: Props) => [...elements(props.children)].some((option) => option.props.value === value)
    call(find(tree, (props, type) => type === 'select' && offers(props)).props, 'onChange', { target: { value } })
  }
const choose =
  (name: string, value: string): Step =>
  (tree) =>
    call(find(tree, (props) => props.name === name).props, 'onChange', { target: { value } })
/** Ticks or clears a box that the form keeps to itself. */
const toggle =
  (position = 0): Step =>
  (tree) => {
    const { props } = [...elements(tree)].filter(({ props }) => props.type === 'checkbox' && props.onChange)[position]
    call(props, 'onChange', { target: { checked: !props.checked } })
  }
const press =
  (text: string): Step =>
  (tree) => {
    const says = (node: ReactNode): boolean =>
      typeof node === 'string' ? node.includes(text) : Array.isArray(node) && node.some(says)
    call(find(tree, (props, type) => type === 'button' && says(props.children)).props, 'onClick', {})
  }
const link =
  (handler: 'selectPurchase' | 'selectCredit', choice: EntryLink): Step =>
  (tree) =>
    call(find(tree, (props) => handler in props).props, handler, choice)
/** Changes the entry editor's own state, as its nested fields do. */
const entry =
  (change: (state: EntryState) => void): Step =>
  (tree) =>
    change(find(tree, (props) => 'state' in props).props.state as EntryState)

type Redraw = (html: string, tree: ReactNode) => Promise<string>
/** Draws a part of the form again after choices that the part keeps to itself. */
async function redrawn<P extends object>(html: string, part: (props: P) => ReactNode, props: P, steps: Step[]) {
  const before = (await settled(() => part(props))).html
  assert.ok(html.includes(before), 'The form draws this part')
  const after = (await settled(() => part(props), steps)).html
  return html.replace(before, () => after)
}
const inside =
  (part: unknown, ...steps: Step[]): Redraw =>
  (html, tree) => {
    const { type, props } = find(tree, (_, type) => type === part)
    return redrawn(html, type as Component, props, steps)
  }
/** One batch row after its type is chosen. */
const batchRow =
  (id: number, kind: string): Redraw =>
  (html, tree) => {
    const { type, props } = find(tree, (props) => props.id === id && 'removable' in props)
    return redrawn(html, type as Component, props, [choose('kind-' + id, kind)])
  }
const creditApplied: Redraw = (html) =>
  redrawn(html, CreditApplication, { statements: p.data.statements, card: 'card' }, [
    choose(entryField.creditStatement, 'dec-hdfc'),
  ])

interface Shown {
  fill?: FilledFields
  steps?: Step[]
  redraw?: Redraw
  data?: typeof p.data
}
async function opened(
  req: FormRequest,
  boxes: string,
  { fill, steps, redraw, data = p.data }: Shown = {},
): Promise<Case> {
  const { html, tree, submit } = await openEditor({ ...p, data }, req, steps)
  return { boxes, html: redraw ? await redraw(html, tree) : html, fill, save: submit }
}
const editor = (entryKind: EntryMode, boxes: string, shown?: Shown & { req?: Partial<EntryRequest> }) =>
  opened({ kind: 'entry', entryKind, ...shown?.req }, boxes, shown)
/** The same entry with its purchase picked from the list, and then by its reference. */
const linkedBothWays = (mode: EntryMode, purchase: Entry, boxes: string, fill: FilledFields) =>
  [recentEntryLink(purchase), referencedEntryLink(purchase.id)].map((choice) =>
    editor(mode, boxes, { steps: [entry(({ setEntryLink }) => setEntryLink(choice))], fill }),
  )

/** The sample book with made-up entries for the forms that need something to act on. */
async function book() {
  const ledger = await demoBook()
  const record = (label: string, command: Record<string, unknown>) =>
    ledger.command({
      id: label.replaceAll(' ', '-'),
      label,
      day: DEMO_DATE,
      time: '09:10',
      ...command,
    } as unknown as Command)
  const account = (id: string, kind: string, opening = 0) =>
    record(id + ' opened', {
      type: 'account',
      opening,
      account: { type: 'account', id, name: id, kind, balance: 0, ...(kind === 'card' ? { limit: 100000 } : {}) },
    })
  const purchase = (id: string, amount: number, from: string, shares: { person: string; amount: number }[] = []) =>
    record(id, { type: 'purchase', funding: [{ account: from, amount }], category: 'shopping', shares })
  const plan = (id: string, change: Pick<Plan, 'debt' | 'installments'> & Partial<Plan>) =>
    record(id, {
      type: 'plan',
      plan: { type: 'plan', id, name: id, certainty: 'exact', noCost: false, subsidy: 0, ...change },
    })

  await account('empty-bank', 'bank')
  await account('empty-card', 'card')
  await purchase('bought', 100010, 'card', [
    { person: 'mira', amount: 30030 },
    { person: 'rohan', amount: 20020 },
  ])
  // A friend who repaid a share that was then refunded is owed the difference.
  await purchase('overpaid', 5005, 'main', [{ person: 'mira', amount: 3003 }])
  await record('repaid', { type: 'settle-in', person: 'mira', account: 'main', amount: 3003, purchase: 'overpaid' })
  await record('refunded', {
    type: 'refund',
    account: 'main',
    amount: 2002,
    purchase: 'overpaid',
    allocation: { own: 0, shares: [{ person: 'mira', amount: 2002 }] },
  })
  await record('received-cashback', { type: 'cashback', account: 'card', amount: 5005 })
  const bill = (await ledger.document('dec-hdfc')) as unknown as Record<string, unknown>
  const { id, card, name, start, close, due, total, rounding } = bill
  await record('higher minimum', {
    type: 'statement',
    statement: { id, card, name, start, close, due, total, rounding, minimum: 1500000 },
  })
  // A payment goes with the latest closed bill unless an older one is chosen.
  await record('older bill', {
    type: 'statement',
    statement: {
      ...{ id: 'nov-hdfc', card: 'card', name: 'November statement', rounding: false },
      ...{ start: '2026-10-13', close: '2026-11-12', due: '2026-11-30', total: 2000000, minimum: 0 },
    },
  })
  await record('rewards', {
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

  for (const id of ['new-emi', 'cashback-emi']) {
    await purchase(id + '-purchase', 60000, 'card')
    const offer = { offer: 'cashback', checkout: 60000, payInFull: 60000, down: 0, booked: 0, aprBps: 1400 } as const
    const dates = { booking: DEMO_DATE, basis: 'monthly', gstBps: 1800, feeExGst: 0, offset: 5005 } as const
    const { terms, installments } = estimateCardEmi({ ...offer, ...dates }, 3, '2027-01-12')
    await plan(id, {
      debt: 'card',
      purchase: id + '-purchase',
      noCost: true,
      subsidy: 5005,
      cardTerms: terms,
      installments,
    })
  }
  await record('converted', { type: 'emi-convert', plan: 'cashback-emi' })
  await record('offset', { type: 'emi-offset', plan: 'cashback-emi', account: 'main', amount: 2002, clawback: false })
  await purchase('direct-purchase', 60000, 'card')
  await plan('direct-emi', {
    debt: 'card',
    purchase: 'direct-purchase',
    installments: estimatedSchedule(3, '2027-01-12', 60000, 0, 0),
  })
  await account('small-loan', 'loan', -100000)
  await plan('small-loan-emi', {
    debt: 'small-loan',
    certainty: 'estimated',
    installments: estimatedSchedule(12, '2027-01-07', 100000, 5000, 0),
  })
  await record('forecast', {
    type: 'loan-revise',
    plan: 'small-loan-emi',
    terms: { aprBps: 900, emi: 10000, months: 12, first: '2027-01-07', mode: 'emi', effective: DEMO_DATE },
  })
  await record('contribution', { type: 'loan-contribution', plan: 'small-loan-emi', account: 'main', amount: 1010 })
  return screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
}
const p = await book()
const recorded = async (id: string) => (await p.ledger.entry(id))!
const [bought, overpaid, cashback] = await Promise.all(['bought', 'overpaid', 'received-cashback'].map(recorded))
const planOf = (id: string) => p.data.plans.find((plan) => plan.id === id)!
const unpaid = (id: string) => planOf(id).installments.find((row) => !row.actual && installmentDue(row) > 0)!

const bankFields = { institution: 'Checked bank', lastfour: '4321' }
const cardFields = { ...bankFields, limit: '50000.05', cycle: '11', due: '28' }
const quote = {
  checkout: '1000.10',
  alternate: '990.05',
  down: '10.01',
  apr: '14.25',
  gst: '18.5',
  'fee-ex': '199.01',
  'fee-tax': '35.07',
  booking: '2026-12-20',
  basis: 'actual-365',
  'first-days': '27',
  'offer-date': '2027-03-01',
}
const actual = {
  'actual-interest': '10.20',
  'actual-interest-gst': '1.84',
  'actual-fee': '5.05',
  'actual-fee-gst': '0.91',
  'actual-rounding': '-0.03',
}
const applied = { 'credit-statement': 'dec-hdfc', 'credit-applied': '2.10', 'credit-minimum': '1.05' }

const forms: Record<Exclude<FormMode, 'entry'>, Cases> = {
  account: () => [
    ...(['bank', 'wallet', 'cash', 'loan', 'person', 'investment', 'fd', 'insurance'] as const).map((entryKind) =>
      opened({ kind: 'account', entryKind }, 'title (select) opening institution lastfour day time', {
        fill: { ...bankFields, opening: '123.07' },
      }),
    ),
    opened(
      { kind: 'account', entryKind: 'card' },
      'title (select) opening institution lastfour limit cycle due day time',
      { fill: { ...cardFields, opening: '123.07' } },
    ),
    opened({ kind: 'account', id: 'empty-bank' }, 'title (input)×2 institution lastfour archived', {
      fill: { ...bankFields, archived: 'on' },
    }),
    opened({ kind: 'account', id: 'empty-card' }, 'title (input)×2 institution lastfour limit cycle due archived', {
      fill: { ...cardFields, archived: 'on' },
    }),
  ],
  project: () =>
    [undefined, 'coorg'].map((id) =>
      opened({ kind: 'project', id }, 'title project-kind status start end goal color people×3 note', {
        fill: {
          'project-kind': 'trip',
          status: 'complete',
          start: '2026-12-01',
          end: '2026-12-09',
          goal: '350.41',
          color: '#123456',
          people: ['mira', 'rohan', 'asha'],
        },
      }),
    ),
  subscription: () =>
    [undefined, 'chat'].map((id) =>
      opened({ kind: 'subscription', id }, 'title amount category account next cadence status reminder', {
        fill: {
          amount: '199.91',
          category: 'tools',
          account: 'card',
          next: '2027-01-26',
          cadence: 'yearly',
          status: 'paused',
          reminder: 'on',
        },
      }),
    ),
  holding: () =>
    [undefined, 'fd-note'].map((id) =>
      opened({ kind: 'holding', id }, 'title account invested next expected cadence purchase-id note', {
        fill: {
          account: 'fd',
          invested: '1000.01',
          next: '2027-08-16',
          expected: '1100.02',
          cadence: 'monthly',
          'purchase-id': bought.id,
        },
      }),
    ),
  budget: () =>
    [undefined, 'budget:2026-12:food'].map((id) =>
      opened({ kind: 'budget', id }, 'category month amount', {
        fill: { category: 'travel', month: '2027-01', amount: '850.03' },
      }),
    ),
  reserve: () =>
    [undefined, 'reserve'].map((id) =>
      opened({ kind: 'reserve', id }, 'title account amount goal', {
        fill: { account: 'savings', amount: '60.04', goal: '120.08' },
      }),
    ),
  template: () =>
    [undefined, 'coffee-template'].map((id) =>
      opened({ kind: 'template', id }, 'title category account amount merchant tags note', {
        fill: { category: 'food', account: 'cash', amount: '12.05' },
      }),
    ),
  catalog: () => {
    const ids = p.data.catalog.categories.map(({ id }) => 'archive-' + id)
    const [first, ...rest] = ids
    return [
      opened(
        { kind: 'catalog' },
        ['cat-count cat-id×10 cat-name×10', first, 'cat-color×10 cat-icon×10', ...rest, 'merchant tag'].join(' '),
        { fill: { ...Object.fromEntries(ids.map((id) => [id, 'on'])), tag: 'checked' } },
      ),
    ]
  },
  batch: () => {
    const row = (id: number, more: string) => ({
      ['day-' + id]: '2026-12-2' + id,
      ['time-' + id]: '10:1' + id,
      ['label-' + id]: 'Row ' + id,
      ['amount-' + id]: '10.0' + (id + 1),
      ['account-' + id]: 'main',
      ...(more ? { [more + '-' + id]: more === 'to' ? 'cash' : 'travel' } : {}),
    })
    const boxes = (id: number, more = '') =>
      ['kind', 'day', 'time', 'label', 'amount', 'account', ...(more ? [more] : [])]
        .map((name) => name + '-' + id)
        .join(' ')
    return [
      opened({ kind: 'batch' }, boxes(0, 'category') + ' ' + boxes(1, 'category'), {
        fill: { ...row(0, 'category'), ...row(1, 'category') },
      }),
      opened({ kind: 'batch' }, [boxes(0, 'category'), boxes(1), boxes(2, 'to')].join(' '), {
        steps: [press('Add another row')],
        redraw: async (html, tree) => batchRow(2, 'transfer')(await batchRow(1, 'income')(html, tree), tree),
        fill: { ...row(0, 'category'), ...row(1, ''), ...row(2, 'to') },
      }),
    ]
  },
  statement: () => {
    const boxes = 'title (select) start close due amount minimum rounding'
    const fill = { amount: '700.07', minimum: '70.01', rounding: 'on' }
    return [
      opened({ kind: 'statement' }, boxes, {
        steps: [pick('card')],
        fill: { ...fill, start: '2026-09-13', close: '2026-10-12', due: '2026-10-30' },
      }),
      opened({ kind: 'statement', id: 'dec-hdfc', account: 'card' }, boxes, {
        fill: { ...fill, start: '2026-11-14', close: '2026-12-11', due: '2026-12-29' },
      }),
    ]
  },
  rewards: () =>
    ['earn', 'adjust', 'expire'].map((kind) =>
      opened({ kind: 'rewards' }, 'title card reward-kind points day', {
        fill: { card: 'card', 'reward-kind': kind, points: '25' },
      }),
    ),
  'reward-program': () => {
    const req = { kind: 'reward-program', account: 'card' } as const
    const head = '(select) program-name (checkbox)×2 '
    const checkout = { 'program-name': 'Checked', 'checkout-points': '3', 'checkout-value': '1.01' }
    const statement = {
      'program-name': 'Checked',
      'statement-points': '12',
      'statement-value': '6.02',
      'minimum-points': '24',
    }
    return [
      opened(req, head + 'checkout-points checkout-value statement-points statement-value minimum-points', {
        fill: { ...checkout, ...statement },
      }),
      opened(req, head + 'checkout-points checkout-value', { steps: [toggle(1)], fill: checkout }),
      opened(req, head + 'statement-points statement-value minimum-points', { steps: [toggle(0)], fill: statement }),
    ]
  },
  'reward-credit': () => {
    const req = { kind: 'reward-credit', account: 'card' } as const
    const fill = { points: '20', 'actual-credit': '24.00', confirmed: 'on' }
    return [
      opened(req, 'card title day time points actual-credit credit-statement confirmed', { fill }),
      opened(
        req,
        'card title day time points actual-credit credit-statement credit-applied credit-minimum confirmed',
        { redraw: creditApplied, fill: { ...fill, ...applied } },
      ),
    ]
  },
  reconcile: () => [
    opened({ kind: 'reconcile', account: 'main' }, 'reported day time note', { fill: { reported: '321.09' } }),
  ],
  plan: () => {
    const head = 'title debt (select) project person (checkbox) '
    const linked = head + 'purchase purchase-id no-cost subsidy '
    const quoted =
      head + 'offer checkout alternate down booked apr gst fee-ex fee-tax booking basis first-days offset offer-date '
    const shared = { debt: 'card', project: 'coorg', person: 'mira' }
    const offer = { ...shared, 'no-cost': 'on', subsidy: '25.25' }
    return [
      opened({ kind: 'plan' }, linked + 'inst-count inst-due×2 inst-principal×2 inst-interest×2 inst-fee×2', {
        steps: [link('selectPurchase', recentEntryLink(bought))],
        redraw: inside(Rows, press('Add installment')),
        fill: {
          ...offer,
          'inst-due': ['2027-01-05', '2027-02-05'],
          'inst-principal': ['100.10', '100.20'],
          'inst-interest': ['3.03', '2.03'],
          'inst-fee': ['2.02', '0.00'],
        },
      }),
      opened({ kind: 'plan' }, linked + 'count first principal interest fee', {
        steps: [link('selectPurchase', referencedEntryLink(bought.id)), pick('estimated')],
        fill: { ...offer, count: '4', first: '2027-01-06', principal: '400.04', interest: '20.02', fee: '10.01' },
      }),
      opened(
        { kind: 'plan', purchase: bought.id },
        quoted + 'inst-count inst-due inst-principal inst-interest inst-fee inst-gst inst-fee-gst',
        {
          steps: [toggle()],
          fill: {
            ...{ ...shared, ...quote, offer: 'cashback', offset: '50.05' },
            ...{ 'inst-due': '2027-01-05', 'inst-principal': '990.09', 'inst-interest': '3.03' },
            ...{ 'inst-fee': '2.02', 'inst-gst': '0.55', 'inst-fee-gst': '0.36' },
          },
        },
      ),
      opened({ kind: 'plan', purchase: bought.id }, quoted + 'count first', {
        steps: [toggle(), pick('estimated')],
        // The purchase was posted at its price after the upfront discount.
        fill: {
          ...{ ...shared, ...quote, checkout: '1040.10', booked: '990.09' },
          ...{ count: '4', first: '2027-01-06' },
        },
      }),
    ]
  },
  'card-emi-post': () => {
    const req = { kind: 'card-emi-post', id: 'display-emi', schedule: unpaid('display-emi').id } as const
    const left = principalLeft(planOf('display-emi'))
    const billed =
      'title day time actual-principal actual-interest actual-interest-gst actual-fee actual-fee-gst actual-rounding remaining actual-statement confirmed'
    const charged = { ...actual, 'actual-statement': 'dec-neo', day: '2026-12-19', confirmed: 'on' }
    const offset = { 'offset-account': 'main', 'offset-amount': '15.15', confirmed: 'on' }
    return [
      opened({ ...req, id: 'new-emi', entryKind: 'convert' }, 'title day time confirmed', { fill: { confirmed: 'on' } }),
      opened({ ...req, entryKind: 'bill' }, billed, {
        fill: { ...charged, 'actual-principal': '100.10', remaining: rupees(left - 10010) },
      }),
      opened({ ...req, entryKind: 'close' }, billed, {
        fill: { ...charged, 'actual-principal': rupees(left), remaining: '0.00' },
      }),
      ...[null, 'on'].map((clawback) =>
        opened(
          { ...req, id: 'cashback-emi', entryKind: 'offset' },
          'title day time offset-account offset-amount clawback confirmed',
          { fill: { ...offset, clawback } },
        ),
      ),
    ]
  },
  installment: () =>
    ['edu-emi', 'direct-emi'].map((id) =>
      opened(
        { kind: 'installment', id, schedule: unpaid(id).id },
        'title day time fund-count fund-account×2 fund-value×2 statement',
        {
          redraw: inside(FundingRows, press('Split funding')),
          fill: {
            'fund-account': ['main', 'savings'],
            'fund-value': ['10.10', '20.20'],
            ...(id === 'direct-emi' ? { statement: 'nov-hdfc' } : {}),
          },
        },
      ),
    ),
  'loan-payment': () => [
    opened(
      { kind: 'loan-payment', id: 'small-loan-emi' },
      'title account principal interest fee reserve day time covers×2 first note',
      {
        fill: {
          account: 'main',
          principal: '100.42',
          interest: '12.02',
          fee: '3.03',
          reserve: '4.04',
          covers: ['on', null],
          first: '2027-02-07',
        },
      },
    ),
  ],
  requote: () => [
    opened(
      { kind: 'requote', id: 'display-emi' },
      'certainty due-<row>×5 principal-<row>×5 interest-<row>×5 tax-<row>×5 fee-<row>×5 fee-tax-<row>×5',
      { fill: { certainty: 'estimated', ['fee-' + unpaid('display-emi').id]: '1.01' } },
    ),
  ],
  'loan-revise': () => [
    opened({ kind: 'loan-revise', id: 'small-loan-emi' }, 'day apr emi months first loan-mode', {
      fill: { apr: '8.25', emi: '100.77', months: '14', first: '2027-01-09', 'loan-mode': 'tenure' },
    }),
  ],
  'loan-contribution': () => [
    opened({ kind: 'loan-contribution', id: 'small-loan-emi' }, 'title account amount day time note', {
      fill: { account: 'main', amount: '34.12' },
    }),
  ],
  'cashback-expectation': () => [
    opened({ kind: 'cashback-expectation', purchase: bought.id }, 'rate expected', {
      fill: { rate: '5.25', expected: '10.01' },
    }),
  ],
  'link-cashback': () =>
    [recentEntryLink(cashback), referencedEntryLink(cashback.id)].map((choice) =>
      opened({ kind: 'link-cashback', purchase: bought.id }, 'credit credit-reference', {
        steps: [link('selectCredit', choice)],
      }),
    ),
  'receipt-add': () => [opened({ kind: 'receipt-add', source: bought }, 'receipt')],
}

const details = ' day time merchant tags note receipt'
const everydayDetails = ' note day time title merchant tags receipt'
const entries: Record<EntryMode, Cases> = {
  purchase: () => {
    const extras = ' (select) project share-count'
    const paid = 'category fund-count fund-account fund-value note day time' + extras
    const split = 'category fund-count fund-account×2 fund-value×2 next-cycle note day time' + extras
    const fill = { amount: '100.10', category: 'travel', project: 'coorg' }
    return [
      editor('purchase', 'amount ' + paid + ' title merchant tags receipt', {
        fill: { ...fill, 'fund-account': 'neo' },
      }),
      // A book without friends draws no share rows, but still says that there are none.
      editor('purchase', 'amount ' + paid + ' title merchant tags receipt', {
        data: { ...p.data, accounts: p.data.accounts.filter(({ kind }) => kind !== 'person') },
        fill: { ...fill, 'fund-account': 'neo' },
      }),
      editor('purchase', 'amount ' + split + ' share-person×2 share-value×2 title merchant tags receipt', {
        steps: [
          entry(({ rows, setEntryDay }) => {
            const row = (account: string, amount: string) => ({ account, amount })
            rows.current.purchase = [row('neo', '60.06'), row('main', '40.04')]
            rows.current.shares = [row('mira', '30.03'), row('rohan', '20.02')]
            setEntryDay('2026-12-18')
          }),
        ],
        fill: { ...fill, 'next-cycle': 'neo', day: '2026-12-18' },
      }),
      editor('purchase', 'amount title ' + paid + ' merchant tags receipt', { req: { subscription: 'chat' }, fill }),
      editor('purchase', 'amount title ' + paid + ' merchant tags receipt', {
        req: { holding: 'insurance-note' },
        fill: { ...fill, 'fund-account': 'main' },
      }),
    ]
  },
  income: () => [editor('income', 'amount account' + everydayDetails, { fill: { amount: '100.10', account: 'main' } })],
  transfer: () => [
    editor('transfer', 'amount from to' + everydayDetails, { fill: { amount: '100.10', from: 'main', to: 'cash' } }),
  ],
  refund: () => {
    const fill = { amount: '100.10', account: 'main', 'refund-category': 'travel' }
    return [
      ...linkedBothWays(
        'refund',
        bought,
        'amount title account purchase purchase-id (checkbox) refund-category' + details,
        fill,
      ),
      editor(
        'refund',
        'amount title account (checkbox) own-refund refund-mira refund-rohan refund-category' + details,
        {
          req: { purchase: bought.id },
          steps: [entry(({ setRefundOwner }) => setRefundOwner({ purchase: bought.id, manual: true }))],
          fill: { ...fill, 'own-refund': '50.05', 'refund-mira': '30.03', 'refund-rohan': '20.02' },
        },
      ),
    ]
  },
  cashback: () => [
    ...linkedBothWays('cashback', bought, 'amount title account purchase purchase-id' + details, {
      amount: '10.10',
      account: 'main',
    }),
    editor('cashback', 'amount title account credit-statement credit-applied credit-minimum' + details, {
      req: { account: 'card', purchase: bought.id },
      redraw: creditApplied,
      fill: { amount: '10.10', ...applied },
    }),
  ],
  'card-payment': () => [
    editor(
      'card-payment',
      'title card statement fund-count fund-account×2 fund-value×2 purchase purchase-id' + details,
      {
        req: { account: 'card' },
        steps: [
          entry(({ setEntryLink, rows }) => {
            setEntryLink(recentEntryLink(bought))
            rows.current.payment = [
              { account: 'main', amount: '60.06' },
              { account: 'mira', amount: '30.03' },
            ]
          }),
        ],
        fill: { statement: 'nov-hdfc' },
      },
    ),
    editor('card-payment', 'title card statement fund-count fund-account fund-value purchase purchase-id' + details, {
      req: { account: 'card' },
      steps: [entry(({ setEntryLink }) => setEntryLink(referencedEntryLink(bought.id)))],
      fill: { statement: 'nov-hdfc', 'fund-account': 'mira', 'fund-value': '30.03' },
    }),
  ],
  adjustment: () => [
    editor('adjustment', 'amount title account' + details, { req: { account: 'main' }, fill: { amount: '-1.01' } }),
  ],
  valuation: () => [
    editor('valuation', 'amount title account' + details, { req: { account: 'fund' }, fill: { amount: '2000.02' } }),
  ],
  lend: () => [
    editor('lend', 'amount title person account' + details, {
      fill: { amount: '9.09', person: 'mira', account: 'main' },
    }),
  ],
  borrow: () => [
    editor('borrow', 'amount title person account' + details, {
      fill: { amount: '9.09', person: 'mira', account: 'main' },
    }),
  ],
  'settle-in': () => settlements('settle-in', bought),
  'settle-out': () => settlements('settle-out', overpaid),
  'loan-draw': () => [
    editor('loan-draw', 'amount title loan account' + details, {
      fill: { amount: '9.09', loan: 'loan', account: 'main' },
    }),
  ],
  reversal: () => [editor('reversal', 'title day time', { req: { source: bought, purchase: bought.id } })],
  amend: () => [editor('amend', 'title note time merchant tags', { req: { source: bought, purchase: bought.id } })],
}
function settlements(mode: 'settle-in' | 'settle-out', purchase: Entry) {
  const share = shareId(purchase.id, 'mira')
  const settling = async () => {
    const settlement = (await p.ledger.document<Obligation>(share))!
    return editor(mode, 'amount title person account' + details, {
      req: { person: 'mira', obligation: share, purchase: purchase.id, settlement },
      fill: { amount: '9.09', account: 'main' },
    })
  }
  return [
    ...linkedBothWays(mode, purchase, 'amount title person account purchase purchase-id' + details, {
      amount: '9.09',
      person: 'mira',
      account: 'main',
    }),
    settling(),
  ]
}

/** What a statement review is asked to record, or nothing when the form refuses it. */
async function reviewed(
  draw: (save: (action: unknown) => Promise<boolean>) => ReactNode,
  boxes: string,
  { fill, steps }: Shown,
): Promise<Case> {
  let sent: unknown
  const keep = (action: unknown) => {
    sent = action
    return Promise.resolve(true)
  }
  const { html, tree } = await settled(() => draw(keep), steps)
  const save = async (fields: SubmittedForm) => {
    sent = undefined
    await submitForm(tree, fields)
    return sent
  }
  return { boxes, html, fill, save }
}
const line: StatementImportRow = {
  ...{ id: 'row-1', day: DEMO_DATE, description: 'CHECKED SHOP', amount: 10010 },
  ...{ direction: 'charge', kind: 'purchase', bucket: 'spends', page: 1 },
}
function posting(kind: ReviewPosting['kind'], boxes: string, shown: Shown & { card?: string; grouped?: boolean } = {}) {
  const { accounts, plans, catalog, projects } = p.data
  const { card = 'card', grouped = false, steps = [], fill } = shown
  const lists = kind === 'emi' ? '(select)×3' : '(select)×2'
  const source = { card, data: { rows: [line] }, reviewed: { defaultTime: '09:10' } }
  return reviewed(
    (save) =>
      PostForm({
        ...{ accounts, plans, catalog, projects, ledger: p.ledger, rev: p.rev, grouped, save },
        ...{ view: { source } as unknown as ReviewView, row: line, types: [kind], distinct: false },
        refs: [{ row: line.id }] as Parameters<typeof PostForm>[0]['refs'],
        disabled: false,
        manual: () => {},
      }),
    lists + ' label time ' + boxes + 'confirm-post',
    { steps: [pick(kind), ...steps, toggle()], fill: { ...fill, label: 'Checked line' } },
  )
}
/** Tax on an EMI is linked to its installment and has no form here. */
const posted: Record<Exclude<ReviewPosting['kind'], 'emi-tax'>, Cases> = {
  purchase: () => [posting('purchase', 'category project ', { fill: { category: 'travel', project: 'coorg' } })],
  fees: () => [posting('fees', '')],
  payment: () => [
    posting('payment', 'fund-account-0 fund-amount-0 purchase ', {
      fill: { 'fund-account-0': 'savings', 'fund-amount-0': '100.10' },
    }),
    posting('payment', 'fund-account-0 fund-amount-0 fund-account-1 fund-amount-1 purchase ', {
      steps: [press('Add another source'), choose('purchase', bought.id)],
      fill: {
        ...{ 'fund-account-0': 'savings', 'fund-amount-0': '70.07' },
        ...{ 'fund-account-1': 'mira', 'fund-amount-1': '30.03' },
      },
    }),
  ],
  refund: () => [
    posting('refund', 'purchase ', { steps: [choose('purchase', 'direct-purchase')] }),
    posting('refund', 'purchase own refund-share:mira refund-share:rohan ', {
      steps: [choose('purchase', bought.id)],
      fill: { own: '50.05', 'refund-share:mira': '30.03', 'refund-share:rohan': '20.02' },
    }),
  ],
  cashback: () => [posting('cashback', 'purchase ', { steps: [choose('purchase', bought.id)] })],
  'reward-credit': () => [posting('reward-credit', 'points ', { fill: { points: '25' } })],
  emi: () => {
    const fill = { installment: unpaid('display-emi').id, remaining: '500.11' }
    const shown = { card: 'neo', steps: [pick('display-emi')] }
    const parts = {
      ...{ principal: '80.08', interest: '10.10', interestGst: '1.82' },
      ...{ fee: '7.07', feeGst: '1.27', adjustment: '-0.24' },
    }
    return [
      posting('emi', 'installment principal interest interestGst fee feeGst adjustment remaining ', {
        ...shown,
        fill: { ...fill, ...parts },
      }),
      posting('emi', 'installment remaining ', { ...shown, grouped: true, fill }),
    ]
  },
}
/** The remaining forms that change the ledger. */
const others: Record<string, Cases> = {
  'billing dates': () => [
    reviewed(
      (confirm) => {
        const view = { source: { data: { period: {} } } } as unknown as ReviewView
        return CycleForm({ view, disabled: false, confirm })
      },
      'start close due (checkbox)',
      { steps: [toggle()], fill: { start: '2026-11-13', close: '2026-12-12', due: '2026-12-30' } },
    ),
  ],
  'bill credit': () => {
    // A bill with nothing left of its minimum draws no box for it.
    const credit = async (fill: FilledFields, minimum?: number): Promise<Case> => {
      const statements = p.data.statements.map((bill) => (minimum === undefined ? bill : { ...bill, minimum }))
      const { html, submit } = await openForm(
        p,
        ({ ledger, day, saved, data: { accounts } }) =>
          BillPosition({ ledger, day, saved, accounts, statements, entry: cashback, beginSave: () => () => {} }),
        [pick('dec-hdfc')],
      )
      return { boxes: '(select) bill-amount' + (minimum === 0 ? '' : ' bill-minimum'), html, fill, save: submit }
    }
    return [credit({ 'bill-amount': '2.10', 'bill-minimum': '1.05' }), credit({ 'bill-amount': '2.10' }, 0)]
  },
}

test('a reader keeps a lost control apart from a blank one, a zero and an unticked box', () => {
  const form = submittedControls([
    ['blank', ''],
    ['zero', '0'],
    ['unticked', null],
    ['ticked', 'on'],
  ])
  assert.equal(fieldText(form, 'blank'), '')
  assert.equal(fieldText(form, 'zero'), '0')
  assert.equal(ticked(form, 'unticked'), false)
  assert.equal(ticked(form, 'ticked'), true)
  assert.equal(choice(submittedControls([['kind', 'trip']]), 'kind', ['trip', 'project']), 'trip')
  for (const read of [
    () => fieldText(form, 'lost'),
    () => ticked(form, 'lost'),
    () => choice(form, 'lost', ['trip']),
  ])
    assert.throws(read, /missing from this form/)
  for (const field of ['blank', 'zero', 'unticked'])
    assert.throws(() => choice(form, field, ['trip']), /listed options/)
})

test('a form that drew more or fewer boxes than its answer needs is refused', () => {
  const form = submittedControls([
    ['people', 'asha'],
    ['people', null],
  ])
  assert.equal(asks(form, 'people', 2), true)
  assert.equal(asks(form, 'statement', false), false)
  assert.throws(() => asks(form, 'people', 3), /missing from this form/)
  assert.throws(() => asks(form, 'statement', true), /missing from this form/)
  assert.throws(() => asks(form, 'people', 0), /do not match/)
})

test('a switched off control counts as lost, not as blank or unticked', () => {
  const drawn = [
    { name: 'amount', off: false },
    { name: 'minimum', off: true },
    { name: 'reminder', off: true },
  ]
  const elements = drawn.map(({ name, off }) => ({ name, matches: (state: string) => off && state === ':disabled' }))
  const form = submittedForm({ elements } as unknown as HTMLFormElement)
  assert.equal(fieldText(form, 'amount'), '')
  assert.throws(() => fieldText(form, 'minimum'), /missing from this form/)
  assert.throws(() => ticked(form, 'reminder'), /missing from this form/)
})

test('one answer is never read from two controls of the same name', () => {
  // An unticked box sends nothing, so what was sent looks like a single answer.
  for (const first of [null, 'on', '5']) {
    const form = submittedControls([
      ['twice', first],
      ['twice', null],
    ])
    assert.throws(() => ticked(form, 'twice'), /form field is invalid/)
    assert.throws(() => fieldText(form, 'twice'), /form field is invalid/)
    assert.throws(() => sentValue(form, 'twice'), /form field is invalid/)
  }
})

test('a drawn box that is not ticked is saved as no', async () => {
  const shown = await opened({ kind: 'subscription', id: 'chat' }, '')
  const saved = async (reminder: 'on' | null) => {
    const controls = renderedControls(formHtml(shown.html), { reminder })
    const writes = (await shown.save(submittedControls(controls))) as { value?: { reminder?: boolean } }[]
    return writes.flatMap(({ value }) => value?.reminder ?? [])
  }
  assert.deepEqual(await saved('on'), [true])
  assert.deepEqual(await saved(null), [false])
})

for (const [kind, cases] of Object.entries(forms) as [Exclude<FormMode, 'entry'>, Cases][])
  test('the ' + kind + ' form notices any lost box', () => checkForm(kind, cases(), acceptedFields(kind)))
for (const [mode, cases] of Object.entries(entries) as [EntryMode, Cases][])
  test('the ' + mode + ' entry notices any lost box', () => checkForm(mode, cases(), acceptedFields('entry', mode)))
for (const [kind, cases] of Object.entries({ ...posted, ...others }))
  test('the statement and bill form for ' + kind + ' notices any lost box', () => checkForm(kind, cases()))

test('another bill starts with blank amounts, so none typed for the first bill is saved for it', async () => {
  const { ledger, day, saved, data } = p
  const statements = data.statements.map((bill) => ({ ...bill, minimum: bill.total }))
  const forms = [
    {
      draw: () => CreditApplication({ statements, card: 'card' }),
      amounts: [entryField.creditApplied, entryField.creditMinimum],
    },
    {
      draw: () =>
        BillPosition({
          ...{ ledger, day, saved, statements, accounts: data.accounts },
          ...{ entry: cashback, beginSave: () => () => {} },
        }),
      amounts: [entryField.billAmount, entryField.billMinimum],
    },
  ]
  // A browser keeps what was typed in a box until a key above that box changes.
  for (const { draw, amounts } of forms)
    for (const id of ['dec-hdfc', 'nov-hdfc']) {
      const { tree } = await settled(draw, [pick(id)])
      const own = [...elements(tree)].filter(({ key }) => key?.includes(id)).flatMap((part) => [...elements(part)])
      for (const amount of amounts)
        assert.ok(
          own.some(({ props }) => props.name === amount),
          amount + ' belongs to ' + id,
        )
    }
})

test('the amounts of a credit are never dropped when its bill is gone', async () => {
  /** The bill is paid in another tab after it was chosen here. */
  const afterPayment = async (...steps: Step[]) => {
    let { statements } = p.data
    const paid = () => {
      statements = []
    }
    const draw = () => CreditApplication({ statements, card: 'card' })
    return (await settled(draw, [pick('dec-hdfc'), paid, ...steps])).html
  }
  const left = await afterPayment()
  assert.match(left, /The bill you chose is no longer open/)
  assert.deepEqual(boxNames(left), ['credit-statement', 'credit-applied', 'credit-minimum'])
  // The save says what to do, also when that was the only open bill and none is offered any more.
  const sent = submittedControls(renderedControls(formHtml(left)))
  for (const offered of [true, false])
    assert.throws(() => readStatementCredit(sent, offered), /Choose the bill for this credit/, String(offered))
  // Choosing no bill is still possible then, and leaves nothing to fill in.
  assert.deepEqual(boxNames(await afterPayment(pick(''))), [])

  const amounts: DrawnControl[] = [
    ['credit-applied', '2.10'],
    ['credit-minimum', '1.05'],
  ]
  for (const save of [
    await opened({ kind: 'reward-credit', account: 'card' }, '', { fill: { points: '20', 'actual-credit': '24.00', confirmed: 'on' } }),
    await editor('cashback', '', { req: { account: 'card', purchase: bought.id }, fill: { amount: '10.10' } }),
    // Neither form asks about a bill here, because the account has none.
    await opened({ kind: 'reward-credit', account: 'card' }, '', {
      data: { ...p.data, statements: [] },
      fill: { points: '20', 'actual-credit': '24.00', confirmed: 'on' },
    }),
    await editor('cashback', '', {
      req: { purchase: bought.id },
      fill: { amount: '10.10', account: 'main' },
    }),
  ]) {
    const fields = filledIn(save)
    assert.ok(await save.save(submittedControls(fields)))
    assert.equal(await save.save(submittedControls([...fields, ...amounts])), undefined)
  }
})
