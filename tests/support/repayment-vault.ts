import { readFile } from 'node:fs/promises'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import type { Installment } from '../../src/domain/model'
import { Ledger, stores, type Store } from '../../src/data/repository'
import { createVault, database, request, transaction } from '../../src/data/vault'

interface StoredRow { pk: string; data: string }
interface InstalledVault {
  version: number
  phrase: string
  state: { generation: string; revision: number; header: unknown; repaymentProjection?: number }
  rows: Record<Store, StoredRow[]>
}
export async function legacyRepaymentVault(): Promise<InstalledVault> {
  return JSON.parse(await readFile(new URL('../fixtures/v1-repayment-vault.json', import.meta.url), 'utf8'))
}

async function seedPayments(book: Ledger) {
  for (const suffix of ['after', 'close'] as const) {
    const bank = 'bank-' + suffix, card = 'card-' + suffix, plan = 'plan-' + suffix, bill = 'bill-' + suffix
    const afterClose = suffix === 'after'
    const cardName = afterClose ? 'Fictional After-close' : 'Fictional Closing-day'
    const start = { day: '2026-10-31', label: 'Fictional opening' }
    await book.command({ ...start, type: 'account', id: 'open-' + bank, opening: 3000_00,
      account: { type: 'account', kind: 'bank', id: bank, name: 'Fictional Bank ' + suffix, balance: 0 } })
    await book.command({ ...start, type: 'account', id: 'open-' + card, opening: 0,
      account: { type: 'account', kind: 'card', id: card, name: cardName, balance: 0, limit: 5000_00 } })
    await book.command({ type: 'purchase', id: 'purchase-' + suffix, day: '2026-11-05', time: '12:00',
      label: 'FICTIONAL OFFICE SUPPLIES', category: 'shopping', funding: [{ account: card, amount: 1000_00 }], shares: [] })
    const statement = { id: bill, name: 'Fictional November bill', card, start: '2026-11-01', close: '2026-11-30',
      due: '2026-12-14', total: 1000_00, minimum: 550_00, rounding: false }
    await book.command({ type: 'statement', id: 'record-' + bill, day: '2026-11-30', label: 'Fictional printed bill', statement })
    const installment = (id: string, due: string, principal: number, interest: number, fee: number): Installment =>
      ({ id, due, principal, interest, fee, paidPrincipal: 0, paidInterest: 0, paidFee: 0 })
    await book.command({ type: 'plan', id: 'record-' + plan, day: '2026-11-28', label: 'Fictional direct EMI',
      plan: { type: 'plan', id: plan, name: 'Fictional direct EMI', debt: card, certainty: 'exact', noCost: false, subsidy: 0,
        installments: [installment('principal', '2026-11-30', 500_00, 80_00, 20_00), installment('fees', '2026-12-02', 100_00, 10_00, 20_00)] } })
    await book.command({ type: 'emi-payment', id: 'pay-' + suffix, day: afterClose ? '2026-12-01' : '2026-11-30',
      label: 'FICTIONAL DIRECT EMI PRINCIPAL AND COST', plan, installment: 'principal', statement: bill,
      funding: [{ account: bank, amount: 600_00 }] })
    if (!afterClose) {
      await book.command({ type: 'emi-payment', id: 'pay-fee', day: '2026-12-02', label: 'FICTIONAL DIRECT EMI FEE ONLY',
        plan, installment: 'fees', funding: [{ account: bank, amount: 30_00 }] })
      await book.command({ type: 'statement', id: 'check-' + bill, day: '2026-12-03', label: 'Recheck fictional printed bill', statement })
    }
  }
}

/** Seed with the live writer, then copy its synthetic encrypted rows into the
 * browser fixture without using restore. The test exercises offline reopen. */
export async function currentRepaymentVault(): Promise<InstalledVault> {
  const descriptors = Object.fromEntries(['indexedDB', 'IDBKeyRange'].map((name) =>
    [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, writable: true, value: new IDBFactory() })
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, writable: true, value: IDBKeyRange })
  const phrase = 'synthetic current-format repayment fixture'
  try {
    const adapter = await createVault(phrase)
    try {
      await seedPayments(new Ledger(adapter))
      const db = await database()
      try {
        const tx = db.transaction(['meta', ...stores]), done = transaction(tx)
        const [state, ...rows] = await Promise.all([
          request(tx.objectStore('meta').get('active')),
          ...stores.map((store) => request(tx.objectStore(store).getAll())),
        ])
        await done
        return { version: db.version, phrase, state, rows: Object.fromEntries(stores.map((store, index) => [store,
          rows[index].map((row) => ({ ...row, data: Buffer.from(row.data).toString('base64') })),
        ])) as InstalledVault['rows'] }
      } finally { db.close() }
    } finally { adapter.lock(false) }
  } finally {
    for (const [name, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}

/** This function is also serialized into the Playwright page. */
export async function installRepaymentVault(snapshot: InstalledVault) {
  const open = indexedDB.open('spendfolio-money-book', snapshot.version)
  open.onupgradeneeded = () => {
    const db = open.result
    db.createObjectStore('meta')
    for (const store of Object.keys(snapshot.rows)) {
      const table = db.createObjectStore(store, { keyPath: 'pk' })
      if (store === 'documents' || store === 'entries') {
        table.createIndex('bucket', ['g', 'b', 'o'])
        table.createIndex('lookup', 'x', { multiEntry: true })
      }
    }
  }
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    const tx = db.transaction(['meta', ...Object.keys(snapshot.rows)], 'readwrite')
    tx.objectStore('meta').put(snapshot.state, 'active')
    for (const [store, rows] of Object.entries(snapshot.rows)) for (const row of rows) {
      const bytes = Uint8Array.from(atob(row.data), (byte) => byte.charCodeAt(0))
      tx.objectStore(store).add({ ...row, data: bytes.buffer })
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
