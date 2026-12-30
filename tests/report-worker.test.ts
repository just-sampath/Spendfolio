import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ledger } from '../src/data/repository'
import { VaultAdapter } from '../src/data/vault'
import { work } from '../src/data/work'

type Failure='access'|'send'|'unreadable reply'|'worker error'|'reported error'|'other revision'|'lock'|'cancel'
class TestWorker {
  static last:TestWorker
  onmessage?:(event:{data:unknown})=>void; onerror?:()=>void; onmessageerror?:()=>void
  stopped=0; refuses=false
  static refuse=false
  constructor(){TestWorker.last=this;this.refuses=TestWorker.refuse}
  terminate(){this.stopped++}
  postMessage(){if(this.refuses)throw new Error('could not be sent')}
}
function start(failure?:Failure){
  let listeners=0,lock:(locked:boolean)=>void=()=>{}
  const adapter=Object.create(VaultAdapter.prototype,{
    access:{value:()=>{if(failure==='access')throw new Error('locked');return {}}},
    revision:{value:async()=>1},
    subscribe:{value:(listener:(locked:boolean)=>void)=>{listeners++;lock=listener;return()=>{listeners--}}},
  }) as VaultAdapter
  TestWorker.refuse=failure==='send'
  const job=work({adapter} as unknown as Ledger,'rollups',{})
  return {job,worker:TestWorker.last,lock:()=>lock(true),listeners:()=>listeners}
}

test('a report leaves no worker or listener behind, whatever goes wrong',async t=>{
  const real=globalThis.Worker
  globalThis.Worker=TestWorker as unknown as typeof Worker
  t.after(()=>{globalThis.Worker=real})
  for(const failure of ['access','send','unreadable reply','worker error','reported error','other revision','lock','cancel'] as const){
    const {job,worker,lock,listeners}=start(failure)
    const refused=assert.rejects(job.promise,Error,failure)
    if(failure==='unreadable reply')worker.onmessageerror?.()
    if(failure==='worker error')worker.onerror?.()
    if(failure==='reported error')worker.onmessage?.({data:{error:'Could not read the book.'}})
    if(failure==='other revision')worker.onmessage?.({data:{revision:2,value:[]}})
    if(failure==='lock')lock()
    if(failure==='cancel')job.cancel()
    await refused
    assert.equal(worker.stopped,1,failure+': worker');assert.equal(listeners(),0,failure+': listener')
  }
  const {job,worker,listeners}=start()
  worker.onmessage?.({data:{revision:1,value:[{month:'2026-01'}]}})
  assert.deepEqual(await job.promise,[{month:'2026-01'}])
  assert.equal(worker.stopped,1);assert.equal(listeners(),0)
})
