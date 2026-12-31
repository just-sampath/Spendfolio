import type { Book } from './book'
import type { Deletion, Document, Entry, Obligation, Rewards, Rollup } from '../../src/domain/core/model'

const compact=(o:unknown):unknown=>o&&typeof o==='object'&&!Array.isArray(o)?Object.fromEntries(Object.entries(o).map(([k,v])=>[k,compact(v)] as const).filter(([,v])=>v!==0&&v!==undefined&&!(v&&typeof v==='object'&&!Object.keys(v).length)).sort(([a],[b])=>a<b?-1:1)):o
const byText=(a:unknown,b:unknown)=>JSON.stringify(a)<JSON.stringify(b)?-1:1
/** Everything a book holds that counts: balances, bills, schedules, claims, open
 * debts, points, months and each live entry with all of its links. A restored
 * entry gets a new id, so it is read here under the id it had before. A debt's
 * wording is left out: it follows the entry only when the entry is recorded. */
export function figures(b:Book){
  const all=<T>(store:'documents'|'entries'|'months')=>[...b.adapter.records.get(store)!.values()] as T[]
  const first=new Map(all<Document>('documents').filter((d):d is Deletion=>d.type==='deletion'&&Boolean(d.restored)).map(d=>[d.restored!,d.entry]))
  const known=<T>(value:T):T=>{
    let text=JSON.stringify(value)
    for(let i=0;i<=first.size&&[...first.keys()].some(id=>text.includes(id));i++)for(const [now,then] of first)text=text.replaceAll(now,then)
    return JSON.parse(text.replace(/share:\d+:/g,'share:')) as T
  }
  const docs=all<Document>('documents'),entries=all<Entry>('entries').filter(e=>!e.hidden&&!e.voided)
  const records=(...types:Document['type'][])=>docs.filter(d=>types.includes(d.type)&&!(d.type==='claim'&&d.reversed)).map(d=>compact(known(d))).sort(byText)
  const points:Record<string,number>={};for(const d of docs)if(d.type==='reward'){const row=d as Rewards,at=row.card+' '+row.date;points[at]=(points[at]??0)+row.points}
  return {
    accounts:records('account'),bills:records('statement'),schedules:records('subscription','holding'),plans:records('plan','reserve'),claims:records('claim'),
    debts:docs.filter((d):d is Obligation=>d.type==='obligation'&&d.remaining!==0).map(({label:_label,...d})=>compact(known(d))).sort(byText),points:compact(points),
    receipts:docs.filter(d=>d.type==='receipt-link'&&!d.removed).map(d=>known(d)).sort(byText),
    months:all<Rollup>('months').map(compact).sort(byText),entries:entries.map(e=>compact(known(e))).sort(byText),
  }
}
