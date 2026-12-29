import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { afterClose, onNextBill, type MovementCycle } from '../data/card-activity'
import type { Filters, QueryCursor } from '../data/queries'
import { work } from '../data/work'
import type { Entry } from '../domain/model'
import { dateName, fmt, sum } from '../domain/math'
import { Empty, EntryList, entryNames, errorText, Money, ReadNotice, voidedAs, voidedNames } from './common'
import type { ScreenProps } from './types'
import { useRollupRead } from './rollup-read'

export function QueryRows(props:{p:ScreenProps;filters:Filters;empty?:string;totals?:boolean;movementAccount?:string;movementCycle?:MovementCycle}){
  const scope=JSON.stringify(props.filters)
  return <>
    {props.totals&&<QueryTotals p={props.p} filters={props.filters} scope={scope}/>}
    <QueryPage key={scope+':'+props.p.rev} {...props}/>
  </>
}
function QueryTotals({p,filters,scope}:{p:ScreenProps;filters:Filters;scope:string}){
  const read=useRollupRead(p.ledger,scope,p.rev,(filters.account||filters.accounts?.length)?{...filters,report:true}:filters)
  const aggregate=read.value
  return <>
    <ReadNotice read={read} loading="Working out totals…" updating="Updating totals…"/>
    {aggregate&&<div className="matched-summary" role="status"><strong>{sum(aggregate.map(row=>row.entries))} matched entries</strong><span>Own spending {fmt(sum(aggregate.map(row=>row.spend)))} · Income {fmt(sum(aggregate.map(row=>row.income)))} · Cash in {fmt(sum(aggregate.map(row=>row.cashIn)))} · Cash out {fmt(sum(aggregate.map(row=>row.cashOut)))}<small>All matches, not just the displayed page. Refunds reduce personal spending. Entries you corrected or took back on their own date stay listed, but are not counted.</small></span></div>}
  </>
}
function QueryPage({p,filters,empty='No matching entries',movementAccount,movementCycle}:{p:ScreenProps;filters:Filters;empty?:string;movementAccount?:string;movementCycle?:MovementCycle}) {
  const key=JSON.stringify(filters)
  const [rows,setRows]=useState<Entry[]>([])
  const [next,setNext]=useState<QueryCursor>()
  const [cursor,setCursor]=useState<QueryCursor>()
  const [loading,setLoading]=useState(true)
  const [failure,setFailure]=useState('')
  useEffect(()=>{setRows([]);setNext(undefined);setCursor(undefined);setFailure('')},[key,p.rev])
  useEffect(()=>{
    setLoading(true);setFailure('')
    let alive=true
    let cancel:(()=>void)|undefined
    const timer=setTimeout(()=>{
      const operation=work(p.ledger,'events',JSON.parse(key) as Filters,cursor)
      cancel=operation.cancel
      operation.promise.then(d=>{
        if(!alive)return
        setRows(prev=>cursor?[...prev,...d.items]:d.items);setNext(d.next);setLoading(false)
      }).catch(e=>{if(alive){setFailure(errorText(e));setLoading(false)}})
    },160)
    return()=>{alive=false;clearTimeout(timer);cancel?.()}
  },[key,p.ledger,p.rev,cursor])
  return <>
    {failure&&<p className="notice error" role="alert">{failure}</p>}
    {rows.length>0&&movementAccount&&<ul className="simple-list card-movements" aria-label={movementCycle?'Card statement movements':'Card account movements'}>{rows.map(e=>{const delta=sum(e.legs.filter(l=>l.account===movementAccount).map(l=>l.delta)),gone=voidedAs(e,p.data.voided);return <li key={e.id}><button className={'cycle-movement '+(gone?'voided':'')} onClick={()=>p.inspect(e)}><span><strong>{e.label}</strong><small>{dateName(e.day,true)}{e.time?' · '+e.time:''} · {entryNames[e.kind]}{afterClose(e,movementCycle?.after)?' · After statement close':onNextBill(e,movementAccount)?' · On the next bill':''}{gone?' · '+voidedNames[gone]:''}</small></span><Money value={delta} className={delta>0?'positive':''}/><ChevronRight size={15}/></button></li>})}</ul>}
    {rows.length>0&&!movementAccount&&<EntryList items={rows} accounts={p.data.accounts} categories={p.data.catalog.categories} inspect={p.inspect} voided={p.data.voided}/>}
    {!rows.length&&!loading&&!failure&&<Empty title={empty} description="Entries that match this view will appear here."/>}
    <div className="query-foot" aria-live="polite">{loading?'Reading the ledger…':rows.length>0?rows.length+' entries shown':''}
      {next&&!loading&&<button className="button secondary" onClick={()=>setCursor(next)}>Load more</button>}</div>
  </>
}
