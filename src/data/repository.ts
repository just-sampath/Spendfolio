import type { Account, Attachment, Catalog, Command, Document, Entry, Reader, Rollup } from '../domain/model'
import { defaultCatalog } from '../domain/model'
import { planWrite } from '../domain/ledger'
import { canonical, must, RuleError, validMonth } from '../domain/math'

export type Store = 'documents' | 'entries' | 'months' | 'receipts' | 'operations'
export const stores: Store[] = ['documents','entries','months','receipts','operations']
export interface Write { store: Store; id: string; value: unknown; bucket?: string; order?: string }
export interface Page<T> { items: T[]; next?: string }
export interface Adapter {
  get<T>(store: Store,id:string): Promise<T|undefined>
  page<T>(store: Store,bucket:string, limit:number, after?:string): Promise<Page<T>>
  revision(): Promise<number>
  compareAndWrite(revision:number, writes:Write[]): Promise<boolean>
}
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
export function bytesHex(b: ArrayBuffer) { return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('') }
export async function digest(bytes: Uint8Array) { return bytesHex(await crypto.subtle.digest('SHA-256',bytes)) }

export class Ledger implements Reader {
  constructor(readonly adapter: Adapter) {}
  document<T extends Document>(id: string) { return this.adapter.get<T>('documents',id) }
  entry(id: string) { return this.adapter.get<Entry>('entries',id) }
  month(month: string) { return this.adapter.get<Rollup>('months',validMonth(month)) }
  async book() { return await this.document<Catalog>('catalog') ?? defaultCatalog() }
  async list<T extends Document>(kind:T['type']):Promise<T[]> {
    const items:T[]=[]; let marker:string|undefined
    do { const p:Page<T>=await this.adapter.page('documents',kind,128,marker); items.push(...p.items); marker=p.next } while(marker)
    return items
  }
  async accounts() { return this.list<Account>('account') }
  page(month:string,limit=50,after?:string) { return this.adapter.page<Entry>('entries',validMonth(month),Math.max(1,Math.min(128,limit)),after) }

  async command(cmd:Command, attachment?:Attachment):Promise<string> {
    must((!attachment && !cmd.receipt) || (attachment && attachment.id===cmd.receipt), 'Pair the attachment with its posting.')
    const body=attachment ? attachmentBytes(attachment) : undefined
    const fingerprint=await digest(encoder.encode(canonical({cmd,attachment:body ? await digest(body) : undefined})))
    for (let attempt=0; attempt<12; attempt++) {
      const revision=await this.adapter.revision()
      const prev=await this.adapter.get<{fingerprint:string}>('operations',cmd.id)
      if(prev) {
        must(prev.fingerprint===fingerprint,'This retry identifier belongs to a different operation. Refresh the entry form.')
        return cmd.id
      }
      let patch
      try { patch=await planWrite(this,cmd) } catch(error) {
        if (revision !== await this.adapter.revision()) continue
        throw error
      }
      const writes:Write[] = patch.docs.map(d=>({store:'documents',id:d.id,value:d,bucket:d.type,order:d.id}))
      if(patch.entry) {
        const event=patch.entry
        writes.push({store:'entries',id:event.id,value:event,bucket:event.day.slice(0,7),order:event.day.slice(-2)+':'+event.id})
      }
      if(patch.rollup) writes.push({store:'months',id:patch.rollup.month,value:patch.rollup})
      if (body && attachment) {
        must(!(await this.adapter.get('receipts',attachment.id)),'That attachment identity is already in use.')
        writes.push({store:'receipts',id:attachment.id,value:body})
      }
      writes.push({store:'operations',id:cmd.id,value:{fingerprint}})
      if(await this.adapter.compareAndWrite(revision,writes)) return cmd.id
      await new Promise<void>(resolve=>setTimeout(resolve,attempt*4))
    }
    throw new RuleError('Another tab is busy writing. Retry this same save in a moment.')
  }
  async receipt(id:string):Promise<Attachment|undefined> {
    const bytes=await this.adapter.get<Uint8Array>('receipts',id)
    if(!bytes) return
    const split=bytes.indexOf(10)
    must(split>0 && split<2048,'The receipt metadata cannot be read.')
    const identity=JSON.parse(decoder.decode(bytes.subarray(0,split))) as Omit<Attachment,'bytes'>
    const att={...identity,bytes:bytes.slice(split+1)}
    must(id===att.id,'This receipt does not match the posting.')
    attachmentBytes(att); return att
  }
}

export const receiptTypes=['image/jpeg','image/png','image/webp','application/pdf']
export const MAX_RECEIPT=5*1024*1024
export function attachmentBytes(att:Attachment) {
  must(receiptTypes.includes(att.mime) && att.bytes.length>0 && att.bytes.length<=MAX_RECEIPT, 'Choose a JPEG, PNG, WebP or PDF receipt under 5 MiB.')
  must(typeof att.name==='string' && att.name.length>0 && att.name.length<=150 && !/[\x00-\x1f]/.test(att.name), 'Choose a receipt with a shorter file name.')
  const metadata=encoder.encode(JSON.stringify({id:att.id,name:att.name,mime:att.mime})+'\n')
  const out=new Uint8Array(metadata.length+att.bytes.length); out.set(metadata); out.set(att.bytes,metadata.length); return out
}

export class MemoryAdapter implements Adapter {
  #rev=0
  #data=new Map<Store, Map<string,Write>>(stores.map(store=>[store,new Map()]))
  async get<T>(store:Store,id:string) { return structuredClone(this.#data.get(store)?.get(id)?.value) as T|undefined }
  async page<T>(store:Store,bucket:string,limit:number,after?:string):Promise<Page<T>> {
    const hits=[...this.#data.get(store)!.values()].filter(r=>r.bucket===bucket && (!after || r.order!<after)).sort((a,b)=>a.order!<b.order!?1:a.order===b.order?0:-1).slice(0,limit+1)
    const batch=hits.slice(0,limit)
    return {items:batch.map(x=>structuredClone(x.value) as T),next:hits.length>limit?batch.at(-1)?.order:undefined}
  }
  async revision() { return this.#rev }
  async compareAndWrite(rev:number,writes:Write[]) {
    if (rev!==this.#rev) return false
    const ready=writes.map(v=>structuredClone(v)); for (const w of ready) this.#data.get(w.store)!.set(w.id,w)
    this.#rev++; return true
  }
}
