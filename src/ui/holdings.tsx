import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import type { Reconciliation } from '../domain/model'
import { holdingKinds } from '../domain/model'
import { dateName, fmt, sum } from '../domain/math'
import { Add, AccountIcon, accountLabels, Badge, Empty, Money, Panel, Section } from './common'
import { CheckRecord } from './entry-parts'
import type { ScreenProps } from './types'

export function Holdings(p:ScreenProps) {
  const holdings=p.data.accounts.filter(a=>holdingKinds.includes(a.kind)&&!a.archived)
  const [valuationAccount,setValuationAccount]=useState(''),[valuations,setValuations]=useState<Reconciliation[]>([])
  useEffect(()=>{if(!valuationAccount){setValuations([]);return}let alive=true;p.ledger.related<Reconciliation>('reconciliation','account',valuationAccount).then(rows=>{if(alive)setValuations(rows.filter(r=>r.mode==='valuation').sort((a,b)=>b.day.localeCompare(a.day)||a.id.localeCompare(b.id)))}).catch(()=>{});return()=>{alive=false}},[valuationAccount,p.ledger,p.rev])
  return <>
    <Section eyebrow="LONG-TERM MONEY" title="Holdings." description="Manual valuations and schedules for investments, fixed deposits and insurance." action={<Add label="New holding account" click={()=>p.open({kind:'account',entryKind:'investment'})}/>}/>
    <div className="number-band halved"><div><small>Combined holding value</small><Money value={sum(holdings.map(h=>h.balance))}/></div><div><small>Scheduled items</small><strong>{p.data.holdings.filter(h=>h.next).length}</strong></div></div>
    <Panel title="Holdings accounts" action={<button className="text-button" onClick={()=>p.open({kind:'holding'})}><Plus size={17}/> Add schedule</button>}>
      {!holdings.length?<Empty title="No holdings" description="Add an investment, deposit or insurance account to start tracking it."/>:<ul className="record-list">{holdings.map(a=><li key={a.id}><span className="squared"><AccountIcon account={a.kind}/></span><div><strong>{a.name}</strong><small>{accountLabels[a.kind]}</small></div>
        <Money value={a.balance}/><div className="account-actions"><button className="text-button" onClick={()=>setValuationAccount(a.id)}>Valuation records</button><button className="text-button" onClick={()=>p.navigate('activity',{account:a.id,kind:'valuation'})}>History</button><button className="button small secondary" onClick={()=>p.open({kind:'entry',entryKind:'valuation',account:a.id})}>Valuation</button></div></li>)}</ul>}
    </Panel>
    {valuationAccount&&<Panel className="separate" title={'Valuation records · '+holdings.find(a=>a.id===valuationAccount)?.name} action={<button className="text-button" onClick={()=>setValuationAccount('')}>Hide records</button>}>
      {valuations.length?<ul className="simple-list">{valuations.map(v=><CheckRecord key={v.id} p={p} record={v} title={dateName(v.day,true)+' · '+fmt(v.reported)} detail={'Previous recorded value '+fmt(v.before)+' · '+v.note} open="Open posting"/>)}</ul>:<p className="muted">No absolute valuations recorded for this account.</p>}
    </Panel>}
    <Panel className="separate" title="Maturities & premium dates">
      {!p.data.holdings.length?<Empty title="No schedule recorded" description="Add statements, maturity dates, expected amounts and manual premium dates."/>:<ul className="statement-list">{p.data.holdings.map(h=><li key={h.id}>
        <div><strong>{h.name}</strong><small>{h.note??p.data.accounts.find(a=>a.id===h.account)?.name}</small>{h.lastPaid&&<small>Last premium paid {dateName(h.lastPaid,true)}</small>}</div>
        <Badge>{h.next?dateName(h.next,true):'No date'}</Badge><div className="right"><Money value={h.expected??0}/><small>{h.cadence??'Manual'}</small></div><div className="inline-actions">{p.data.accounts.find(a=>a.id===h.account)?.kind==='insurance'&&<><button className="text-button" onClick={()=>p.navigate('activity',{linked:h.id})}>Premium history</button>{h.next&&<button className="button small primary" onClick={()=>p.open({kind:'entry',entryKind:'purchase',holding:h.id})}>Record premium</button>}</>}<button className="button small secondary" onClick={()=>p.open({kind:'holding',id:h.id})}>Edit</button></div></li>)}</ul>}
    </Panel>
  </>
}
