import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { Ledger } from '../src/data/repository'
import { createVault, restoreVault } from '../src/data/vault'
import { estimateCardEmi } from '../src/domain/card-emi'
import type { Account, Claim, Command, Plan } from '../src/domain/model'
import { defaultStatementPreferences } from '../src/domain/statement-validation'
import { Book } from './support/book'

const purchaseDay = '2026-11-05'
const planId = 'sample-cashback-plan'
const purchaseId = 'sample-purchase'
const meta = (id: string, day = purchaseDay) => ({ id, day, label: 'Synthetic issuer cashback' })

async function offer(ledger: Ledger) {
  await ledger.command({
    ...meta('create-bank'),
    type: 'account',
    account: { type: 'account', id: 'bank', kind: 'bank', name: 'Test bank', balance: 0 },
    opening: 1_000_00,
  })
  await ledger.command({
    ...meta('create-card'),
    type: 'account',
    account: { type: 'account', id: 'card', kind: 'card', name: 'Test card', balance: 0, limit: 10_000_00 },
    opening: 0,
  })
  await ledger.command({
    ...meta(purchaseId),
    type: 'purchase',
    funding: [{ account: 'card', amount: 1_000_00 }],
    category: 'shopping',
    shares: [],
  })
  const { terms, installments } = estimateCardEmi(
    {
      offer: 'cashback',
      checkout: 1_000_00,
      payInFull: 1_000_00,
      down: 0,
      booked: 1_000_00,
      aprBps: 0,
      booking: purchaseDay,
      basis: 'monthly',
      gstBps: 1_800,
      feeExGst: 0,
      offset: 100_00,
    },
    2,
    '2026-12-05',
  )
  await ledger.command({
    ...meta('create-plan'),
    type: 'plan',
    plan: {
      type: 'plan',
      id: planId,
      name: 'Test plan',
      debt: 'card',
      purchase: purchaseId,
      certainty: 'exact',
      noCost: true,
      subsidy: terms.offset,
      cardTerms: terms,
      installments,
    },
  })
}

function offset(
  id: string,
  day: string,
  amount: number,
  clawback = false,
  account = 'card',
): Extract<Command, { type: 'emi-offset' }> {
  return { ...meta(id, day), type: 'emi-offset', plan: planId, account, amount, clawback }
}

async function state(ledger: Ledger) {
  return Promise.all([
    ledger.adapter.revision(),
    ledger.document<Account>('bank'),
    ledger.document<Account>('card'),
    ledger.document<Claim>(purchaseId),
    ledger.document<Plan>(planId),
    ledger.month('2026-11'),
    ledger.month('2026-12'),
  ])
}

async function rejectsAtomically(ledger: Ledger, command: Command, message: RegExp) {
  const before = await state(ledger)
  await assert.rejects(ledger.command(command), message)
  assert.deepEqual(await state(ledger), before)
  assert.equal(await ledger.entry(command.id), undefined)
  assert.equal(await ledger.recorded(command.id), undefined)
}

test('issuer cashback cannot be posted before the linked purchase', async () => {
  const book = new Book()
  await offer(book.ledger)
  await rejectsAtomically(book.ledger, offset('early-credit', '2026-11-04', 5_99), /cashback.*precede.*purchase/i)
  await book.ledger.command(offset('same-day-credit', purchaseDay, 5_99))
  assert.equal(await book.balance('card'), -994_01)
  assert.equal((await book.ledger.document<Claim>(purchaseId))?.cashback, 5_99)
  await book.restorable()
})

test('a later cashback credit cannot fund an earlier clawback; legitimate earlier credits and same-day offsets work', async () => {
  const book = new Book()
  await offer(book.ledger)
  const ledger = book.ledger
  await ledger.command(offset('later-credit', '2026-12-02', 100_00))
  await rejectsAtomically(
    ledger,
    offset('unsupported-clawback', '2026-11-12', 50_00, true, 'bank'),
    /clawback.*cashback/i,
  )
  await ledger.command(offset('earlier-credit', '2026-11-12', 20_43, false, 'bank'))
  await ledger.command(offset('same-day-clawback', '2026-11-12', 20_43, true, 'bank'))
  assert.equal(await book.balance('card'), -900_00)
  assert.equal(await book.balance('bank'), 1_000_00)
  assert.equal((await book.plan(planId)).offsetNet, 100_00)
  assert.equal((await book.month('2026-11')).cashback, 0)
  assert.equal((await book.month('2026-12')).cashback, 100_00)
  await book.restorable()
})

test('a backdated clawback must leave enough credit for already posted later clawbacks across accounts', async () => {
  const book = new Book()
  await offer(book.ledger)
  const ledger = book.ledger
  await ledger.command(offset('initial-credit', '2026-11-08', 50_09, false, 'bank'))
  await ledger.command(offset('existing-clawback', '2026-11-10', 45_07, true))
  await ledger.command(offset('later-credit', '2026-11-20', 100_00))
  await rejectsAtomically(
    ledger,
    offset('would-overdraw-on-later-day', '2026-11-09', 5_03, true, 'bank'),
    /clawback.*cashback/i,
  )
  const allowed = offset('legitimate-late-clawback', '2026-11-09', 5_02, true, 'bank')
  await ledger.command(allowed)
  await ledger.command(allowed)
  assert.equal(await book.balance('bank'), 1_045_07)
  assert.equal(await book.balance('card'), -945_07)
  assert.equal((await book.plan(planId)).offsetNet, 100_00)
  assert.equal((await book.month('2026-11')).cashback, 100_00)
  assert.equal((await ledger.document<Claim>(purchaseId))?.cashback, 100_00)
  await book.restorable()
})

test('concurrent dated clawbacks cannot both spend the same received credit', async () => {
  const book = new Book()
  const ledger = book.ledger
  await offer(ledger)
  await ledger.command(offset('original-credit', '2026-11-08', 50_09, false, 'bank'))
  await ledger.command(offset('later-credit', '2026-12-02', 100_00))
  const revision = await book.adapter.revision()
  const competing = [
    offset('parallel-card', '2026-11-09', 30_05, true),
    offset('parallel-bank', '2026-11-09', 30_05, true, 'bank'),
  ]
  const results = await Promise.allSettled(competing.map((command) => ledger.command(command)))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const rejected = results.findIndex((result) => result.status === 'rejected')
  assert.equal(await ledger.entry(competing[rejected].id), undefined)
  assert.equal(await book.adapter.revision(), revision + 1)
  assert.equal((await book.plan(planId)).offsetNet, 120_04)
  assert.equal((await book.month('2026-11')).cashback, 20_04)
  await book.restorable()
})

test('a device clock behind the book neither refuses valid issuer cashback nor lets through an unfunded clawback', async () => {
  const book = new Book()
  await offer(book.ledger)
  await book.ledger.command(offset('later-credit', '2026-12-02', 50_09))
  const RealDate = Date
  const behind = new RealDate('2026-11-20T12:00:00').getTime()
  globalThis.Date = class extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      super(args.length ? args[0] : behind)
    }
    static override now = () => behind
  } as DateConstructor
  try {
    await book.ledger.command(offset('earlier-credit', '2026-11-12', 20_43, false, 'bank'))
    await rejectsAtomically(
      book.ledger,
      offset('unfunded-clawback', '2026-11-13', 20_44, true, 'bank'),
      /clawback.*cashback/i,
    )
    await book.ledger.command(offset('funded-clawback', '2026-11-13', 20_43, true, 'bank'))
  } finally {
    globalThis.Date = RealDate
  }
  assert.equal((await book.plan(planId)).offsetNet, 50_09)
  assert.equal((await book.ledger.document<Claim>(purchaseId))?.cashback, 50_09)
  assert.deepEqual([await book.balance('card'), await book.balance('bank')], [-949_91, 1_000_00])
  await book.restorable()
})

test('archive integrity rejects displayed issuer cashback that differs from the journal', async () => {
  const book = new Book()
  await offer(book.ledger)
  await book.ledger.command(offset('posted-credit', '2026-11-08', 50_09))
  await book.restorable()
  book.adapter.records.get('documents')!.set(planId, { ...(await book.plan(planId)), offsetNet: 50_10 })
  await assert.rejects(book.restorable(), /issuer cashback.*journal/i)
})

test('archive integrity rejects pre-purchase offsets even when the final totals agree', async () => {
  const book = new Book()
  await offer(book.ledger)
  const id = 'posted-credit'
  await book.ledger.command(offset(id, '2026-11-08', 50_09))
  const credit = await book.ledger.entry(id)
  book.adapter.records.get('entries')!.set(id, { ...credit, day: '2026-11-04' })
  await assert.rejects(book.restorable(), /issuer cashback precedes its purchase/i)
})

test('a private current-format archive replays and restores exact dated offsets through the indexed vault', async () => {
  const oldIndexedDB = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true, writable: true })
  const passphrase = 'synthetic offset chronology book'
  let adapter: Awaited<ReturnType<typeof createVault>> | undefined
  let restored: Awaited<ReturnType<typeof restoreVault>> | undefined
  try {
    adapter = await createVault(passphrase)
    const ledger = new Ledger(adapter)
    await offer(ledger)
    await ledger.command(offset('credit-month-two', '2026-12-02', 50_09))
    await ledger.command(offset('credit-month-one', '2026-11-08', 50_09, false, 'bank'))
    await ledger.command(offset('clawback-month-one', '2026-11-09', 36_42, true))
    await ledger.command({
      ...meta('synthetic-statement-preferences', '2026-12-04'),
      type: 'statement-preferences',
      preferences: defaultStatementPreferences,
    })
    const expected = await state(ledger)
    restored = await restoreVault(await adapter.backup(), passphrase, true)
    const reopened = new Ledger(restored)
    assert.deepEqual(await state(reopened), expected)
    assert.equal((await reopened.document<Account>('card'))?.balance, -986_33)
    assert.equal((await reopened.document<Account>('bank'))?.balance, 1_050_09)
    assert.equal((await reopened.document<Plan>(planId))?.offsetNet, 63_76)
    assert.equal((await reopened.month('2026-11'))?.cashback, 13_67)
    assert.equal((await reopened.month('2026-12'))?.cashback, 50_09)
    await rejectsAtomically(
      reopened,
      offset('invalid-after-restore', '2026-11-09', 13_68, true, 'bank'),
      /clawback.*cashback/i,
    )
  } finally {
    restored?.lock(false)
    adapter?.lock(false)
    if (oldIndexedDB) Object.defineProperty(globalThis, 'indexedDB', oldIndexedDB)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
