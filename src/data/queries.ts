import type { Account, Entry, EventKind, Rollup, Slice } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { addRollup, canonical, monthEnd, must, sum, validDay } from '../domain/math'
import { applyRollup } from '../domain/ledger'
import type { Ledger } from './repository'
import { normal, term } from './references'

export interface Filters {
  from?:string; through?:string; search?:string; account?:string; category?:string; project?:string
  person?:string; kind?:EventKind; order?:'new'|'old'|'amount'; merchant?:string; tag?:string; linked?:string
}
export interface QueryCursor { month:number; row?:string; identity:string; revision:number; filters:string; last?:Pick<Entry,'id'|'day'|'amount'> }
export interface QueryResult { items:Entry[]; next?:QueryCursor }
const lex=(a:string,b:string)=>a===b?0:a<b?-1:1
function matcher(f:Filters) {
  const search=f.search?normal(f.search):undefined
  return (e:Entry)=>{
    if(f.from&&e.day<f.from||f.through&&e.day>f.through)return false
    if(f.account&&!e.legs.some(l=>l.account===f.account)||f.person&&!e.legs.some(l=>l.account===f.person))return false
    if(f.category&&f.category!=='all'&&e.category!==f.category||f.project&&e.project!==f.project&&!e.projectSettlements?.some(x=>x.project===f.project)||f.kind&&e.kind!==f.kind||f.linked&&e.linked!==f.linked)return false
    if(f.merchant&&normal(e.merchant??'')!==normal(f.merchant)||f.tag&&!(e.tags??[]).some(t=>normal(t)===normal(f.tag!)))return false
    return !search||normal([e.label,e.note,e.merchant,...(e.tags??[])].filter(Boolean).join(' ')).includes(search)
  }
}
function monthSet(months:string[],f:Filters) {
  if(f.from)validDay(f.from);if(f.through)validDay(f.through)
  must(!f.from||!f.through||f.from<=f.through,'The report end must be on or after the start.')
  return months.filter(m=>(!f.from||m>=f.from.slice(0,7))&&(!f.through||m<=f.through.slice(0,7))).reverse()
}
export async function narrowest(book:Ledger,month:string,f:Filters){
  const choices:string[]=[]
  for(const [field,value] of Object.entries({account:f.account,project:f.project,category:f.category==='all'?undefined:f.category,kind:f.kind,merchant:f.merchant,tag:f.tag,linked:f.linked}))if(value)choices.push(term(field,value))
  if(f.person)choices.push(term('account',f.person))
  const unique=[...new Set(choices)]
  if(!unique.length)return undefined
  const counts=await Promise.all(unique.map(async key=>({key,count:await book.count(month,key)})))
  counts.sort((a,b)=>a.count-b.count||lex(a.key,b.key))
  return counts[0].key
}
export async function queryEvents(book:Ledger,f:Filters,cursor?:QueryCursor):Promise<QueryResult> {
  const revision=await book.adapter.revision(),identity=book.adapter.identity(),filters=canonical(f)
  if(cursor)must(cursor.identity===identity&&cursor.revision===revision&&cursor.filters===filters,'This result changed. Restart the report from its first page.')
  const check=async()=>must(revision===await book.adapter.revision(),'The ledger changed; rerun this report.')
  const months=monthSet((await book.book()).months,f),old=f.order==='old',amount=f.order==='amount'
  if(old)months.reverse()
  const match=matcher(f);const hits:Entry[]=[]
  const compare=(a:Pick<Entry,'id'|'day'|'amount'>,b:Pick<Entry,'id'|'day'|'amount'>)=>b.amount-a.amount||lex(b.day,a.day)||lex(b.id,a.id)
  for(let i=amount?0:cursor?.month??0;i<months.length;i++){
    const reference=await narrowest(book,months[i],f)
    let row=!amount&&i===cursor?.month?cursor.row:undefined
    do{
      const p=await book.page(months[i],96,row,reference,old?'next':'prev');row=p.next
      for(const e of p.items)if(match(e)&&(!amount||!cursor?.last||compare(e,cursor.last)>0)){
        hits.push(e)
        if(!amount&&hits.length===50){
          await check()
          return {items:hits,next:{month:i,row:e.day.slice(-2)+':'+e.id,identity,revision,filters}}
        }
      }
      if(amount&&hits.length>51){hits.sort(compare);hits.length=51}
      await check()
    }while(row)
  }
  await check()
  if(amount){hits.sort(compare);return {items:hits.slice(0,50),next:hits.length>50?{month:0,last:hits[49],identity,revision,filters}:undefined}}
  return {items:hits}
}
export async function monthReports(book:Ledger,f:Filters) {
  const revision=await book.adapter.revision()
  const months=monthSet((await book.book()).months,f).reverse(),result:Rollup[]=[]
  const scoped=Boolean(f.category&&f.category!=='all'||f.account||f.project||f.person||f.kind||f.search||f.merchant||f.tag||f.linked)
  const match=matcher(f)
  for(const month of months) {
    const whole=!scoped&&(!f.from||f.from<=month+'-01')&&(!f.through||f.through>=monthEnd(month))
    if(whole){const roll=await book.month(month);if(roll)result.push(roll);continue}
    const roll=addRollup(month),reference=await narrowest(book,month,f);let marker:string|undefined
    do{
      const p=await book.page(month,96,marker,reference);marker=p.next
      for(const entry of p.items)if(match(entry))applyRollup(roll,entry)
      must(revision===await book.adapter.revision(),'The ledger changed; rerun this report.')
    }while(marker)
    result.push(roll)
  }
  must(revision===await book.adapter.revision(),'The ledger changed; rerun this report.');return result
}
export function balances(a:Account[]) {
  const net=sum(a.map(x=>x.balance))
  const cash=sum(a.filter(x=>liquidKinds.includes(x.kind)).map(x=>x.balance))
  const holdings=sum(a.filter(x=>holdingKinds.includes(x.kind)).map(x=>x.balance))
  const cards=sum(a.filter(x=>x.kind==='card').map(x=>x.balance))
  const loans=sum(a.filter(x=>x.kind==='loan').map(x=>x.balance))
  const receivable=sum(a.filter(x=>x.kind==='person').map(x=>x.receivable??Math.max(0,x.balance)))
  const payable=sum(a.filter(x=>x.kind==='person').map(x=>x.payable??Math.max(0,-x.balance)))
  return {net,cash,holdings,cards,loans,receivable,payable}
}
export function projectSlice(rolls:Rollup[],id:string):Slice {
  const entries=rolls.flatMap(r=>r.projects[id]?[r.projects[id]]:[])
  return {gross:sum(entries.map(r=>r.gross)),own:sum(entries.map(r=>r.own)),recovered:sum(entries.map(r=>r.recovered)),refunded:sum(entries.map(r=>r.refunded)),expected:sum(entries.map(r=>r.expected))}
}
