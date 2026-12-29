import type { Ledger } from './repository'
import type { Filters, QueryCursor, QueryResult } from './queries'
import { monthReports, queryEvents } from './queries'
import type { ReportRollup } from './report-scope'
import { VaultAdapter } from './vault'

interface Job<T> { promise:Promise<T>; cancel:()=>void }
export function work(book:Ledger,kind:'events',filters:Filters,cursor?:QueryCursor,limit?:number):Job<QueryResult>
export function work(book:Ledger,kind:'rollups',filters:Filters):Job<ReportRollup[]>
export function work(book:Ledger,kind:'events'|'rollups',filters:Filters,cursor?:QueryCursor,limit?:number):Job<QueryResult|ReportRollup[]> {
  if (!(book.adapter instanceof VaultAdapter)) return {promise:kind==='events'?queryEvents(book,filters,cursor,limit):monthReports(book,filters),cancel:()=>{}}
  const adapter=book.adapter
  const worker=new Worker(new URL('./reports.worker.ts',import.meta.url),{type:'module'})
  let abort:()=>void=()=>{},unsubscribe:()=>void=()=>{}
  const promise=new Promise<QueryResult|ReportRollup[]>((resolve,reject)=>{
    abort=()=>{worker.terminate();unsubscribe();reject(new DOMException('Report cancelled.','AbortError'))}
    unsubscribe=adapter.subscribe(locked=>{if(locked)abort()})
    worker.onmessage=({data})=>{worker.terminate();unsubscribe();if(data.error)reject(new Error(data.error));else adapter.revision().then(revision=>{if(revision!==data.revision)throw new Error('Your ledger changed. Run the report again.');resolve(data.value)}).catch(reject)}
    worker.onerror=()=>{worker.terminate();unsubscribe();reject(new Error('The report worker could not start.'))}
    worker.postMessage({access:(book.adapter as VaultAdapter).access(),kind,filters,cursor,limit})
  })
  return {promise,cancel:abort}
}
