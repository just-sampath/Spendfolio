import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { balances } from '../data/queries'
import type { Account, Reconciliation } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { dateName, fmt } from '../domain/math'
import { Add, AccountIcon, accountLabels, Badge, Empty, Field, Money, Panel, Section } from './common'
import { CheckRecord } from './entry-parts'
import type { ScreenProps } from './types'

function AccountRows({p,accounts,actions=true}:{p:ScreenProps;accounts:Account[];actions?:boolean}) {
  return <ul className="record-list">{accounts.map(a=><li key={a.id}>
    <span className="squared"><AccountIcon account={a.kind}/></span>
    <div><strong>{a.name}</strong><small>{a.institution??accountLabels[a.kind]}{a.lastFour?' · •• '+a.lastFour:''}</small></div>
    <Money value={a.balance} className={a.balance<0?'negative':''}/>
    {actions&&<div className="account-actions"><button className="text-button" onClick={()=>p.navigate('activity',{account:a.id})}>History</button>{!a.archived&&!a.institution?.startsWith('Card EMI')&&<button className="button small secondary" onClick={()=>p.open({kind:'reconcile',account:a.id})}>Reconcile</button>}<button className="button small secondary" onClick={()=>p.open({kind:'account',id:a.id})} aria-label={'Edit '+a.name}>Edit</button></div>}
  </li>)}</ul>
}
export function Accounts(p:ScreenProps) {
  const active=p.data.accounts.filter(a=>!a.archived)
  const [auditAccount,setAuditAccount]=useState(''),[audit,setAudit]=useState<Reconciliation[]>([])
  useEffect(()=>{if(!auditAccount){setAudit([]);return}let alive=true;p.ledger.related<Reconciliation>('reconciliation','account',auditAccount).then(r=>{if(alive)setAudit(r.sort((a,b)=>b.day.localeCompare(a.day)))}).catch(()=>{});return()=>{alive=false}},[auditAccount,p.ledger,p.rev])
  const b=balances(active)
  const groups=[{title:'Money you can use',items:active.filter(a=>liquidKinds.includes(a.kind))},{title:'Credit cards',items:active.filter(a=>a.kind==='card'),route:'cards' as const},{title:'Loans',items:active.filter(a=>a.kind==='loan'),route:'plans' as const},{title:'Savings and property',items:active.filter(a=>holdingKinds.includes(a.kind)),route:'holdings' as const},{title:'Archived accounts',items:p.data.accounts.filter(a=>a.archived&&a.kind!=='person')}]
  return <>
    <Section eyebrow="YOUR BALANCE SHEET" title="Accounts." description="Bank accounts, wallets, cash and everything else you keep a balance in." action={<Add label="New account" click={()=>p.open({kind:'account'})}/>}/>
    <div className="number-band"><div><small>Liquid</small><Money value={b.cash}/></div><div><small>Holdings</small><Money value={b.holdings}/></div><div><small>Debt balances</small><Money value={b.cards+b.loans}/></div><div><small>People, net</small><Money value={b.receivable-b.payable}/></div></div>
    <div className="collection">{groups.map(g=><Panel key={g.title} title={g.title} action={g.route?<button className="text-button" onClick={()=>p.navigate(g.route)}>Open {g.title.toLowerCase()} <ChevronRight size={14}/></button>:g.items.length?<Badge>{g.items.length} accounts</Badge>:undefined}>
      {g.items.length?<AccountRows p={p} accounts={g.items}/>:<Empty title={'No '+g.title.toLowerCase()+' yet'} description="Add the accounts you want to include in your money book."/>}
    </Panel>)}</div>
    <Panel className="separate" title="Reconciliation history" action={<Field label="Account"><select value={auditAccount} onChange={e=>setAuditAccount(e.target.value)}><option value="">Choose account…</option>{p.data.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}>
      {audit.length?<ul className="simple-list">{audit.map(a=><CheckRecord key={a.id} p={p} record={a} title={dateName(a.day,true)+' · Confirmed '+fmt(a.reported)} detail={a.note} open="Adjustment"/>)}</ul>:<p className="muted">Select an account to see recorded checks, including checks with no difference.</p>}
    </Panel>
  </>
}
