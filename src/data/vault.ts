import type { Adapter, Page, Store, Write } from './repository'
import type { Keys } from './crypto'
import { b64, blind, decrypt, encrypt, makeKeys, seal, un64, unseal } from './crypto'
import { stores } from './repository'
import { must, newId, RuleError } from '../domain/math'

export const FORMAT=1
export const DATABASE='spendfolio-money-book'
interface Header { version: 1; salt:string; check:string }
interface State { generation:string; revision:number; header:Header }
export interface WorkerAccess { generation:string; keys:Keys }
interface Row { pk:string; g:string; id:string; b:string; o:string; data:ArrayBuffer }
interface PackedRow { id:string; b:string; o:string; data:string }
const active='active'
const rowKey=(g:string,id:string)=>g+'|'+id
const scope=(store:Store,id:string,b:string,o:string)=>'spendfolio/v1|'+store+'|'+id+'|'+b+'|'+o
const changes='spendfolio-changes-v1'
const validHash=(s:unknown)=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
export const database=():Promise<IDBDatabase>=>new Promise((resolve,reject)=>{
  const request=indexedDB.open(DATABASE,1)
  request.onupgradeneeded=()=>{
    const db=request.result
    db.createObjectStore('meta')
    for(const key of stores) {
      const s=db.createObjectStore(key,{keyPath:'pk'})
      s.createIndex('namespace',['g','id'])
      s.createIndex('bucket',['g','b','o'])
    }
  }
  request.onsuccess=()=>{
    const db=request.result
    db.onversionchange=()=>db.close()
    resolve(db)
  }
  request.onblocked=()=>reject(new RuleError('Close other Spendfolio tabs and try again.'))
  request.onerror=()=>reject(request.error)
})
export const request = <T>(r:IDBRequest<T>):Promise<T>=>new Promise((resolve,reject)=>{
  r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error)
})
export const transaction = (tx:IDBTransaction):Promise<void>=>new Promise((resolve,reject)=>{
  tx.oncomplete=()=>resolve(); tx.onabort=()=>reject(tx.error ?? new DOMException('The transaction was aborted.','AbortError'))
})
function writeTx(db:IDBDatabase, tables:string[]) {
  // Older browsers may not support the durability hint; transaction atomicity is still required.
  try { return db.transaction(tables,'readwrite',{durability:'strict'}) } catch(e) {
    if (!(e instanceof TypeError)) throw e
    return db.transaction(tables,'readwrite')
  }
}
const getState = (db:IDBDatabase):Promise<State|undefined> => request(db.transaction('meta').objectStore('meta').get(active))
export async function vaultExists(){const db=await database();try{return Boolean(await getState(db))}finally{db.close()}}

export class VaultAdapter implements Adapter {
  #key:Keys|undefined
  #bus:BroadcastChannel|undefined
  #listeners=new Set<(locked:boolean)=>void>()
  constructor(readonly db:IDBDatabase,readonly generation:string,keys:Keys,listen=true) {
    this.#key=keys
    if (listen && typeof BroadcastChannel!=='undefined') {
      this.#bus=new BroadcastChannel(changes)
      this.#bus.onmessage=({data})=>{
        if (data?.action==='replace' || (data?.generation===generation && data.action==='lock')) this.lock(false)
        if (data?.action==='update' && data.generation===generation) this.#notify(false)
      }
    }
  }
  #notify(lock:boolean){ for (const callback of this.#listeners) callback(lock) }
  subscribe(listener:(locked:boolean)=>void){this.#listeners.add(listener);return ()=>{this.#listeners.delete(listener)}}
  access():WorkerAccess { return {generation:this.generation,keys:this.#keys()} }
  #keys(){must(this.#key,'Unlock the vault to continue.');return this.#key}
  lock(broadcast=true) {
    if (!this.#key) return
    if (broadcast) this.#bus?.postMessage({action:'lock',generation:this.generation})
    this.#key=undefined;this.db.close();this.#bus?.close();this.#notify(true);this.#listeners.clear()
  }
  async revision(){
    this.#keys()
    const s=await getState(this.db); must(s?.generation===this.generation,'The vault was replaced in another tab. Unlock it again.')
    return s.revision
  }
  async #decode<T>(store:Store,row:Row,keys:Keys):Promise<T> {
    const ad=scope(store,row.id,row.b,row.o)
    const value=store==='receipts' ? await decrypt(keys.data,row.data,ad) : await unseal<T>(keys.data,row.data,ad)
    this.#keys(); return value as T
  }
  async get<T>(store:Store,id:string) {
    const keys=this.#keys()
    const hash=await blind(keys,store+'/id/'+id)
    this.#keys()
    const row:Row|undefined=await request(this.db.transaction(store).objectStore(store).get(rowKey(this.generation,hash)))
    return row ? this.#decode<T>(store,row,keys) : undefined
  }
  async page<T>(store:Store,bucket:string,limit:number,after?:string):Promise<Page<T>> {
    const keys=this.#keys()
    const b=await blind(keys,store+'/bucket/'+bucket); this.#keys()
    const range=IDBKeyRange.bound([this.generation,b,''],[this.generation,b,after ?? '\uffff'],false,Boolean(after))
    const rows=await new Promise<Row[]>((resolve,reject)=>{
      const req=this.db.transaction(store).objectStore(store).index('bucket').openCursor(range,'prev')
      const output:Row[]=[]
      req.onsuccess=()=>{ const cursor=req.result; if(!cursor || output.length===limit+1) resolve(output); else { output.push(cursor.value as Row); cursor.continue() } }
      req.onerror=()=>reject(req.error)
    })
    const batch=rows.slice(0,limit)
    return {items:await Promise.all(batch.map(r=>this.#decode<T>(store,r,keys))),next:rows.length>limit ? batch.at(-1)?.o : undefined}
  }
  async compareAndWrite(revision:number,writes:Write[]):Promise<boolean> {
    const keys=this.#keys()
    const rows=await Promise.all(writes.map(async w=>{
      const [id,b]=await Promise.all([blind(keys,w.store+'/id/'+w.id),w.bucket?blind(keys,w.store+'/bucket/'+w.bucket):''])
      const o=w.order ?? ''
      const ad=scope(w.store,id,b,o)
      const data=w.store==='receipts' ? await encrypt(keys.data,w.value as Uint8Array,ad) : await seal(keys.data,w.value,ad)
      return {store:w.store,row:{pk:rowKey(this.generation,id),g:this.generation,id,b,o,data}}
    }))
    this.#keys()
    const tx=writeTx(this.db,['meta',...new Set(writes.map(w=>w.store))])
    const done=transaction(tx)
    let changed=false, failure:unknown
    const meta=tx.objectStore('meta'); const get=meta.get(active)
    get.onsuccess=()=>{
      try {
        this.#keys()
        const now=get.result as State|undefined
        must(now?.generation===this.generation,'This vault was replaced. Unlock it again.')
        if(now.revision!==revision) return
        for(const {store,row} of rows) tx.objectStore(store).put(row)
        meta.put({...now,revision:revision+1},active); changed=true
      } catch(e){ failure=e; tx.abort() }
    }
    try { await done } catch(e) { throw failure ?? e }
    if (changed) { this.#bus?.postMessage({action:'update',generation:this.generation}); this.#notify(false) }
    return changed
  }
  async backup(onProgress?:(count:number)=>void):Promise<Blob> {
    const keys=this.#keys(); const s=await getState(this.db)
    must(s?.generation===this.generation, 'Unlock the current vault to export.')
    const header=JSON.stringify({format:'Spendfolio sealed backup',...s.header})
    const parts:string[]=[header+'\n']; let index=0, count=0
    for (const store of stores) {
      let last=''
      for(;;) {
        const rows=await rawPage(this.db,store,this.generation,last,store==='receipts'?1:1024)
        if(!rows.length) break
        for(let start=0;start<rows.length;start+=256) {
          this.#keys()
          const packed=rows.slice(start,start+256).map(({id,b,o,data})=>({id,b,o,data:b64(data)}))
          const sealed=await seal(keys.data,{store,rows:packed},header+'|'+index)
          parts.push(b64(sealed)+'\n');index++;count+=packed.length;onProgress?.(count)
        }
        last=rows.at(-1)!.id
      }
    }
    must(await this.revision()===s.revision,'The vault changed during export. Retry for a consistent backup.')
    parts.push(b64(await seal(keys.data,{end:true,count},header+'|'+index))+'\n')
    this.#keys()
    return new Blob(parts,{type:'application/x-spendfolio'})
  }
}

export async function createVault(passphrase:string):Promise<VaultAdapter> {
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const keys=await makeKeys(passphrase,salt)
  const header:Header={version:FORMAT,salt:b64(salt),check:b64(await seal(keys.data,{verify:'spendfolio/v1'},'vault-check'))}
  const generation=newId(); const db=await database()
  try {
    const tx=writeTx(db,['meta']); const done=transaction(tx)
    const store=tx.objectStore('meta'); let already=false
    const rq=store.get(active); rq.onsuccess=()=>{ if(rq.result) already=true;else store.put({generation,revision:0,header} satisfies State,active) }
    await done; must(!already,'A vault already exists. Unlock it instead.')
    return new VaultAdapter(db,generation,keys)
  } catch(error){db.close();throw error}
}
async function verify(passphrase:string,h:Header) {
  must(h.version===FORMAT && typeof h.salt==='string' && typeof h.check==='string' && h.salt.length===24 && h.check.length<200,'This is not a supported Spendfolio vault.')
  const keys=await makeKeys(passphrase,un64(h.salt))
  try {
    const v=await unseal<{verify:string}>(keys.data,un64(h.check).buffer,'vault-check')
    must(v.verify==='spendfolio/v1','Invalid vault verifier.')
  } catch { throw new RuleError('That passphrase is incorrect, or this vault is damaged.') }
  return keys
}
export async function unlockVault(passphrase:string) {
  const db=await database()
  try {
    const current=await getState(db); must(current,'There is no vault on this browser yet.')
    const keys=await verify(passphrase,current.header)
    must((await getState(db))?.generation===current.generation,'The vault was replaced. Try unlocking it again.')
    return new VaultAdapter(db,current.generation,keys)
  } catch(e) {db.close();throw e}
}
const rawPage=(db:IDBDatabase,store:Store,generation:string,after='',limit=256):Promise<Row[]>=>{
  const range=IDBKeyRange.bound([generation,after],[generation,'\uffff'],true)
  return request(db.transaction(store).objectStore(store).index('namespace').getAll(range,limit))
}
async function removeGeneration(db:IDBDatabase,generation:string) {
  for(const store of stores) {
    const tx=writeTx(db,[store]); const done=transaction(tx)
    tx.objectStore(store).delete(IDBKeyRange.bound(rowKey(generation,''),rowKey(generation,'\uffff')))
    await done
  }
}
async function* lines(file:Blob) {
  const reader=file.stream().pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader()
  let buffer=''
  try {
    for(;;) {
      const {value,done}=await reader.read(); if(done) break
      buffer+=value
      let n:number
      while((n=buffer.indexOf('\n'))>=0) {
        must(n<=12*1024*1024,'A backup chunk is too large.')
        yield buffer.slice(0,n); buffer=buffer.slice(n+1)
      }
      must(buffer.length<=12*1024*1024,'A backup chunk is too large.')
    }
    must(!buffer,'The backup is truncated.')
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock() }
}
export async function restoreVault(file:Blob,passphrase:string,replace:boolean,onProgress?:(n:number)=>void) {
  must(file.size>0 && file.size<=2*1024*1024*1024,'Choose a Spendfolio backup under 2 GiB.')
  const stream=lines(file)
  const g=newId(); const db=await database(); let installed=false
  try {
    const before=await getState(db); must(!before || replace,'An existing vault must be explicitly replaced.')
    const head=await stream.next()
    must(typeof head.value==='string' && head.value.length<1024,'This file is not a Spendfolio backup.')
    const h:Header & {format:string}=JSON.parse(head.value)
    must(h.format==='Spendfolio sealed backup','Choose an encrypted Spendfolio backup.')
    const {salt,version,check}=h; const header={salt,version,check}
    const keys=await verify(passphrase,header)
    let index=0, count=0, final=false
    let stagedBytes=0,stagedRows=0
    const staging=new Map<Store,Row[]>()
    const flush=async()=>{
      if(!stagedRows)return
      const tx=writeTx(db,[...staging.keys()]);const written=transaction(tx)
      try {
        for(const [store,rows] of staging) for(const row of rows)tx.objectStore(store).add(row)
      } catch(error) {
        tx.abort();await written.catch(()=>{});throw error
      }
      await written
      staging.clear();stagedBytes=0;stagedRows=0
    }
    for await (const line of stream) {
      must(!final && line,'Unexpected data after the backup seal.')
      const frame=await unseal<{end?:boolean;count?:number;store?:Store;rows?:PackedRow[]}>(keys.data,un64(line).buffer,head.value+'|'+index)
      index++
      if(frame.end) { must(frame.count===count,'Backup record count does not match.');final=true;continue }
      const store=frame.store
      must(store && stores.includes(store) && Array.isArray(frame.rows) && frame.rows.length>0 && frame.rows.length<=256,'This backup includes an unsupported collection.')
      // The outer AES-GCM frame authenticates every archived row's identity,
      // order, blind index and exact ciphertext. Keep the inner record sealed;
      // the normal record reader authenticates it again when it is used.
      let queue=staging.get(store)
      if(!queue){queue=[];staging.set(store,queue)}
      for(const row of frame.rows){
        must(validHash(row.id) && (row.b===''||validHash(row.b)) && typeof row.o==='string' && row.o.length<=125 && typeof row.data==='string','A backup record is malformed.')
        const data=un64(row.data).buffer
        must(data.byteLength>=28,'A backed-up encrypted record is incomplete.')
        queue.push({pk:rowKey(g,row.id),g,id:row.id,b:row.b,o:row.o,data})
        stagedBytes+=data.byteLength;stagedRows++;count++
      }
      if(stagedRows>=4096||stagedBytes>=10*1024*1024){await flush();onProgress?.(count)}
    }
    must(final,'The backup is missing its final seal.')
    await flush();onProgress?.(count)
    const tx=writeTx(db,['meta']); const done=transaction(tx); const meta=tx.objectStore('meta'); const read=meta.get(active)
    read.onsuccess=()=>{
      const actual=read.result as State|undefined
      if(actual?.generation!==before?.generation || actual?.revision!==before?.revision) return
      meta.put({generation:g,revision:0,header} satisfies State,active); installed=true
    }
    await done; must(installed,'The current vault changed during restore; it was not replaced.')
    if(typeof BroadcastChannel !== 'undefined') {
      const bus=new BroadcastChannel(changes);bus.postMessage({action:'replace'});bus.close()
    }
    if(before) {
      try { await removeGeneration(db,before.generation) }
      catch { /* Old ciphertext is unreachable; a storage failure cannot undo the active pointer. */ }
    }
    return new VaultAdapter(db,g,keys)
  } catch(error) {
    if(!installed) try { await removeGeneration(db,g) } catch { /* Nothing in staging is reachable from the active vault. */ }
    db.close()
    if(error instanceof DOMException && error.name==='OperationError') throw new RuleError('Backup authentication failed. Nothing was replaced.')
    if(error instanceof SyntaxError) throw new RuleError('This file is malformed. Nothing was replaced.')
    throw error
  } finally { await stream.return(undefined).catch(()=>{}) }
}
