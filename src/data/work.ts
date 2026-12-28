import type { Ledger } from './repository'
import type { Filters, QueryCursor, QueryResult } from './queries'
import { monthReports, queryEvents } from './queries'
import type { Rollup } from '../domain/model'
import { VaultAdapter } from './vault'

interface Job<T> { promise:Promise<T>; cancel:()=>void }
export function work(book:Ledger,kind:'events',filters:Filters,cursor?:QueryCursor):Job<QueryResult>
export function work(book:Ledger,kind:'rollups',filters:Filters):Job<Rollup[]>
export function work(book:Ledger,kind:'events'|'rollups',filters:Filters,cursor?:QueryCursor):Job<QueryResult|Rollup[]> {
  if (!(book.adapter instanceof VaultAdapter)) return {promise:kind==='events'?queryEvents(book,filters,cursor):monthReports(book,filters),cancel:()=>{}}
  const worker=new Worker(new URL('./reports.worker.ts',import.meta.url),{type:'module'})
  let abort:()=>void=()=>{}
  const promise=new Promise<QueryResult|Rollup[]>((resolve,reject)=>{
    abort=()=>{worker.terminate();reject(new DOMException('Report cancelled.','AbortError'))}
    worker.onmessage=({data})=>{worker.terminate();if(data.error)reject(new Error(data.error));else resolve(data.value)}
    worker.onerror=()=>{worker.terminate();reject(new Error('The report worker could not start.'))}
    worker.postMessage({access:(book.adapter as VaultAdapter).access(),kind,filters,cursor})
  })
  return {promise,cancel:abort}
}
