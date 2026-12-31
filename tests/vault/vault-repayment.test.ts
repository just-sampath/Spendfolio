import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, Statement } from '../../src/domain/core/model'
import { remainingBill, remainingMinimum } from '../../src/domain/core/math'
import { Ledger } from '../../src/data/core/repository'
import { DATABASE, request, restoreVault, transaction, unlockVault } from '../../src/data/core/vault'
import type { VaultAdapter } from '../../src/data/core/vault'
import { currentRepaymentVault, installRepaymentVault, legacyRepaymentVault } from '../support/repayment-vault'

beforeEach(()=>{Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})})
async function raw(){
  const db=await request(indexedDB.open(DATABASE))
  try{
    const tx=db.transaction(['meta','documents','entries','months','operations']),done=transaction(tx)
    const [active,documents,entries,months,operations]=await Promise.all([
      request(tx.objectStore('meta').get('active')),request(tx.objectStore('documents').getAll()),
      request(tx.objectStore('entries').getAll()),request(tx.objectStore('months').getAll()),request(tx.objectStore('operations').getAll()),
    ])
    await done
    return {version:db.version,active,documents,entries,months,operations}
  }finally{db.close()}
}
async function figures(book:Ledger,side:'after'|'close',extra=0){
  const bill=(await book.document<Statement>('bill-'+side))!
  assert.deepEqual([bill.total,bill.minimum,bill.paid,remainingBill(bill),remainingMinimum(bill),bill.ledger,bill.sameDayPayment],
    [1000_00,550_00,500_00+extra,500_00-extra,50_00-extra,-1000_00,side==='close'?500_00:undefined])
  assert.equal((await book.document<Account>('card-'+side))?.balance,-500_00+extra)
  assert.equal((await book.document<Account>('bank-'+side))?.balance,(side==='close'?2370_00:2400_00)-extra)
  const month=side==='close'?'2026-11':'2026-12',day=side==='close'?'2026-11-30':'2026-12-01'
  assert.equal((await book.month(month))?.cardPayments?.['card-'+side][day],500_00)
  if(side==='close') assert.equal((await book.month('2026-12'))?.cardPayments?.['card-close']['2026-12-02'],0)
}

test('current repayment vault keeps its exact revision and encrypted rows across reopen and restore',async()=>{
  const fixture=await currentRepaymentVault()
  await installRepaymentVault(fixture)
  const original=await raw()
  assert.equal(original.version,3)
  assert.equal(original.active.repaymentProjection,1)
  await assert.rejects(unlockVault('wrong synthetic passphrase'),/incorrect/)
  assert.deepEqual(await raw(),original)
  let a:VaultAdapter|undefined,b:VaultAdapter|undefined,c:VaultAdapter|undefined
  try{
    [a,b]=await Promise.all([unlockVault(fixture.phrase),unlockVault(fixture.phrase)])
    assert.equal(a.generation,fixture.state.generation)
    assert.equal(b.generation,a.generation)
    assert.equal(await a.revision(),fixture.state.revision)
    assert.deepEqual(await raw(),original)
    await figures(new Ledger(a),'after');await figures(new Ledger(b),'close')
    b.lock(false)
    const book=new Ledger(a)
    await book.command({type:'card-payment',id:'small-later-payment',day:'2026-12-04',label:'Fictional later payment',
      card:'card-close',statement:'bill-close',funding:[{account:'bank-close',amount:10_00}]})
    await figures(book,'close',10_00)
    const originalPayment=await book.recorded('pay-close')
    const archived=await a.backup(),rev=await a.revision()
    c=await restoreVault(archived,fixture.phrase,true)
    const restored=new Ledger(c)
    assert.equal(await c.revision(),rev)
    await figures(restored,'after');await figures(restored,'close',10_00)
    assert.equal((await restored.entry('pay-close'))?.spend,100_00)
    assert.equal((await restored.entry('pay-fee'))?.spend,30_00)
    assert.deepEqual(await restored.recorded('pay-close'),originalPayment)
  }finally{a?.lock(false);b?.lock(false);c?.lock(false)}
})

test('obsolete installed repayment vault is refused without changing its version, metadata or encrypted rows',async()=>{
  const fixture=await legacyRepaymentVault()
  await installRepaymentVault(fixture)
  const original=await raw()
  assert.equal(original.version,2)
  await assert.rejects(unlockVault(fixture.phrase),/cannot open that Spendfolio vault format/)
  assert.deepEqual(await raw(),original)
})
