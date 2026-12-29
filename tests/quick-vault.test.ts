import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { b64, un64 } from '../src/data/crypto'
import { createVault,database,quickUnlockStatus,request,restoreVault,transaction,unlockVault,unlockVaultQuick,type VaultAdapter } from '../src/data/vault'
import type { QuickEnvelope } from '../src/data/quick-unlock'
import { Ledger } from '../src/data/repository'
import { remainingBill, remainingMinimum } from '../src/domain/math'
import type { Statement } from '../src/domain/model'
import { installV1RepaymentVault, v1RepaymentVault } from './support/v1-repayment-vault'

type Metadata={generation:string;revision:number;header:{version:1;salt:string;check:string};quick?:QuickEnvelope;quickEpoch?:string}
const enc=new TextEncoder()
const phrase='synthetic device unlock vault tests'
const origin='https://spendfolio.test',hostname='spendfolio.test'
const id=crypto.getRandomValues(new Uint8Array(32))
const prf=crypto.getRandomValues(new Uint8Array(32))
const raw=(v:BufferSource)=>v instanceof ArrayBuffer?new Uint8Array(v):new Uint8Array(v.buffer,v.byteOffset,v.byteLength)
const url64=(v:BufferSource)=>b64(raw(v)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const client=(type:string,challenge:BufferSource)=>enc.encode(JSON.stringify({type,challenge:url64(challenge),origin,crossOrigin:false})).buffer

/** These tests exercise the real encrypted IndexedDB vault and lifecycle, but
 * simulate the authenticator boundary. The browser suite uses Chromium PRF. */
function simulatedPlatform(){
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  Object.defineProperty(globalThis,'window',{value:{isSecureContext:true,location:{origin,hostname}},configurable:true})
  Object.defineProperty(globalThis,'PublicKeyCredential',{value:{isUserVerifyingPlatformAuthenticatorAvailable:async()=>true},configurable:true})
  let creates=0,gets=0,badPrf=false
  let pending:{arrive:()=>void;wait:Promise<void>}|undefined
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{credentials:{
    create:async({publicKey}:CredentialCreationOptions)=>{
      creates++;assert.equal(publicKey?.authenticatorSelection?.userVerification,'required')
      return {type:'public-key',rawId:id.buffer,response:{clientDataJSON:client('webauthn.create',publicKey!.challenge)},getClientExtensionResults:()=>({prf:{enabled:true}})}
    },
    get:async({publicKey,signal}:CredentialRequestOptions)=>{
      gets++;assert.equal(publicKey?.userVerification,'required');assert.deepEqual(raw(publicKey!.allowCredentials![0].id),id)
      if(signal?.aborted)throw new DOMException('Canceled','AbortError')
      if(pending){
        const pause=pending;pending=undefined;pause.arrive()
        await new Promise<void>((resolve,reject)=>{
          const stop=()=>reject(new DOMException('Canceled','AbortError'))
          signal?.addEventListener('abort',stop,{once:true})
          pause.wait.then(()=>{signal?.removeEventListener('abort',stop);resolve()})
        })
      }
      if(signal?.aborted)throw new DOMException('Canceled','AbortError')
      const auth=new Uint8Array(37);auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(hostname))));auth[32]=5
      const result=(badPrf?new Uint8Array(32):prf.slice()).buffer
      return {type:'public-key',rawId:id.buffer,response:{authenticatorData:auth.buffer,clientDataJSON:client('webauthn.get',publicKey!.challenge)},getClientExtensionResults:()=>({prf:{results:{first:result}}})}
    }
  }}})
  return {counts:()=>[creates,gets],badPrf:(v:boolean)=>{badPrf=v},pause:()=>{
    let arrive!:()=>void,release!:()=>void
    const entered=new Promise<void>(r=>{arrive=r}),wait=new Promise<void>(r=>{release=r})
    pending={arrive,wait};return {entered,release}
  }}
}
async function state():Promise<Metadata>{
  const db=await database()
  try{return await request(db.transaction('meta').objectStore('meta').get('active')) as Metadata}
  finally{db.close()}
}
async function setState(next:Metadata){
  const db=await database()
  try{const tx=db.transaction('meta','readwrite'),done=transaction(tx);tx.objectStore('meta').put(next,'active');await done}
  finally{db.close()}
}
async function seed(adapter:VaultAdapter){
  const l=new Ledger(adapter)
  await l.command({type:'account',id:'open-quick-bank',day:'2026-11-01',label:'Synthetic opening',account:{type:'account',id:'bank',kind:'bank',name:'Synthetic bank',balance:0},opening:30000})
  await l.command({type:'purchase',id:'coffee',day:'2026-11-02',time:'07:13',manual:true,label:'Encrypted test coffee',category:'food',funding:[{account:'bank',amount:507}],shares:[]})
  return l
}
test('quick enrollment preserves existing key derivation, revision and encrypted backup; tamper and wrong secret fail closed',async()=>{
  const mock=simulatedPlatform(),a=await createVault(phrase)
  const l=await seed(a),rev=await a.revision(),before=await state(),expected=await l.entry('coffee')
  let q:VaultAdapter|undefined
  try{
    assert.deepEqual(await quickUnlockStatus(),{enrolled:false,available:true})
    await assert.rejects(a.enableQuickUnlock('incorrect synthetic phrase'),/incorrect/i)
    assert.deepEqual(mock.counts(),[0,0])
    await a.enableQuickUnlock(phrase)
    const enrolled=await state()
    assert.equal(enrolled.generation,before.generation);assert.deepEqual(enrolled.header,before.header);assert.equal(enrolled.revision,rev)
    assert.ok(enrolled.quick&&enrolled.quickEpoch);assert.deepEqual(await quickUnlockStatus(),{enrolled:true,available:true})
    assert.equal(un64(enrolled.quick.wrapped).length,60)
    assert.equal(JSON.stringify(enrolled).includes(phrase),false);assert.equal(JSON.stringify(enrolled).includes(b64(prf)),false)
    assert.equal(a.access().keys.data.extractable,false);assert.equal(a.access().keys.lookup.extractable,false)
    const archive=await a.backup(),header=JSON.parse((await archive.text()).split('\n')[0])
    for(const field of ['quick','quickEpoch','credentialId','prfSalt','wrapped'])assert.equal(field in header,false)
    assert.equal(header.salt,before.header.salt)
    a.lock(false);assert.throws(()=>a.access(),/Unlock the vault/i)
    q=await unlockVaultQuick();assert.deepEqual(await new Ledger(q).entry('coffee'),expected)
    assert.equal((await new Ledger(q).entry('coffee'))!.time,'07:13');assert.equal((await new Ledger(q).entry('coffee'))!.amount,507);assert.equal(await q.revision(),rev)
    q.lock(false);q=undefined
    mock.badPrf(true);await assert.rejects(unlockVaultQuick());mock.badPrf(false)
    const saved=await state(),bits=un64(saved.quick!.wrapped);bits[17]^=1
    await setState({...saved,quick:{...saved.quick!,wrapped:b64(bits)}});await assert.rejects(unlockVaultQuick())
    q=await unlockVault(phrase);assert.equal((await new Ledger(q).entry('coffee'))!.amount,507)
    await q.disableQuickUnlock();assert.deepEqual(await quickUnlockStatus(),{enrolled:false,available:true});q.lock(false);q=undefined
    await assert.rejects(unlockVaultQuick(),/not enrolled/i)
    q=await restoreVault(archive,phrase,true);assert.equal(await q.revision(),rev)
    assert.equal((await new Ledger(q).entry('coffee'))!.time,'07:13');assert.equal((await state()).quick,undefined)
  }finally{q?.lock(false);a.lock(false)}
})
test('locking, revoking and replacing the vault invalidate pending verification or enrollment without exposing records',async()=>{
  const mock=simulatedPlatform(),a=await createVault(phrase);await seed(a)
  let b:VaultAdapter|undefined,c:VaultAdapter|undefined
  try{
    const paused=mock.pause(),enabling=a.enableQuickUnlock(phrase)
    const rejectEnrollment=assert.rejects(enabling,/cancel|unlock/i)
    await paused.entered;a.lock(false);paused.release();await rejectEnrollment
    assert.equal((await state()).quick,undefined)
    b=await unlockVault(phrase);c=await unlockVault(phrase)
    // Revocation advances a metadata epoch even if another tab is still enrolling.
    const pending=mock.pause(),stale=b.enableQuickUnlock(phrase)
    const rejected=assert.rejects(stale,/changed/i)
    await pending.entered;await c.disableQuickUnlock();pending.release();await rejected
    assert.equal((await state()).quick,undefined)
    await b.enableQuickUnlock(phrase)
    const archive=await b.backup(),before=await state()
    b.lock(false);b=undefined
    const p1=mock.pause(),opening=unlockVaultQuick()
    const rejectOpen=assert.rejects(opening,/disabled|replaced/i)
    await p1.entered;await c.disableQuickUnlock();p1.release();await rejectOpen
    assert.equal((await state()).quick,undefined)
    await c.enableQuickUnlock(phrase)
    const p2=mock.pause(),restoredRace=unlockVaultQuick()
    const rejectRestoreRace=assert.rejects(restoredRace,/replaced|disabled/i)
    await p2.entered
    const fresh=await restoreVault(archive,phrase,true);c.lock(false);c=fresh
    p2.release();await rejectRestoreRace
    assert.notEqual((await state()).generation,before.generation);assert.equal((await state()).quick,undefined)
    assert.equal((await new Ledger(c).entry('coffee'))!.amount,507)
    assert.equal(await c.revision(),before.revision)
  }finally{a.lock(false);b?.lock(false);c?.lock(false)}
})

test('device unlock finishes an installed repayment projection upgrade without replacing its enrollment',async()=>{
  simulatedPlatform()
  const fixture=await v1RepaymentVault()
  await installV1RepaymentVault(fixture)
  let a=await unlockVault(fixture.phrase)
  try{
    await a.enableQuickUnlock(fixture.phrase)
    const enrolled=await state()
    a.lock(false)
    // Keep the valid installed enrollment but reinstate the original V1
    // encrypted projections, as though no passphrase unlock upgraded them.
    const db=await database()
    try{
      const tx=db.transaction(['meta','documents','months'],'readwrite'),done=transaction(tx)
      tx.objectStore('meta').put({...enrolled,repaymentProjection:undefined},'active')
      for(const store of ['documents','months'])for(const row of fixture.rows[store]){
        tx.objectStore(store).put({...row,data:un64(row.data).buffer})
      }
      await done
    }finally{db.close()}
    a=await unlockVaultQuick()
    const bill=(await new Ledger(a).document<Statement>('bill-close'))!
    assert.deepEqual([bill.paid,remainingBill(bill),remainingMinimum(bill)],[500_00,500_00,50_00])
    assert.equal(await a.revision(),fixture.state.revision)
    const after=await state()
    assert.equal(after.generation,enrolled.generation)
    assert.equal(after.quickEpoch,enrolled.quickEpoch)
    assert.deepEqual(after.quick,enrolled.quick)
  }finally{a.lock(false)}
})
