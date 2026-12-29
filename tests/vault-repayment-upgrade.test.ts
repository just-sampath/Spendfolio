import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, Statement } from '../src/domain/model'
import { remainingBill, remainingMinimum } from '../src/domain/math'
import { Ledger } from '../src/data/repository'
import { DATABASE, request, restoreVault, transaction, unlockVault } from '../src/data/vault'
import type { VaultAdapter } from '../src/data/vault'
import { installV1RepaymentVault, v1RepaymentVault } from './support/v1-repayment-vault'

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

test('installed V1 upgrades once in place even with concurrent unlocks, and remains correct after new payments and encrypted restore',async()=>{
  const fixture=await v1RepaymentVault()
  assert.equal(fixture.release,'cb0498794823b5807dbe160010778f99d99439da')
  await installV1RepaymentVault(fixture)
  const original=await raw()
  assert.equal(original.version,2)
  const oldTab=await request(indexedDB.open(DATABASE,2))
  let closedOldTab=false
  oldTab.onversionchange=()=>{closedOldTab=true;oldTab.close()}
  let a:VaultAdapter|undefined,b:VaultAdapter|undefined,c:VaultAdapter|undefined
  try{
    await assert.rejects(unlockVault('wrong synthetic passphrase'),/incorrect/)
    assert.ok(closedOldTab)
    await assert.rejects(request(indexedDB.open(DATABASE,2)),{name:'VersionError'})
    const notYet=await raw()
    assert.equal(notYet.active.repaymentProjection,undefined)
    assert.deepEqual([notYet.documents,notYet.months],[original.documents,original.months])
    // fake-indexeddb has no navigator.locks; exercise the IndexedDB CAS.
    const put=IDBObjectStore.prototype.put
    const writes={documents:0,months:0,repair:0}
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='documents')writes.documents++
      if(this.name==='months')writes.months++
      if(this.name==='meta'&&key==='active'&&value.repaymentProjection)writes.repair++
      return put.call(this,value,key)
    }
    try{[a,b]=await Promise.all([unlockVault(fixture.phrase),unlockVault(fixture.phrase)])}
    finally{IDBObjectStore.prototype.put=put}
    assert.deepEqual(writes,{documents:2,months:2,repair:1})
    assert.equal(a.generation,fixture.state.generation)
    assert.equal(b.generation,a.generation)
    assert.equal(await a.revision(),fixture.state.revision)
    const after=await raw()
    assert.equal(after.version,3)
    assert.equal(after.active.repaymentProjection,1)
    assert.deepEqual([after.entries,after.operations],[original.entries,original.operations])
    await figures(new Ledger(a),'after');await figures(new Ledger(b),'close')
    a.lock(false);b.lock(false)
    a=await unlockVault(fixture.phrase)
    assert.deepEqual(await raw(),after)
    const book=new Ledger(a)
    await figures(book,'after');await figures(book,'close')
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
  }finally{oldTab.close();a?.lock(false);b?.lock(false);c?.lock(false)}
})

test('a projection write failure leaves every encrypted original row and its marker untouched; the next unlock retries',async()=>{
  const fixture=await v1RepaymentVault()
  await installV1RepaymentVault(fixture)
  const original=await raw(),put=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(value,key){
    if(this.name==='meta'&&key==='active'&&value.repaymentProjection)throw new DOMException('Synthetic storage failure','QuotaExceededError')
    return put.call(this,value,key)
  }
  try{await assert.rejects(unlockVault(fixture.phrase),{name:'QuotaExceededError'})}
  finally{IDBObjectStore.prototype.put=put}
  const failed=await raw()
  assert.equal(failed.version,3)
  assert.deepEqual({...failed,version:original.version},original)
  const recovered=await unlockVault(fixture.phrase)
  try{
    await figures(new Ledger(recovered),'close')
    const next=await raw()
    assert.deepEqual([next.entries,next.operations],[original.entries,original.operations])
  }finally{recovered.lock(false)}
})
