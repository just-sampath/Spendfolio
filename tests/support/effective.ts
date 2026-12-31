import type { Entry } from '../../src/domain/core/model'
import type { Filters } from '../../src/data/core/queries'

/** The entries that count, read straight from the journal: neither a deleted entry
 * nor one that was corrected or taken back on its own date, with its cancelling half. */
export function effective(entries:readonly Entry[]){
  const at=new Map(entries.map(e=>[e.id,e])),gone=new Set<string>()
  for(const e of entries)if(e.kind==='reversal'&&at.get(e.linked!)!.day===e.day){gone.add(e.id);gone.add(e.linked!)}
  return entries.filter(e=>!gone.has(e.id))
}
const text=(s:string|undefined)=>(s??'').trim().toLowerCase()
/** Whether a filter shows an entry, written out plainly to check the indexed search. */
export function shows(entries:readonly Entry[]){
  const at=new Map(entries.map(e=>[e.id,e]))
  return (e:Entry,f:Filters)=>{
    let merchant=e.merchant;const tags=[...e.tags??[]]
    // Money that came back goes under the names of what it gives back.
    for(let x=e;x.kind==='refund'||x.kind==='reversal';){x=at.get(x.linked!)!;merchant||=x.merchant;tags.push(...x.tags??[])}
    return (!f.from||e.day>=f.from)&&(!f.through||e.day<=f.through)&&(!f.kind||e.kind===f.kind)&&(!f.merchant||text(merchant)===text(f.merchant))&&(!f.tag||tags.some(t=>text(t)===text(f.tag)))
      &&(!f.search||[e.label,e.note,merchant,...tags].some(x=>text(x).includes(text(f.search))))&&(!f.category||e.category===f.category)
      &&(!f.project||e.project===f.project||Boolean(e.projectSettlements?.some(x=>x.project===f.project)))&&(!f.person||e.legs.some(l=>l.account===f.person))
      &&(!f.accounts?.length||e.legs.some(l=>f.accounts!.includes(l.account)))
  }
}
const add=(list:number[])=>list.reduce((n,x)=>n+x,0)
export const totals=(rows:readonly {spend:number;income:number;refund:number;cashback:number;cashIn:number;cashOut:number}[],entries:number)=>
  ({entries,...Object.fromEntries((['spend','income','refund','cashback','cashIn','cashOut'] as const).map(k=>[k,add(rows.map(r=>r[k]))]))})
