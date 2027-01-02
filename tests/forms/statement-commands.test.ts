import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CardComponents, Installment, Plan } from '../../src/domain/core/model'
import { convertsToEmi, emptyComponents, splitsPrintedAmount } from '../../src/domain/statements/statement-emi'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { ParsedStatement } from '../../src/domain/statements/statement-import'
import { defaultStatementPreferences } from '../../src/domain/statements/statement-validation'
import { bulkRows } from '../../src/ui/features/statements/commands/bulk'
import type { BulkDraft } from '../../src/ui/features/statements/commands/bulk'
import {
  adoptAction,
  convertAction,
  installmentAction,
  installmentPosting,
  taxAction,
} from '../../src/ui/features/statements/commands/issuer'
import {
  closingPreferenceCommand,
  discardImportCommand,
  importPreferencesCommand,
  reuseStatement,
  stageStatement,
} from '../../src/ui/features/statements/commands/staging'

const split = (more: Partial<CardComponents>): CardComponents => ({ ...emptyComponents(), ...more })
const actual = split({ principal: 4000_00, interest: 202_47 })
const plan = { id: 'phone', name: 'Phone' } as Plan
const installment = { id: 'phone:0' } as Installment
const terms = { name: 'Phone', booked: 12000_00, months: 3, first: 1, rateBps: 1500, fee: 0, taxBps: 1800 }

test('only the issuers that print their loans convert a purchase to an EMI', () => {
  assert.deepEqual((['hdfc', 'scapia', 'slice', 'sbi'] as const).map(convertsToEmi), [true, true, true, false])
})

test('a split needs principal, the printed total and no more principal than the limit', () => {
  assert.equal(splitsPrintedAmount(actual, 4202_47), true)
  assert.equal(splitsPrintedAmount(actual, 4202_47, 4000_00), true)
  assert.equal(splitsPrintedAmount(actual, 4202_47, 3999_99), false)
  assert.equal(splitsPrintedAmount(actual, 4202_48), false)
  assert.equal(splitsPrintedAmount(split({ interest: 202_47 }), 202_47), false)
  assert.equal(splitsPrintedAmount(undefined, 4202_47), false)
})

test('printed lines carry their own amounts, so only a combined line sends its split', () => {
  const typed = { actual, time: '09:15', filled: false }
  assert.deepEqual(installmentPosting({ ...typed, refs: [{ row: 'row:1' }], filled: true, remaining: 0 }), {
    rows: [{ row: 'row:1' }],
    time: '09:15',
    timeFilled: true,
    components: actual,
    remaining: 0,
  })
  const refs = [{ row: 'row:1', component: 'principal' as const }]
  assert.deepEqual(installmentPosting({ ...typed, refs }), { rows: refs, time: '09:15' })
})

test('an installment posts on its plan or comes in with the running EMI', () => {
  const rows = [{ row: 'row:1' }]
  const posting = installmentPosting({ refs: rows, actual, time: '09:15', filled: false, remaining: 8000_00 })
  assert.deepEqual(installmentAction({ plan, installment, index: 2 }, '2026-11-12', posting), {
    type: 'review',
    action: {
      type: 'post',
      rows,
      posting: {
        kind: 'emi',
        day: '2026-11-12',
        label: 'Phone instalment 2',
        plan: 'phone',
        installment: 'phone:0',
        time: '09:15',
        components: actual,
        remaining: 8000_00,
      },
    },
  })
  assert.deepEqual(adoptAction(terms, posting), { type: 'adopt', terms, posting, openingChecked: true })
})

test('a conversion sends a first installment only when this statement bills it', () => {
  const typed = { row: 'row:1', purchase: 'shop', terms, time: '10:52', filled: false }
  const expected = { type: 'convert', row: 'row:1', purchase: 'shop', terms, time: '10:52' }
  assert.deepEqual(convertAction(typed), expected)
  const refs = [{ row: 'row:2' }]
  const printed = { time: '00:30', timeFilled: true as const }
  assert.deepEqual(convertAction({ ...typed, filled: true, first: { refs, printed, components: actual } }), {
    ...expected,
    timeFilled: true,
    posting: { rows: refs, ...printed, components: actual },
  })
  assert.deepEqual(convertAction({ ...typed, first: { refs, printed: { time: '11:00' } } }), {
    ...expected,
    posting: { rows: refs, time: '11:00' },
  })
})

test('later GST names its installment only when that is in the book', () => {
  const typed = { row: 'row:1', day: '2026-11-30', time: '00:00', filled: false }
  const posting = { kind: 'emi-tax', day: '2026-11-30', time: '00:00', label: 'Issuer GST on EMI interest' }
  const sent = (more: object) => ({ type: 'review', action: { type: 'post', rows: [{ row: 'row:1' }], ...more } })
  assert.deepEqual(taxAction(typed), sent({ posting }))
  assert.deepEqual(
    taxAction({ ...typed, earlier: { plan, installment } }),
    sent({ posting: { ...posting, plan: 'phone', installment: 'phone:0' } }),
  )
})

const draft = (more: Partial<BulkDraft> = {}): BulkDraft => ({
  checked: true,
  time: '10:52',
  name: ' Fictional Shop ',
  category: 'food',
  timeFilled: false,
  ...more,
})

test('the added rows carry a category only for a purchase', () => {
  const selected = [
    { row: { id: 'row:1' }, autoKind: 'purchase' },
    { row: { id: 'row:2' }, autoKind: 'fees' },
  ]
  const drafts = { 'row:1': draft(), 'row:2': draft({ category: '', timeFilled: true }) }
  assert.deepEqual(bulkRows(selected, drafts), {
    rows: [
      { row: 'row:1', time: '10:52', name: 'Fictional Shop', category: 'food' },
      { row: 'row:2', time: '10:52', name: 'Fictional Shop', timeFilled: true },
    ],
  })
})

test('the first selected row without a time, name or purchase category stops the list', () => {
  const selected = [
    { row: { id: 'row:1' }, autoKind: 'purchase' },
    { row: { id: 'row:2' }, autoKind: 'purchase' },
  ]
  for (const missing of [{ time: '' }, { name: '  ' }, { category: '' }])
    assert.deepEqual(bulkRows(selected, { 'row:1': draft(), 'row:2': draft(missing) }), { invalid: 'row:2' })
})

const sourceHash = 'a'.repeat(64)
const row = { id: 'row:1', day: '2026-11-05', description: 'FICTIONAL SHOP', amount: 1234_56, page: 1 }
const data: ParsedStatement = {
  version: 1,
  issuer: 'hdfc',
  currency: 'INR',
  pages: ['text'],
  period: {},
  printed: {},
  rows: [{ ...row, direction: 'charge', kind: 'purchase', bucket: 'transactions' }],
  issues: [],
}
const staging = { id: 'command', day: '2026-12-01', card: 'card', defaultTime: '00:30' }

test('a read PDF is staged with its time, and rounding only when it was ticked', () => {
  const { command, item } = stageStatement({ sourceHash, data }, staging)
  assert.deepEqual(item, {
    type: 'statement-import',
    id: statementImportId(sourceHash),
    card: 'card',
    sourceHash,
    stagedOn: '2026-12-01',
    data,
    reviewed: { defaultTime: '00:30' },
  })
  assert.deepEqual(command, {
    type: 'statement-import',
    id: 'command',
    day: '2026-12-01',
    label: 'Staged credit card PDF',
    staged: item,
  })
  assert.deepEqual(stageStatement({ sourceHash, data }, { ...staging, issuerRounding: -49 }).item.reviewed, {
    defaultTime: '00:30',
    issuerRounding: -49,
  })
})

test('a discarded PDF is reused on the chosen card', () => {
  const previous = {
    ...stageStatement({ sourceHash, data }, { ...staging, card: 'old' }).item,
    discarded: { day: '2026-12-01', operation: 'discard' },
  }
  const { command, item } = reuseStatement(previous, staging)
  assert.deepEqual(command, {
    type: 'statement-import-reactivate',
    id: 'command',
    day: '2026-12-01',
    label: 'Reuse discarded credit card PDF',
    previous: previous.id,
    card: 'card',
    defaultTime: '00:30',
  })
  assert.equal(item.card, 'card')
  assert.deepEqual(item.data, data)
})

test('discarding and the two preferences name what they change', () => {
  const operation = { id: 'command', day: '2026-12-01' }
  assert.deepEqual(discardImportCommand(operation, 'import'), {
    ...operation,
    type: 'statement-import-discard',
    label: 'Discard staged credit card PDF',
    importId: 'import',
  })
  assert.deepEqual(importPreferencesCommand(operation, { missingTime: '09:15' }), {
    ...operation,
    type: 'statement-preferences',
    label: 'Statement import settings',
    missingTime: '09:15',
  })
  assert.deepEqual(importPreferencesCommand(operation, { tolerance: 0 }), {
    ...operation,
    type: 'statement-preferences',
    label: 'Statement import settings',
    tolerance: 0,
  })
  assert.deepEqual(
    importPreferencesCommand(operation, {
      missingTime: defaultStatementPreferences.missingTime,
      tolerance: defaultStatementPreferences.tolerance,
    }),
    {
      ...operation,
      type: 'statement-preferences',
      label: 'Statement import settings',
      missingTime: defaultStatementPreferences.missingTime,
      tolerance: defaultStatementPreferences.tolerance,
    },
  )
  const closing = {
    ...operation,
    type: 'card-closing-preference',
    label: 'Update closing date preference',
    card: 'card',
  }
  assert.deepEqual(closingPreferenceCommand(operation, 'card', 'default'), closing)
  assert.deepEqual(closingPreferenceCommand(operation, 'card', 'next'), { ...closing, nextBill: true })
  assert.deepEqual(closingPreferenceCommand(operation, 'card', 'current'), { ...closing, nextBill: false })
})
