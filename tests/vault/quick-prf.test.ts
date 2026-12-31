import test from 'node:test'
import assert from 'node:assert/strict'
import { b64, un64 } from '../../src/data/core/crypto'
import { enrollQuickUnlock, unwrapQuickUnlock, quickEnvelopeMatches, quickUnlockSupported, type QuickBinding } from '../../src/data/core/quick-unlock'
const enc=new TextEncoder()
const url64=(x:Uint8Array<ArrayBuffer>)=>b64(x).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const binding:QuickBinding={generation:'generation-1',header:{version:1,salt:b64(new Uint8Array(16)),check:b64(new Uint8Array(42))}}
const seed=crypto.getRandomValues(new Uint8Array(32)),prf=crypto.getRandomValues(new Uint8Array(32))
const id=crypto.getRandomValues(new Uint8Array(40))
const where={origin:'https://spendfolio.test',hostname:'spendfolio.test'}
function mock(){
  let supported=true,prfSupported=true,fail='',created=false,output:Uint8Array|undefined,createCalls=0,getCalls=0
  const install=(name:string,value:unknown)=>Object.defineProperty(globalThis,name,{configurable:true,value})
  const fakeClientData=(type:string,ch:BufferSource)=>enc.encode(JSON.stringify({type,challenge:url64(new Uint8Array(ch as ArrayBuffer)),origin:fail==='origin'?'https://attacker.test':where.origin,crossOrigin:fail==='cross'})).buffer
  install('window',{isSecureContext:true,location:where})
  install('PublicKeyCredential',{isUserVerifyingPlatformAuthenticatorAvailable:async()=>supported,getClientCapabilities:async()=>({'extension:prf':prfSupported})})
  install('navigator',{credentials:{
    create:async({publicKey}:CredentialCreationOptions)=>{
      createCalls++
      assert.ok(publicKey)
      assert.equal(publicKey.authenticatorSelection?.authenticatorAttachment,'platform')
      assert.equal(publicKey.authenticatorSelection?.userVerification,'required')
      assert.equal(publicKey.rp.id,where.hostname)
      created=true
      return {type:'public-key',rawId:id.buffer,response:{clientDataJSON:fakeClientData('webauthn.create',publicKey.challenge)},getClientExtensionResults:()=>({prf:{enabled:true}})}
    },
    get:async({publicKey,signal}:CredentialRequestOptions)=>{
      getCalls++
      assert.ok(publicKey)
      assert.equal(publicKey.userVerification,'required')
      assert.deepEqual(new Uint8Array(publicKey.allowCredentials![0].id as ArrayBuffer),id)
      assert.equal(publicKey.rpId,where.hostname)
      assert.ok(publicKey.extensions?.prf?.eval?.first)
      if(fail==='cancel')throw new DOMException('cancel','NotAllowedError')
      if(signal?.aborted)throw new DOMException('cancel','AbortError')
      const auth=new Uint8Array(37)
      auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(fail==='rp'?'wrong':where.hostname))))
      auth[32]=fail==='uv'?1:fail==='up'?4:5
      output=fail==='length'?new Uint8Array(31):fail==='wrongprf'?new Uint8Array(32):prf.slice()
      return {type:'public-key',rawId:fail==='id'?new Uint8Array(40).buffer:id.buffer,response:{clientDataJSON:fakeClientData('webauthn.get',publicKey.challenge),authenticatorData:auth.buffer},getClientExtensionResults:()=>fail==='no-prf'?{}:{prf:{results:{first:output!.buffer}}}}
    }
  }})
  return {setFail:(v:string)=>{fail=v},setSupported:(v:boolean)=>{supported=v},setPrfSupported:(v:boolean)=>{prfSupported=v},created:()=>created,output:()=>output!,calls:()=>[createCalls,getCalls]}
}
test('wrapped quick unlock authenticates actual PRF output, binds origin, generation and header and rejects tampering',async()=>{
  const m=mock(), q=await enrollQuickUnlock(seed,binding)
  assert.equal(m.created(),true);assert.deepEqual(m.calls(),[1,1]);assert.ok(m.output().every(x=>x===0))
  assert.equal(quickEnvelopeMatches(q,binding),true)
  assert.notEqual(q.wrapped,b64(seed));assert.equal(un64(q.wrapped).length,60)
  assert.deepEqual(await unwrapQuickUnlock(q,binding),seed);assert.deepEqual(m.calls(),[1,2]);assert.ok(m.output().every(x=>x===0))
  const bytes=un64(q.wrapped);bytes[15]^=1
  await assert.rejects(unwrapQuickUnlock({...q,wrapped:b64(bytes)},binding))
  for(const changed of [{...q,origin:'https://other.test'},{...q,rpId:'other.test'},{...q,generation:'other'},{...q,header:{...q.header,check:b64(new Uint8Array(31))}},{...q,prfSalt:'bad'},{...q,credentialId:'=='},{...q,extra:'unexpected'}]){
    assert.equal(quickEnvelopeMatches(changed,binding),false);await assert.rejects(unwrapQuickUnlock(changed,binding))
  }
  for(const bad of ['id','uv','up','rp','origin','cross','no-prf','length','wrongprf','cancel']){
    m.setFail(bad);await assert.rejects(unwrapQuickUnlock(q,binding))
  }
  m.setFail('');m.setSupported(false)
  assert.equal(await quickUnlockSupported(),false);await assert.rejects(unwrapQuickUnlock(q,binding));await assert.rejects(enrollQuickUnlock(seed,binding))
  m.setSupported(true);m.setPrfSupported(false);assert.equal(await quickUnlockSupported(),false);await assert.rejects(enrollQuickUnlock(seed,binding))
  m.setPrfSupported(true);const abort=new AbortController();abort.abort();await assert.rejects(unwrapQuickUnlock(q,binding,abort.signal),{name:'AbortError'})
  Object.defineProperty(globalThis,'window',{configurable:true,value:{isSecureContext:true,location:{origin:'http://127.0.0.1:4167',hostname:'127.0.0.1'}}});assert.equal(await quickUnlockSupported(),false)
})
