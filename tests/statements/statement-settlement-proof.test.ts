import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { validateIntegrity } from '../../src/data/integrity/integrity'
import type { RecordSource } from '../../src/data/integrity/integrity'
import type { Operation, Store } from '../../src/data/core/repository'
import { createVault, restoreVault } from '../../src/data/core/vault'
import { test } from 'node:test'
import { digest, Ledger } from '../../src/data/core/repository'
import { closingBalances } from '../../src/domain/cards/card-balance'
import { canonical, remainingBill } from '../../src/domain/core/math'
import type { Account, Entry, Statement } from '../../src/domain/core/model'
import { sourcePlacements } from '../../src/domain/statements/statement-attribution'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport } from '../../src/domain/statements/statement-import'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { bill, cardBook, pay, spend } from '../support/book'
import type { Book } from '../support/book'

const actionDay = '2026-12-24'
const november = { start: '2026-11-01', close: '2026-11-30', due: '2026-12-19' }
const december = { start: '2026-12-01', close: '2026-12-20', due: '2026-12-30' }
const closingAmount = 1_000_00
const paidAmount = 500_00
const paymentLabel = 'PAYMENT RECEIVED'
const paymentTime = '23:58'
const recordNovember = (book: Book, closingDayNextBill = false) =>
  book.run(bill(closingAmount, { ...november, closingDayNextBill }))
const purchase = (book: Book) =>
  book.run(spend(closingAmount, { day: '2026-11-10', time: '10:00', label: 'Fictional shop' }))
const closeDayPayment = (book: Book) =>
  book.run(pay(paidAmount, november.close, { beforeClose: true, time: paymentTime, label: paymentLabel }))
const session = async (book: Book, source: StatementImport, action: StatementSessionAction) =>
  book.run({
    type: 'statement-session',
    day: actionDay,
    importId: source.id,
    expectedRevision: await book.adapter.revision(),
    action,
  })

async function linkPrintedPayment(book: Book, payment: string, sameBill = false) {
  const cycle = sameBill ? november : december
  const sourceHash = (sameBill ? '00000001' : '00000002').padStart(64, 'd')
  const source: StatementImport = {
    type: 'statement-import',
    card: 'card',
    id: statementImportId(sourceHash),
    sourceHash,
    stagedOn: actionDay,
    reviewed: { defaultTime: '00:30' },
    data: {
      version: 1,
      issuer: 'scapia',
      currency: 'INR',
      period: { ...cycle, statementDate: cycle.due },
      pages: ['text'],
      issues: [],
      rows: [
        {
          id: 'row:1',
          day: sameBill ? november.close : december.start,
          time: sameBill ? paymentTime : '00:01',
          amount: paidAmount,
          description: paymentLabel,
          kind: 'payment',
          direction: 'credit',
          bucket: 'transactions',
          page: 1,
        },
      ],
      printed: {
        previousBalance: closingAmount,
        totalDebits: 0,
        totalCredits: paidAmount,
        totalDue: closingAmount - paidAmount,
        minimumDue: 0,
        financeCharges: 0,
      },
    },
  }
  await book.run({ type: 'statement-import', day: actionDay, staged: source })
  await session(book, source, {
    type: 'review',
    action: { type: 'link', entry: payment, as: 'payment', rows: [{ row: 'row:1' }] },
  })
  return source
}

async function assertBalances(book: Book, ledger: number, paid: number) {
  const statement = await book.bill()
  const card = await book.ledger.document<Account>('card')
  const { months } = await book.ledger.book()
  assert.equal(statement.total, closingAmount, 'The printed due is immutable.')
  assert.equal(statement.sameDayPayment, paid || undefined)
  assert.equal(statement.paid, paid)
  assert.equal(remainingBill(statement), closingAmount - paid)
  assert.equal(statement.ledger, ledger, 'The saved closing balance must not count evidence twice.')
  assert.equal((await statementBillProof(book.ledger, statement)).closing, ledger, 'The statement proof agrees.')
  assert.equal(
    (await closingBalances(book.ledger, months, card, [statement])).bill,
    ledger,
    'The live closing check agrees.',
  )
}

async function assertMovement(ledger: Ledger, payment: string, placementClose?: string) {
  const entry = await ledger.entry(payment)
  assert.equal(entry?.day, november.close)
  assert.equal(entry?.time, paymentTime)
  assert.deepEqual(entry?.legs, [
    { account: 'card', delta: paidAmount },
    { account: 'bank', delta: -paidAmount },
  ])
  const { placement } = await sourcePlacements(ledger, 'card')
  assert.equal(placement.get(payment)?.close, placementClose)
  const movements = await ledger.movements('card', november.start, december.close)
  assert.deepEqual(movements.map((movement) => movement.kind).sort(), ['card-payment', 'purchase'])
}

test('A later verified PDF fixes closing ownership while Activity changes settlement in both directions', async () => {
  const book = await cardBook()
  await purchase(book)
  const payment = await closeDayPayment(book)
  await linkPrintedPayment(book, payment)
  // This bill did not exist at import time, so settlement is a later Activity action.
  await recordNovember(book)

  await assertBalances(book, -closingAmount, 0)
  await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
  await assertBalances(book, -closingAmount, paidAmount)
  assert.deepEqual((await book.ledger.entry(payment))?.statementAllocations, [{ id: 'bill', amount: paidAmount }])
  await assertMovement(book.ledger, payment, december.close)
  await book.restorable()

  await book.run({ type: 'bill-link', day: actionDay, entry: payment })
  await assertBalances(book, -closingAmount, 0)
  assert.equal((await book.ledger.entry(payment))?.statementAllocations, undefined)
  await assertMovement(book.ledger, payment, december.close)
  await book.restorable()
})

test('A verified same-cycle payment stays inside closing evidence even with next-bill day inference', async () => {
  const book = await cardBook()
  await purchase(book)
  const payment = await closeDayPayment(book)
  await linkPrintedPayment(book, payment, true)
  await recordNovember(book, true)

  await assertBalances(book, -paidAmount, 0)
  await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
  await assertBalances(book, -paidAmount, paidAmount)
  await book.run({ type: 'bill-link', day: actionDay, entry: payment })
  await assertBalances(book, -paidAmount, 0)
  await assertMovement(book.ledger, payment, november.close)
  await book.restorable()
})

for (const nextBill of [false, true]) {
  test(`Without a source pin, Activity allocation keeps the closing-day rule (${nextBill ? 'next' : 'current'} bill)`, async () => {
    const book = await cardBook()
    await purchase(book)
    const payment = await closeDayPayment(book)
    await recordNovember(book, nextBill)

    const unallocated = nextBill ? -closingAmount : -paidAmount
    await assertBalances(book, unallocated, 0)
    await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
    await assertBalances(book, -closingAmount, paidAmount)
    await book.run({ type: 'bill-link', day: actionDay, entry: payment })
    await assertBalances(book, unallocated, 0)
    await assertMovement(book.ledger, payment)
    await book.restorable()
  })
}

for (const clearFirst of [false, true]) {
  test(`Whole-import Undo restores source-owned settlement ${clearFirst ? 'after Clear' : 'with its source pin intact'}`, async () => {
    const book = await cardBook()
    await purchase(book)
    // Record first: the later book movement was not part of the saved close.
    await recordNovember(book)
    const payment = await closeDayPayment(book)
    const original = await book.bill()
    const originalProof = await statementBillProof(book.ledger, original)
    const source = await linkPrintedPayment(book, payment)
    await assertBalances(book, -closingAmount, paidAmount)

    if (clearFirst) {
      await session(book, source, { type: 'review', action: { type: 'clear', row: 'row:1' } })
      await assertMovement(book.ledger, payment)
      await assertBalances(book, -closingAmount, paidAmount)
    }
    await book.restorable()

    await session(book, source, { type: 'undo' })
    assert.deepEqual(await book.bill(), original, 'Undo restores the exact saved settlement and closing snapshot.')
    assert.deepEqual(await statementBillProof(book.ledger, await book.bill()), originalProof)
    await assertMovement(book.ledger, payment)
    await book.restorable()
  })
}

test('An unpinned payment entered after the recorded closing snapshot must not change it', async () => {
  const book = await cardBook()
  await purchase(book)
  await recordNovember(book)
  const payment = await closeDayPayment(book)
  const laterPurchase = 120_03
  await book.run(spend(laterPurchase, { day: '2026-11-28', time: '11:30', label: 'Independently entered late charge' }))
  const initial = await book.bill()
  assert.equal(initial.ledger, -closingAmount)
  assert.equal((await statementBillProof(book.ledger, initial)).closing, -closingAmount + paidAmount - laterPurchase)

  await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
  const settled = await book.bill()
  assert.equal(settled.paid, paidAmount)
  assert.equal(
    settled.ledger,
    initial.ledger,
    'Neither the new payment nor a different late charge was in the saved snapshot.',
  )
  assert.equal((await statementBillProof(book.ledger, settled)).closing, -closingAmount - laterPurchase)
  await book.run({ type: 'bill-link', day: actionDay, entry: payment })
  assert.deepEqual(await book.bill(), initial)
  assert.equal(await book.balance('card'), -closingAmount + paidAmount - laterPurchase)

  // Recording again deliberately refreshes the snapshot. Only then can a
  // later explicit change remove a payment already counted in that snapshot.
  await recordNovember(book)
  assert.equal((await book.bill()).ledger, -closingAmount + paidAmount - laterPurchase)
  await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
  const refreshed = await book.bill()
  assert.equal(refreshed.ledger, -closingAmount - laterPurchase)
  assert.equal(refreshed.total, closingAmount)
  assert.equal(refreshed.paid, paidAmount)
  assert.equal((await statementBillProof(book.ledger, refreshed)).closing, refreshed.ledger)
  await book.restorable()
})

for (const recordBeforePin of [true, false]) {
  test(`Clearing a later source keeps the saved side ${recordBeforePin ? 'recorded before the pin' : 'recorded with the pin'}`, async () => {
    const book = await cardBook()
    await purchase(book)
    const payment = await closeDayPayment(book)
    if (recordBeforePin) await recordNovember(book)
    const source = await linkPrintedPayment(book, payment)
    if (!recordBeforePin) {
      await recordNovember(book)
      await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
    }
    const pinned = await book.bill()
    assert.equal(pinned.ledger, recordBeforePin ? -closingAmount + paidAmount : -closingAmount)
    assert.equal(pinned.paid, paidAmount)
    assert.deepEqual(pinned.closingPayments, [{ entry: payment, counted: recordBeforePin }])
    await session(book, source, { type: 'review', action: { type: 'clear', row: 'row:1' } })
    assert.deepEqual(await book.bill(), pinned, 'Clearing source ownership does not clear the independent settlement.')
    assert.equal((await statementBillProof(book.ledger, pinned)).closing, -closingAmount)
    await assertMovement(book.ledger, payment)

    await book.run({ type: 'bill-link', day: actionDay, entry: payment })
    await assertBalances(book, -closingAmount + paidAmount, 0)
    const unallocated = await book.bill()
    assert.deepEqual(unallocated.closingPayments, [{ entry: payment, counted: true }])
    await book.run({ type: 'bill-link', day: actionDay, entry: payment })
    assert.deepEqual(await book.bill(), unallocated)
    await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
    await assertBalances(book, -closingAmount, paidAmount)
    await book.run({ type: 'bill-link', day: actionDay, entry: payment })
    assert.deepEqual(await book.bill(), unallocated)
    await assertMovement(book.ledger, payment)
    await book.restorable()

    if (recordBeforePin) {
      const phrase = 'synthetic statement snapshot backup test'
      Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true, writable: true })
      const vault = await createVault(phrase)
      let restored: Awaited<ReturnType<typeof createVault>> | undefined
      try {
        const ledger = new Ledger(vault)
        const ops = [...book.adapter.records.get('operations')!.values()] as Operation[]
        for (const op of ops.filter((op) => !op.parent).sort((a, b) => a.revision! - b.revision!))
          await ledger.command(op.command!)
        restored = await restoreVault(await vault.backup(), phrase, true)
        const restoredLedger = new Ledger(restored)
        assert.equal(canonical(await restoredLedger.document<Statement>('bill')), canonical(unallocated))
        await assertMovement(restoredLedger, payment)
      } finally {
        vault.lock(false)
        restored?.lock(false)
      }
    }
  })
}

test('A compensated payment was not part of the recorded active close and restoration never backfills it', async () => {
  const book = await cardBook()
  await purchase(book)
  const payment = await closeDayPayment(book)
  await book.run({ type: 'delete', day: actionDay, entry: payment })
  await recordNovember(book)
  const bill = await book.bill()
  assert.deepEqual(bill.closingPayments, [])
  assert.equal(bill.ledger, -closingAmount)
  const restored = await book.run({ type: 'restore', day: actionDay, entry: payment })
  await book.run({ type: 'bill-link', day: actionDay, entry: restored + ':restored', statement: 'bill' })
  await assertBalances(book, -closingAmount, paidAmount)
  assert.deepEqual((await book.bill()).closingPayments, [])
  await book.run({ type: 'bill-link', day: actionDay, entry: restored + ':restored' })
  assert.deepEqual(await book.bill(), bill)
  await book.restorable()
})

function archiveWithBill(book: Book, changed?: Statement): RecordSource {
  const original = book.adapter.source()
  return {
    ...original,
    async *scan<T>(store: Store) {
      for await (const row of original.scan<T>(store)) {
        if (store === 'documents' && (row.value as Statement)?.id === 'bill') {
          if (changed) yield { ...row, value: changed as T }
        } else yield row
      }
    },
  }
}

test('A manual-only archive cannot bypass closing replay with empty or inaccurate saved membership', async () => {
  const book = await cardBook()
  await purchase(book)
  const payment = await closeDayPayment(book)
  await recordNovember(book)
  const initial = await book.bill()
  const later = await closeDayPayment(book)
  await book.restorable()
  const invalid: Statement[] = [
    { ...initial, closingPayments: [] },
    { ...initial, closingPayments: [{ entry: payment, counted: false }], ledger: -closingAmount },
    { ...initial, closingPayments: [{ entry: later, counted: true }] },
    { ...initial, ledger: initial.ledger - 1 },
    { ...initial, total: initial.total + 1 },
    { ...initial, minimum: 7_00 },
    { ...initial, start: '2026-11-02' },
    { ...initial, due: '2026-12-20' },
    { ...initial, name: 'Changed printed bill' },
    { ...initial, closingDayNextBill: true },
    { ...initial, rounding: true },
    { ...initial, withdrawn: actionDay },
  ]
  for (const changed of invalid)
    await assert.rejects(
      validateIntegrity(archiveWithBill(book, changed)),
      /saved closing-payment snapshot|membership must refer|printed total or recorded cycle/i,
    )
})

for (const closeDay of [false, true]) {
  test(`A manual-only bill with ${closeDay ? 'only a late-entered closing-day' : 'no closing-day'} payment must have an audited saved close`, async () => {
    const book = await cardBook()
    await purchase(book)
    await book.run(bill(closingAmount, { ...november, minimum: 100_00 }))
    const recording = await book.bill()
    const payment = closeDay ? await closeDayPayment(book) : await book.run(pay(paidAmount, december.start))
    if (closeDay) await book.run({ type: 'bill-link', day: actionDay, entry: payment, statement: 'bill' })
    const after = await book.bill()
    assert.equal(after.ledger, -closingAmount)
    assert.equal(after.paid, paidAmount)
    assert.deepEqual(after.closingPayments, [])
    assert.equal(after.recordedBy, recording.recordedBy)
    await book.restorable()
    for (const changed of [
      { ...after, ledger: -closingAmount - paidAmount },
      { ...after, minimum: 700_00 },
      { ...after, closingDayNextBill: !after.closingDayNextBill },
    ]) {
      await assert.rejects(
        validateIntegrity(archiveWithBill(book, changed)),
        /saved closing-payment snapshot|printed total or recorded cycle/i,
      )
    }
  })
}

test('The recorded rule is inherited from the first recording even after card rename and explicit bill edit', async () => {
  const book = await cardBook()
  const card = (await book.ledger.document<Account>('card'))!
  await book.run({ type: 'account', account: { ...card, name: 'HDFC fictional card' }, opening: 0 })
  await purchase(book)
  await book.run(bill(closingAmount, { ...november, minimum: 100_00 }))
  const before = await book.bill()
  assert.equal(before.closingDayNextBill, true)
  await book.run({ type: 'account', account: { ...card, name: 'New name', closingDayNextBill: false }, opening: 0 })
  await book.run(bill(closingAmount, { ...november, due: '2026-12-22', minimum: 90_00, closingDayNextBill: false }))
  const after = await book.bill()
  assert.equal(after.closingDayNextBill, true)
  assert.notEqual(after.recordedBy, before.recordedBy)
  assert.equal(after.minimum, 90_00)
  assert.equal(after.due, '2026-12-22')
  await book.restorable()
  await assert.rejects(
    validateIntegrity(archiveWithBill(book, { ...after, closingDayNextBill: false })),
    /saved closing-payment snapshot/i,
  )
  await assert.rejects(
    validateIntegrity(archiveWithBill(book, { ...after, ledger: after.ledger - 1 })),
    /saved closing-payment snapshot/i,
  )
  await assert.rejects(validateIntegrity(archiveWithBill(book)), /saved closing-payment snapshot/i)
  await book.run({ type: 'statement-withdraw', day: actionDay, statement: 'bill' })
  const withdrawn = await book.bill()
  assert.equal(withdrawn.withdrawn, actionDay)
  assert.equal(withdrawn.recordedBy, after.recordedBy)
  await book.restorable()
})

test('a repayment that contradicts how it was recorded is refused, even when every total agrees', async () => {
  const stored = <T>(book: Book, store: Store, id: string) => book.adapter.records.get(store)!.get(id) as T
  const refused = (book: Book, reason = /audited state/) => assert.rejects(book.restorable(), reason)

  // Paid before the close, so the printed total already includes it.
  const early = await cardBook()
  await purchase(early)
  await recordNovember(early)
  const payment = await closeDayPayment(early)
  await early.restorable()
  assert.equal(remainingBill(await early.bill()), closingAmount)
  stored<Entry>(early, 'entries', payment).statementAllocations = [{ id: 'bill', amount: paidAmount }]
  Object.assign(stored<Statement>(early, 'documents', 'bill'), { paid: paidAmount, sameDayPayment: paidAmount })
  await refused(early)

  // Only the principal of a direct instalment reaches the bill: ₹500 of ₹600.
  const tooMuch = /Invalid linked bill payment/
  for (const [amount, reason] of [[499_99], [500_01, tooMuch], [600_00, tooMuch]] as const) {
    const direct = await cardBook()
    await purchase(direct)
    await recordNovember(direct)
    const row = { id: 'one', due: november.close, principal: 500_00, interest: 80_00, fee: 20_00 }
    await direct.run({
      type: 'plan',
      day: '2026-11-28',
      plan: {
        type: 'plan',
        id: 'direct',
        name: 'Direct repayment',
        debt: 'card',
        certainty: 'exact',
        noCost: false,
        subsidy: 0,
        installments: [{ ...row, paidPrincipal: 0, paidInterest: 0, paidFee: 0 }],
      },
    })
    const paid = await direct.run({
      type: 'emi-payment',
      day: december.start,
      plan: 'direct',
      installment: 'one',
      statement: 'bill',
      funding: [{ account: 'bank', amount: 600_00 }],
    })
    assert.equal((await direct.ledger.entry(paid))!.statementAllocations![0].amount, 500_00)
    await direct.restorable()
    stored<Entry>(direct, 'entries', paid).statementAllocations![0].amount = amount
    await refused(direct, reason)
  }

  // Two credits that swap what each of them took off the same bill.
  const credits = await cardBook()
  await purchase(credits)
  await recordNovember(credits)
  for (const [id, amount] of [['first', 100_00], ['second', 200_00]] as const) {
    await credits.run({ id, type: 'cashback', day: december.start, account: 'card', amount: 300_00 })
    await credits.run({ type: 'bill-link', day: actionDay, entry: id, statement: 'bill', amount })
  }
  await credits.restorable()
  stored<Entry>(credits, 'entries', 'first').statementCredit!.amount = 200_00
  stored<Entry>(credits, 'entries', 'second').statementCredit!.amount = 100_00
  await refused(credits)

  // The journal took the money from the bank, but the saved command names the cash.
  const funded = await cardBook()
  await funded.account('cash', 'cash', closingAmount)
  await purchase(funded)
  await recordNovember(funded)
  const repaid = await funded.run(pay(paidAmount, december.start))
  await funded.restorable()
  const operation = stored<Operation>(funded, 'operations', repaid)
  const command = { ...operation.command!, funding: [{ account: 'cash', amount: paidAmount }] }
  Object.assign(operation, { command, fingerprint: await digest(new TextEncoder().encode(canonical({ cmd: command }))) })
  await refused(funded)
})

test('a saved command that names another account is refused, with or without a recorded bill', async () => {
  const day = '2026-12-12'
  const commands: Record<string, Record<string, unknown>> = {
    'card payment': pay(250_00, day, { funding: [{ account: 'second', amount: 250_00 }] }),
    purchase: spend(250_00, { day, funding: [{ account: 'second', amount: 250_00 }] }),
    income: { type: 'income', day, account: 'second', amount: 250_00 },
    transfer: { type: 'transfer', day, from: 'second', to: 'third', amount: 250_00 },
    refund: { type: 'refund', day, account: 'second', purchase: 'food', amount: 250_00 },
  }
  for (const [name, command] of Object.entries(commands))
    for (const billed of [false, true]) {
      const book = await cardBook()
      await book.account('second', 'bank', 10_000_00)
      await book.account('third', 'bank', 10_000_00)
      await book.run({ id: 'food', ...spend(1_000_00) })
      if (billed) await book.run(bill(1_000_00))
      const id = await book.run({ ...command, id: 'subject' })
      await book.restorable()
      // The journal and every balance agree that the second bank was used. Only the command names the first.
      const operations = book.adapter.records.get('operations') as Map<string, Operation>
      const saved = operations.get(id)!
      const cmd = JSON.parse(JSON.stringify(saved.command).replaceAll('"second"', '"bank"')) as Operation['command']
      const fingerprint = await digest(new TextEncoder().encode(canonical({ cmd, attachment: saved.attachmentHash })))
      operations.set(id, { ...saved, command: cmd, fingerprint })
      await assert.rejects(book.restorable(), /statement posting differs from its audited state/, name + ' ' + billed)
    }
})
