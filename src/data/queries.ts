import type { Account, Entry, EventKind, Rollup, Slice } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { addRollup, monthEnd, must, sum, validDay } from '../domain/math'
import { applyRollup } from '../domain/ledger'
import type { Ledger } from './repository'

export interface Filters {
  from?:string; through?:string; search?:string; account?:string; category?:string; project?:string
  person?:string; kind?:EventKind; order?:'new'|'old'|'amount'
}
export interface QueryCursor { month:number; row?:string }
export interface QueryResult { items:Entry[]; next?:QueryCursor }
function matcher(f:Filters) {
  const search=f.search?.trim().normalize('NFKC').toLocaleLowerCase('en-IN')
  return (e:Entry)=>{
    if (f.from && e.day<f.from || f.through && e.day>f.through) return false
    if (f.account && !e.legs.some(l=>l.account===f.account)) return false
    if (f.category && e.category!==f.category || f.project && e.project!==f.project) return false
    if (f.person && !e.legs.some(x=>x.account===f.person)) return false
    if (f.kind && e.kind!==f.kind) return false
    if (search && ![e.label,e.note,e.merchant,...(e.tags??[])].filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase('en-IN').includes(search)) return false
    return true
  }
}
function monthSet(months:string[],f:Filters) {
  if(f.from) validDay(f.from); if(f.through) validDay(f.through)
  must(!f.from||!f.through||f.from<=f.through,'The report end must be on or after the start.')
  return months.filter(m=>(!f.from||m>=f.from.slice(0,7))&&(!f.through||m<=f.through.slice(0,7))).reverse()
}
export async function queryEvents(book:Ledger,f:Filters,cursor?:QueryCursor):Promise<QueryResult> {
  const months=monthSet((await book.book()).months,f)
  const match=matcher(f); const hits:Entry[]=[]
  let month=cursor?.month??0, row=cursor?.row
  const sorted=f.order==='old'||f.order==='amount'
  // A default page decrypts at most a few bounded batches. Explicit alternative sorts
  // are resolved in the worker over the selected date range, retaining only a small top-k.
  const skip=sorted ? (cursor?.month??0)*50 : 0
  if(sorted) { month=0;row=undefined }
  const compare=(a:Entry,b:Entry) => f.order==='amount' ? b.amount-a.amount || b.day.localeCompare(a.day) || b.id.localeCompare(a.id) : a.day.localeCompare(b.day)||a.id.localeCompare(b.id)
  const keep=skip+51
  let more=false
  for(;month<months.length;month++,row=undefined) {
    do {
      const p=await book.page(months[month],96,row)
      for(const e of p.items) if(match(e)){
        hits.push(e)
        if(!sorted&&hits.length===50) return {items:hits,next:{month,row:e.day.slice(-2)+':'+e.id}}
      }
      if(sorted&&hits.length>keep){more=true;hits.sort(compare);hits.length=keep}
      row=p.next
    } while(row)
  }
  if(sorted){ hits.sort(compare); const next=more||hits.length>skip+50; return {items:hits.slice(skip,skip+50),next:next?{month:Math.floor(skip/50)+1}:undefined} }
  return {items:hits}
}
export async function monthReports(book:Ledger,f:Filters) {
  const months=monthSet((await book.book()).months,f).reverse()
  const result:Rollup[]=[]
  const scoped=Boolean(f.category||f.account||f.project||f.person||f.kind||f.search)
  const match=matcher(f)
  for(const month of months) {
    const whole=!scoped && (!f.from||f.from<=month+'-01') && (!f.through||f.through>=monthEnd(month))
    if(whole) { const roll=await book.month(month); if(roll) result.push(roll); continue }
    const roll=addRollup(month); let marker:string|undefined
    do {
      const p=await book.page(month,96,marker); marker=p.next
      for(const entry of p.items) if(match(entry)) applyRollup(roll,entry)
    }while(marker)
    result.push(roll)
  }
  return result
}
export function balances(a:Account[]) {
  const net=sum(a.map(x=>x.balance))
  const cash=sum(a.filter(x=>liquidKinds.includes(x.kind)).map(x=>x.balance))
  const holdings=sum(a.filter(x=>holdingKinds.includes(x.kind)).map(x=>x.balance))
  const cards=sum(a.filter(x=>x.kind==='card').map(x=>x.balance))
  const loans=sum(a.filter(x=>x.kind==='loan').map(x=>x.balance))
  const receivable=sum(a.filter(x=>x.kind==='person'&&x.balance>0).map(x=>x.balance))
  const payable=sum(a.filter(x=>x.kind==='person'&&x.balance<0).map(x=>-x.balance))
  return {net,cash,holdings,cards,loans,receivable,payable}
}
export function projectSlice(rolls:Rollup[],id:string):Slice {
  const entries=rolls.flatMap(r=>r.projects[id]?[r.projects[id]]:[])
  return {gross:sum(entries.map(r=>r.gross)),own:sum(entries.map(r=>r.own)),recovered:sum(entries.map(r=>r.recovered)),refunded:sum(entries.map(r=>r.refunded)),expected:sum(entries.map(r=>r.expected))}
}
