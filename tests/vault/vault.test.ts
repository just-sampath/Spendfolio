import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, Command } from '../../src/domain/core/model'
import { Ledger } from '../../src/data/core/repository'
import { createVault, database, request, restoreVault, unlockVault, vaultExists } from '../../src/data/core/vault'

const phrase='a passphrase with a quiet river'
let seq=0
const meta=(label:string)=>({id:'vault-'+ ++seq,label,day:'2026-12-22'})
beforeEach(()=>{Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})})
async function book(){
  const adapter=await createVault(phrase), ledger=new Ledger(adapter)
  await ledger.command({...meta('Everyday'),type:'account',opening:2000_00,account:{type:'account',id:'main',balance:0,name:'Everyday',kind:'bank'}})
  return {adapter,ledger}
}
const expense=(label='Secret Expense'):Extract<Command,{type:'purchase'}>=>({...meta(label),type:'purchase',funding:[{account:'main',amount:103_09}],shares:[],category:'food'})

test('binary financial records with no human names; explicit lock and passphrase verification',async()=>{
  const {adapter,ledger}=await book()
  await ledger.command(expense())
  const db=await database()
  const raw=await request(db.transaction('entries').objectStore('entries').getAll())
  assert.equal(raw.length,2)
  assert.ok(raw[1].data instanceof ArrayBuffer)
  assert.ok(!JSON.stringify(raw).includes('Secret Expense'));assert.ok(!JSON.stringify(raw).includes('2026-12'))
  db.close();adapter.lock(false)
  await assert.rejects(ledger.accounts(),/Unlock/)
  await assert.rejects(unlockVault(phrase+'?'),/incorrect/)
  const same=await unlockVault(phrase)
  assert.equal((await new Ledger(same).document<Account>('main'))?.balance,1896_91)
  same.lock(false)
})
test('cross-connection concurrent commits plus a duplicate retry keep exact rollups',async()=>{
  const {adapter,ledger}=await book(), second=await unlockVault(phrase),other=new Ledger(second)
  const changes=Array.from({length:8},(_,i)=>expense('Parallel '+i))
  await Promise.all(changes.map((c,i)=>(i%2?ledger:other).command(c)))
  await Promise.all([ledger.command(changes[0]),other.command(changes[0])])
  assert.equal((await ledger.document<Account>('main'))?.balance,2000_00-8*103_09)
  assert.equal((await other.month('2026-12'))?.spend,8*103_09)
  const lockReceived=new Promise<void>(r=>second.subscribe(locked=>{if(locked)r()}))
  adapter.lock();await lockReceived
  await assert.rejects(other.accounts(),/Unlock/)
})
test('quota exception rolls back account/contact, journal, rollup and retry marker',async()=>{
  const {adapter,ledger}=await book();const c=expense()
  const original=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(...args:Parameters<typeof original>){
    if(this.name==='entries')throw new DOMException('Test quota','QuotaExceededError')
    return original.apply(this,args)
  }
  try{await assert.rejects(ledger.command(c),{name:'QuotaExceededError'})}
  finally{IDBObjectStore.prototype.put=original}
  assert.equal((await ledger.document<Account>('main'))?.balance,2000_00)
  assert.equal(await ledger.entry(c.id),undefined)
  assert.equal((await ledger.month('2026-12'))?.spend,0)
  await ledger.command(c);assert.equal((await ledger.month('2026-12'))?.spend,103_09)
  adapter.lock(false)
})
test('authenticated backup restores receipts and operations; tampering/truncation cannot replace active vault',async()=>{
  const {adapter,ledger}=await book(), c={...expense(),receipt:'receipt-test'}
  const attachment={id:'receipt-test',name:'Synthetic receipt.pdf',mime:'application/pdf',bytes:new TextEncoder().encode('%PDF-1.4 sample')}
  await ledger.command(c,attachment)
  const backup=await adapter.backup();const text=await backup.text()
  assert.equal(text.includes('Secret Expense'),false);assert.equal(text.includes('Synthetic receipt'),false)
  const parts=text.split('\n')
  const corrupt=[...parts];corrupt[1]=(corrupt[1][0]==='A'?'B':'A')+corrupt[1].slice(1)
  await assert.rejects(restoreVault(new Blob([corrupt.join('\n')]),phrase,true),/authentication/)
  await assert.rejects(restoreVault(new Blob([parts.slice(0,-2).join('\n')+'\n']),phrase,true),/final seal/)
  await assert.rejects(restoreVault(backup,phrase,false),/explicitly replaced/)
  assert.equal(await vaultExists(),true)
  assert.equal((await ledger.document<Account>('main'))?.balance,1896_91)
  const fresh=await restoreVault(backup,phrase,true), restored=new Ledger(fresh)
  assert.deepEqual(await restored.receipt('receipt-test'),attachment)
  await restored.command(c,attachment)
  assert.equal((await restored.month('2026-12'))?.spend,103_09)
  await assert.rejects(ledger.command(expense()),/Unlock|replaced/)
  fresh.lock(false);adapter.lock(false)
})

test('storage exhaustion during a staged restore cannot replace the active generation',async()=>{
  const {adapter,ledger}=await book()
  const original=IDBObjectStore.prototype.add
  const backup=await adapter.backup()
  IDBObjectStore.prototype.add=function(...args:Parameters<typeof original>){
    if(this.name==='entries')throw new DOMException('Test restore quota','QuotaExceededError')
    return original.apply(this,args)
  }
  try{await assert.rejects(restoreVault(backup,phrase,true),{name:'QuotaExceededError'})}
  finally{IDBObjectStore.prototype.add=original}
  assert.equal((await ledger.document<Account>('main'))?.balance,2000_00)
  const another=await unlockVault(phrase)
  assert.equal((await new Ledger(another).page('2026-12')).items.length,1)
  another.lock(false);adapter.lock(false)
})
