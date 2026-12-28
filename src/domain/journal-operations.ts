import type { Command, Deletion, Document, Entry, Patch, ReceiptLink, Reader, Rollup, Id, SimpleCommand, Statement, Subscription, Holding } from './model'
import { must, validDay, label, key, remainingBill, today } from './math'
import { planWrite, undoable } from './ledger'
import { live } from './statements'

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
  async movements(account:Id,from:string,through:string){
    const moved=(e:Entry)=>e.day>=from&&e.day<=through&&e.legs.some(l=>l.account===account)
    const rows=new Map((await this.base.movements(account,from,through)).map(e=>[e.id,e]))
    for(const e of this.entries.values())if(moved(e))rows.set(e.id,e)
    return structuredClone([...rows.values()])
  }
  recorded(id:Id){return this.base.recorded?.(id)??Promise.resolve(undefined)}
  apply(p:Patch){
    for(const d of p.docs)this.docs.set(d.id,d)
    for(const e of p.entries??(p.entry?[p.entry]:[]))this.entries.set(e.id,e)
    for(const r of p.rollups??(p.rollup?[p.rollup]:[]))this.rollups.set(r.month,r)
  }
  result():Patch {return {docs:[...this.docs.values()],entries:[...this.entries.values()],rollups:[...this.rollups.values()]}}
}
export const RESTORE_DAYS=30
/** The last day on which a deleted entry can be brought back. */
export const restorableUntil=(day:string)=>new Date(Date.parse(day+'T00:00:00Z')+RESTORE_DAYS*86_400_000).toISOString().slice(0,10)
const simple=(c:SimpleCommand,renewal=false)=>['purchase','income','transfer','adjustment','valuation'].includes(c.type)&&!c.receipt&&!(c.type==='purchase'&&!renewal&&(c.subscription||c.holding))
/** Why an entry was corrected, as the journal keeps it. */
export const correctionReason=(cmd:{reason?:string})=>cmd.reason?.trim()||'User corrected posting'
/** Bring a deleted entry back by recording its original command again, with the
 * wording it had when it was deleted. Bills and schedules may have moved since. */
async function replay(r:Reader,id:Id,entry:Entry):Promise<Command>{
  const original=await r.recorded?.(entry.id);must(original,'This older entry has no saved command, so record it again by hand.')
  const {receipt:_receipt,manual:_manual,...rest}=original
  const wording={id,day:entry.day,label:entry.label,time:entry.time,note:entry.note,merchant:entry.merchant,tags:entry.tags}
  const usable=async(id:Id|undefined)=>{const s=id?await r.document<Statement>(id):undefined;return s&&live(s)?s:undefined}
  if(entry.kind==='adjustment'||entry.kind==='valuation'){
    const leg=entry.legs.find(l=>!l.account.startsWith('@'))!
    return {...wording,type:entry.kind,account:leg.account,amount:leg.delta}
  }
  const command={...rest,...wording} as Command
  if(command.type==='purchase'){
    if(entry.nextCycle?.length)command.nextCycle=entry.nextCycle;else delete command.nextCycle
    const linked=command.subscription??command.holding
    if(linked){
      const d=await r.document<Subscription|Holding>(linked),due=command.subscriptionDue??command.holdingDue
      if(command.pastRenewal||!d||d.next!==due||d.type==='subscription'&&d.status!=='active')command.pastRenewal=true
    }
  }
  if(command.type==='card-payment'){
    const s=await usable(entry.statement)
    if(s&&s.close<=entry.day)command.statement=s.id;else delete command.statement
  }
  if(command.type==='cashback'){
    command.purchase=entry.linked
    const s=await usable(entry.statementCredit?.id)
    if(entry.statementCredit&&s&&s.close<=entry.day&&entry.statementCredit.amount<=remainingBill(s))command.statementCredit=entry.statementCredit
    else delete command.statementCredit
  }
  return command
}
export async function expandedCommands(r:Reader,cmd:Command):Promise<Command[]>{
  if(cmd.type==='batch'){
    must(cmd.postings.length>=1&&cmd.postings.length<=25,'Batch entry supports 1–25 manually recorded movements.')
    for(const [i,post] of cmd.postings.entries())must(post.id===cmd.id+':'+i&&simple(post),'Use stable, simple manual posting identifiers in the batch; add receipts after saving.')
    return cmd.postings
  }
  if(cmd.type==='correct'){
    const original=await r.entry(cmd.entry);must(original,'Choose an existing posting to correct.')
    const reason=correctionReason(cmd);label(reason,2000)
    const undo:Command={type:'reversal',id:cmd.id+':reversal',day:original.day,...(original.time===undefined?{}:{time:original.time}),label:'Correction of '+original.label.slice(0,82),entry:original.id,note:reason,how:'corrected'}
    if(cmd.replacement){
      must(cmd.replacement.id===cmd.id+':corrected'&&simple(cmd.replacement,original.kind==='purchase'&&Boolean(original.linked)),'Enter a stable, independent replacement movement.')
      return [undo,cmd.replacement]
    }
    return [undo]
  }
  if(cmd.type==='delete'){
    const original=await r.entry(cmd.entry);must(original&&!original.voided,'That entry was already deleted or corrected.')
    must(undoable.has(original.kind),'This entry was posted by your bank or a repayment plan, so it cannot be deleted.')
    must(original.kind==='adjustment'||original.kind==='valuation'||await r.recorded?.(original.id),'This entry came from an older backup that did not keep enough to restore it later. Correct or reverse it instead.')
    return [{type:'reversal',id:cmd.id+':reversal',day:original.day,...(original.time===undefined?{}:{time:original.time}),label:'Deleted: '+original.label.slice(0,90),entry:original.id,how:'deleted'}]
  }
  if(cmd.type==='restore'){
    const d=await r.document<Deletion>('deletion:'+cmd.entry);must(d&&!d.restored,'That entry is not in your deleted entries.')
    must(cmd.day<=restorableUntil(d.day),'The 30 days to restore this entry have passed.')
    const original=await r.entry(cmd.entry);must(original,'That entry could not be found.')
    return [await replay(r,cmd.id+':restored',original)]
  }
  return []
}
export async function planOperation(r:Reader,cmd:Command,expanded:Command[]):Promise<Patch> {
  if(cmd.type==='batch'||cmd.type==='correct'||cmd.type==='delete'||cmd.type==='restore'){
    validDay(cmd.day);must(cmd.day<=today(),'Actual correction or batch confirmations cannot be future dated.');key(cmd.id);label(cmd.label)
    const overlay=new Overlay(r)
    for(const step of expanded)overlay.apply(await planWrite(overlay,step))
    if(cmd.type==='correct')overlay.docs.set(cmd.id,{type:'correction',id:cmd.id,original:cmd.entry,reversal:expanded[0].id,replacement:expanded[1]?.id,day:cmd.day,reason:correctionReason(cmd)})
    if(cmd.type==='delete'){const id='deletion:'+cmd.entry;overlay.docs.set(id,{type:'deletion',id,entry:cmd.entry,reversal:expanded[0].id,day:cmd.day})}
    if(cmd.type==='restore'){
      const id='deletion:'+cmd.entry,d=(await overlay.document<Deletion>(id))!,next=expanded[0].id
      overlay.docs.set(id,{...d,restored:next})
      // Receipts follow the entry that counts.
      const original=(await overlay.entry(cmd.entry))!,restored=overlay.entries.get(next),receipts=entryReceipts(original)
      if(restored&&receipts.length){
        for(const receipt of receipts){const link=await overlay.document<ReceiptLink>('receipt-link:'+receipt);if(link)overlay.docs.set(link.id,{...link,entry:next})}
        overlay.entries.set(next,{...restored,receipt:receipts[0],receipts})
        overlay.entries.set(original.id,{...original,receipt:undefined,receipts:[]})
      }
    }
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
