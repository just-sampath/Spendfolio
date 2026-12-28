import type { Command, Document, Entry, Patch, Reader, Rollup, Id, SimpleCommand } from './model'
import { must, validDay, label, key, today } from './math'
import { planWrite } from './ledger'

export const entryReceipts=(entry:Entry)=>[...new Set(entry.receipts??(entry.receipt?[entry.receipt]:[]))]
/** Overlay enables pure planning of several sequential actions followed by one CAS. */
class Overlay implements Reader {
  readonly docs=new Map<Id,Document>()
  readonly entries=new Map<Id,Entry>()
  readonly rollups=new Map<string,Rollup>()
  constructor(readonly base:Reader){}
  async document<T extends Document>(id:Id){return structuredClone((this.docs.get(id) as T|undefined)??await this.base.document<T>(id))}
  async entry(id:Id){return structuredClone(this.entries.get(id)??await this.base.entry(id))}
  async month(month:string){return structuredClone(this.rollups.get(month)??await this.base.month(month))}
  async list<T extends Document>(kind:T['type']){
    const original=await this.base.list<T>(kind)
    return structuredClone([...new Map([...original,...[...this.docs.values()].filter(d=>d.type===kind) as T[]].map(d=>[d.id,d])).values()])
  }
  async related<T extends Document>(kind:T['type'],field:string,value:Id){
    const match=(d:Document)=>d.type===kind&&(d as unknown as Record<string,unknown>)[field]===value
    const original=this.base.related?await this.base.related<T>(kind,field,value):(await this.base.list<T>(kind)).filter(match)
    return structuredClone([...new Map([...original.filter(d=>!this.docs.has(d.id)),...[...this.docs.values()].filter(match) as T[]].map(d=>[d.id,d])).values()])
  }
  apply(p:Patch){
    for(const d of p.docs)this.docs.set(d.id,d)
    for(const e of p.entries??(p.entry?[p.entry]:[]))this.entries.set(e.id,e)
    for(const r of p.rollups??(p.rollup?[p.rollup]:[]))this.rollups.set(r.month,r)
  }
  result():Patch {return {docs:[...this.docs.values()],entries:[...this.entries.values()],rollups:[...this.rollups.values()]}}
}
const simple=(c:SimpleCommand)=>['purchase','income','transfer','adjustment','valuation'].includes(c.type)&&!c.receipt&&!(c.type==='purchase'&&(c.subscription||c.holding))
export async function expandedCommands(r:Reader,cmd:Command):Promise<Command[]>{
  if(cmd.type==='batch'){
    must(cmd.postings.length>=1&&cmd.postings.length<=25,'Batch entry supports 1–25 manually recorded movements.')
    for(const [i,post] of cmd.postings.entries())must(post.id===cmd.id+':'+i&&simple(post),'Use stable, simple manual posting identifiers in the batch; add receipts after saving.')
    return cmd.postings
  }
  if(cmd.type==='correct'){
    const original=await r.entry(cmd.entry);must(original,'Choose an existing posting to correct.')
    const reason=cmd.reason?.trim()||'User corrected posting';label(reason,2000)
    const undo:Command={type:'reversal',id:cmd.id+':reversal',day:original.day,...(original.time===undefined?{}:{time:original.time}),label:'Correction of '+original.label.slice(0,82),entry:original.id,note:reason}
    if(cmd.replacement){
      must(cmd.replacement.id===cmd.id+':corrected'&&simple(cmd.replacement),'Enter a stable, independent replacement movement.')
      return [undo,cmd.replacement]
    }
    return [undo]
  }
  return []
}
export async function planOperation(r:Reader,cmd:Command,expanded:Command[]):Promise<Patch> {
  if(cmd.type==='batch'||cmd.type==='correct'){
    validDay(cmd.day);must(cmd.day<=today(),'Actual correction or batch confirmations cannot be future dated.');key(cmd.id);label(cmd.label)
    const overlay=new Overlay(r)
    for(const step of expanded)overlay.apply(await planWrite(overlay,step))
    if(cmd.type==='correct')overlay.docs.set(cmd.id,{type:'correction',id:cmd.id,original:cmd.entry,reversal:expanded[0].id,replacement:expanded[1]?.id,day:cmd.day,reason:cmd.reason?.trim()||'User corrected posting'})
    return overlay.result()
  }
  if(cmd.type==='receipt-add'||cmd.type==='receipt-remove'){
    validDay(cmd.day);must(cmd.day<=today(),'Receipt history cannot be future dated.');key(cmd.id);key(cmd.attachment);label(cmd.label)
    const entry=await r.entry(cmd.entry);must(entry,'The posting could not be found.')
    const active=entryReceipts(entry)
    const id='receipt-link:'+cmd.attachment
    const old=await r.document<Document>(id)
    if(cmd.type==='receipt-add'){
      must(cmd.receipt===cmd.attachment&&!active.includes(cmd.attachment)&&active.length<20&&!old,'Choose a new attachment (up to twenty per entry).')
      active.push(cmd.attachment)
      return {docs:[{type:'receipt-link',id,entry:entry.id,receipt:cmd.attachment,added:cmd.day}],entry:{...entry,receipt:active[0],receipts:active}}
    }
    must(!cmd.receipt&&active.includes(cmd.attachment),'That receipt is not attached to this entry.')
    const next=active.filter(x=>x!==cmd.attachment)
    return {docs:[{...(old?.type==='receipt-link'?old:{}),type:'receipt-link',id,entry:entry.id,receipt:cmd.attachment,added:old?.type==='receipt-link'?old.added:entry.day,removed:cmd.day}],
      entry:{...entry,receipt:next[0],receipts:next},removeReceipts:[cmd.attachment]}
  }
  return planWrite(r,cmd)
}
