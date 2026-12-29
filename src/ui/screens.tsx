import { CardStatementImports } from './statement-import'
import { CardClosingPreference } from './statement-settings'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownLeft, ArrowDownToLine, ArrowUpRight, BarChart3, CalendarDays, ChevronRight, CreditCard,
  FileText, Globe2, ListFilter, MapPin, Plus, Search, SlidersHorizontal, Wallet,
} from 'lucide-react'
import { balances, monthRolls, projectSlice } from '../data/queries'
import { afterClose, cardMovementSelection, onNextBill, type MovementCycle } from '../data/card-activity'
import type { Filters, QueryCursor } from '../data/queries'
import { allMeasures } from '../data/report-scope'
import type { ReportMeasure, ReportRollup } from '../data/report-scope'
import { work } from '../data/work'
import type { Account, Entry, Rollup, Claim, Obligation, Reconciliation, ScheduleRevision } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { dateName, dayInRange, FIRST_DAY, fmt, installmentDue, LAST_DAY, monthEnd, monthName, newId, principalLeft, remainingBill, remainingMinimum, roundingAccepted, statementDifference, sum, trailingSixMonths } from '../domain/math'
import { billTotal, cardQuote, expectedRow, offerNames } from '../domain/card-emi'
import { balanceAt } from '../domain/ledger'
import { openShare } from '../domain/obligations'
import { billTotals } from '../domain/statements'
import { movedIssuerCharges, placedClosingLedger, placedMovements, sourcePlacements } from '../domain/statement-attribution'
import { AccountIcon, accountLabels, Badge, CategoryIcon, Empty, EntryList, entryNames, errorText, Field, LedgerSum, Money, Panel, Section, voidedAs, voidedNames } from './common'
import { CheckRecord, ClosingDayPayments, Confirm, RecentlyDeleted, ReleasedFromBill } from './entry-parts'
import { reminderState } from './reminders'
import { iconStyle } from './tint'
import type { ScreenProps } from './types'
import { Bars } from './overview'
import { MonthInput } from './month-control'

function Add({label,click}:{label:string;click:()=>void}) {
  return <button className="button primary" onClick={click}><Plus size={18}/>{label}</button>
}
function QueryRows(props:{p:ScreenProps;filters:Filters;empty?:string;totals?:boolean;movementAccount?:string;movementCycle?:MovementCycle}){return <QueryPage key={JSON.stringify(props.filters)+':'+props.p.rev} {...props}/>}
function QueryPage({p,filters,empty='No matching entries',totals=false,movementAccount,movementCycle}:{p:ScreenProps;filters:Filters;empty?:string;totals?:boolean;movementAccount?:string;movementCycle?:MovementCycle}) {
  const key=JSON.stringify(filters)
  const [rows,setRows]=useState<Entry[]>([])
  const [next,setNext]=useState<QueryCursor>()
  const [cursor,setCursor]=useState<QueryCursor>()
  const [loading,setLoading]=useState(true)
  const [failure,setFailure]=useState(''),[aggregate,setAggregate]=useState<Rollup[]>([])
  useEffect(()=>{
    if(!totals)return
    let alive=true;const job=work(p.ledger,'rollups',(filters.account||filters.accounts?.length)?{...filters,report:true}:filters)
    job.promise.then(r=>{if(alive)setAggregate(r)}).catch(e=>{if(alive)setFailure(errorText(e))})
    return()=>{alive=false;job.cancel()}
  },[p.ledger,key,p.rev,totals])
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
    {totals&&<div className="matched-summary" role="status"><strong>{sum(aggregate.map(r=>r.entries))} matched entries</strong><span>Own spending {fmt(sum(aggregate.map(r=>r.spend)))} · Income {fmt(sum(aggregate.map(r=>r.income)))} · Cash in {fmt(sum(aggregate.map(r=>r.cashIn)))} · Cash out {fmt(sum(aggregate.map(r=>r.cashOut)))}<small>All matches, not just the displayed page. Refunds reduce personal spending. Entries you corrected or took back on their own date stay listed, but are not counted.</small></span></div>}
    {failure&&<p className="notice error" role="alert">{failure}</p>}
    {rows.length>0&&movementAccount&&<ul className="simple-list card-movements" aria-label={movementCycle?'Card statement movements':'Card account movements'}>{rows.map(e=>{const delta=sum(e.legs.filter(l=>l.account===movementAccount).map(l=>l.delta)),gone=voidedAs(e,p.data.voided);return <li key={e.id}><button className={'cycle-movement '+(gone?'voided':'')} onClick={()=>p.inspect(e)}><span><strong>{e.label}</strong><small>{dateName(e.day,true)}{e.time?' · '+e.time:''} · {entryNames[e.kind]}{afterClose(e,movementCycle?.after)?' · After statement close':onNextBill(e,movementAccount)?' · On the next bill':''}{gone?' · '+voidedNames[gone]:''}</small></span><Money value={delta} className={delta>0?'positive':''}/><ChevronRight size={15}/></button></li>})}</ul>}
    {rows.length>0&&!movementAccount&&<EntryList items={rows} accounts={p.data.accounts} categories={p.data.catalog.categories} inspect={p.inspect} voided={p.data.voided}/>}
    {!rows.length&&!loading&&!failure&&<Empty title={empty} description="Entries that match this view will appear here."/>}
    <div className="query-foot" aria-live="polite">{loading?'Reading the ledger…':rows.length>0?rows.length+' entries shown':''}
      {next&&!loading&&<button className="button secondary" onClick={()=>setCursor(next)}>Load more</button>}</div>
  </>
}
export function Activity(p:ScreenProps) {
  const init=p.initialFilters??{}
  const [q,setQ]=useState(init.search??''),[kind,setKind]=useState<string>(init.kind??''),[acc,setAcc]=useState(init.account??''),[category,setCategory]=useState(init.category??'')
  const [initialAccounts,setInitialAccounts]=useState(init.accounts??[])
  const [merchant,setMerchant]=useState(init.merchant??''),[tag,setTag]=useState(init.tag??''),[linked,setLinked]=useState(init.linked??'')
  const [sort,setSort]=useState<Filters['order']>(init.order??'new')
  const [all,setAll]=useState(Boolean(p.initialFilters&&!init.from&&!init.through))
  const [range,setRange]=useState({from:init.from??p.month+'-01',through:init.through??monthEnd(p.month)})
  const [totals,setTotals]=useState(Boolean(p.initialFilters))
  useEffect(()=>{if(!p.initialFilters){setRange({from:p.month+'-01',through:monthEnd(p.month)})}},[p.month,p.initialFilters])
  return <>
    <Section eyebrow="JOURNAL" title="Activity." description="Every movement, in one dependable ledger." action={<div className="toolbar inline"><button className="button secondary" onClick={()=>p.open({kind:'batch'})}>Batch entry</button><Add label="New entry" click={()=>p.open({kind:'entry'})}/></div>}/>
    <Panel className="flush filter-panel">
      <div className="activity-filters">
        <label className="searchbox"><Search size={18}/><input aria-label="Search entries" placeholder="Search name, note or tag" value={q} onChange={e=>setQ(e.target.value)}/></label>
        <label className="compact-select"><ListFilter size={16}/><select aria-label="Entry type" value={kind} onChange={e=>setKind(e.target.value)}><option value="">All entry types</option>{Object.entries(entryNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <label className="compact-select"><Wallet size={16}/><select aria-label="Filter account" value={acc} onChange={e=>{setAcc(e.target.value);setInitialAccounts([])}}><option value="">All accounts</option>{p.data.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="compact-select"><SlidersHorizontal size={16}/><select aria-label="Filter category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{p.data.catalog.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
      <details className="filter-options"><summary>Merchant, tag, dates and report scope</summary><div className="toolbar report-controls">
        <Field label="Merchant"><select value={merchant} onChange={e=>setMerchant(e.target.value)}><option value="">All merchants</option>{[...new Set([...p.data.catalog.merchants,...(merchant?[merchant]:[])])].sort((a,b)=>a.localeCompare(b)).map(name=><option key={name} value={name}>{name}</option>)}</select></Field><Field label="Exact tag"><input value={tag} onChange={e=>setTag(e.target.value)}/></Field>
        {!all&&<><Field label="From"><input type="date" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></Field><Field label="Through"><input type="date" value={range.through} onChange={e=>setRange({...range,through:e.target.value})}/></Field></>}
        {linked&&<button className="button secondary" onClick={()=>setLinked('')}>Clear linked-history filter</button>}
      </div></details>
      <div className="activity-control"><label className="check"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> All months</label>
        <label className="check"><input type="checkbox" checked={totals} onChange={e=>setTotals(e.target.checked)}/> Full matching totals</label>
        <select aria-label="Sort entries" value={sort} onChange={e=>setSort(e.target.value as Filters['order'])}><option value="new">Newest first</option><option value="old">Oldest first</option><option value="amount">Largest amount</option></select></div>
      {initialAccounts.length>0&&<div className="activity-control"><span>Accounts: {initialAccounts.map(id=>p.data.accounts.find(a=>a.id===id)?.name??id).join(', ')}</span><button className="text-button" onClick={()=>setInitialAccounts([])}>Clear account scope</button></div>}
      {acc&&p.data.accounts.find(a=>a.id===acc)?.kind==='bank'&&<div className="matched-summary"><strong>Current balance</strong><Money value={p.data.accounts.find(a=>a.id===acc)!.balance}/></div>}
      <QueryRows p={p} totals={totals} filters={{search:q,kind:kind as Entry['kind']||undefined,account:acc||undefined,accounts:initialAccounts.length?initialAccounts:undefined,category:category||undefined,merchant:merchant||undefined,tag:tag||undefined,linked:linked||undefined,order:sort,...(!all?range:{})}}/>
      <RecentlyDeleted p={p}/>
    </Panel>
  </>
}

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

function CardCycle({p,card,bills,mode,setMode}:{p:ScreenProps;card:string;bills:ScreenProps['data']['statements'];mode:'bill'|'calendar';setMode:(mode:'bill'|'calendar')=>void}) {
  const latest=bills[0]
  const [billChoice,setBillChoice]=useState(latest?.id??'all')
  const choice=mode==='calendar'?'calendar':billChoice
  const setChoice=(next:string)=>{if(next==='calendar')setMode('calendar');else{setBillChoice(next);setMode('bill')}}
  const [calendar,setCalendar]=useState(p.month)
  const {filters,movementCycle}=cardMovementSelection(card,bills,choice,calendar,p.day)
  return <Panel title="Card activity by cycle" eyebrow="ACTUAL POSTED MOVEMENTS" className="card-activity-panel">
    <div className="cycle-control"><Field label="Statement or cycle"><select value={choice} onChange={e=>setChoice(e.target.value)}>{bills.map(b=><option key={b.id} value={b.id}>{b.name} · {dateName(b.close,true)}</option>)}{latest&&<option value="unbilled">Since latest close</option>}<option value="calendar">Calendar month</option><option value="all">All recorded card activity</option></select></Field>
    {choice==='calendar'&&<div className="toolbar report-controls"><Field label="Card calendar month"><MonthInput month={calendar} onMonthChange={setCalendar}/></Field></div>}</div>
    <p className="caption">{choice==='calendar'?'Calendar month groups movements by their actual local transaction date, independent of the statement close. It is not the amount due.':'Actual card-account movements only. Charges are negative; issuer credits and payments are positive. Compare these dated amounts to the issuer’s records; movements confirmed after the close belong to the following cycle and keep their actual date.'} Points used at checkout don't create an extra posting.</p>
    <QueryRows p={p} filters={filters} empty={choice==='calendar'?'No card movements in this calendar month':'No card movements in this cycle'} movementAccount={card} movementCycle={movementCycle}/>
  </Panel>
}

export function Cards(p:ScreenProps) {
  const billsDue=(id:string)=>remainingBill(p.data.statements.filter(b=>b.card===id).toSorted((a,b)=>b.close.localeCompare(a.close))[0]??{total:0,paid:0} as (typeof p.data.statements)[number])
  const cards=p.data.accounts.filter(a=>a.kind==='card'&&!a.archived).sort((a,b)=>billsDue(b.id)-billsDue(a.id)||a.name.localeCompare(b.name))
  // Paying or withdrawing a bill changes the order; the card on screen stays.
  const [selection,setSelection]=useState(()=>p.initialFilters?.account??cards[0]?.id??''),[snap,setSnap]=useState<Record<string,number>>({})
  const [mode,setMode]=useState<'bill'|'calendar'>('bill')
  const card=cards.find(a=>a.id===selection)??cards[0]
  const bills=p.data.statements.filter(s=>s.card===card?.id)
  const main=bills[0];const points=sum(p.data.rewards.filter(r=>r.card===card?.id).map(r=>r.points))
  const liveBills=useMemo(()=>bills.slice(0,8),[p.data.statements,card?.id]) // bounded live recalculation; historical snapshots remain preserved
  useEffect(()=>{
    let alive=true
    if(card&&liveBills.length){
      const id=card.id,known=new Map(p.data.statements.filter(s=>s.card===id).map(s=>[s.id,s]))
      Promise.all([sourcePlacements(p.ledger,id),movedIssuerCharges(p.ledger,id,known,liveBills[0].close,liveBills.at(-1)!.close)])
        .then(([{placement},oldMoved])=>Promise.all(liveBills.map(async s=>{
          const [raw,moves]=await Promise.all([balanceAt(p.ledger,p.data.catalog.months,id,s.close),placedMovements(p.ledger,id,placement,s.start,s.close)])
          const scoped=[...new Map([...oldMoved,...moves].map(e=>[e.id,e])).values()]
          return [s.id,placedClosingLedger(raw,billTotals(s,scoped),s,scoped,known,placement)] as const
        })))
        .then(r=>{if(alive)setSnap(Object.fromEntries(r))}).catch(()=>{})
    }
    return()=>{alive=false}
  },[p.ledger,p.data.catalog.months,p.data.statements,card?.id,liveBills,p.rev])
  const now=Math.max(0,-(card?.balance??0)),limit=card?.limit??0
  const unbilled=sum(p.data.plans.filter(x=>x.debt===card?.id&&x.cardTerms&&x.emiAccount).map(principalLeft))
  const use=limit?Math.round((now+unbilled)/limit*100):0
  const summary=card?(<div key="bill-summary" className="card-command">
        <article className="folio-hero card-due" aria-label="Latest card bill">
          <div className="card-due-identity"><span><CreditCard size={19}/> {card.name}</span><span>•••• {card.lastFour??'••••'}</span></div>
          <div className="card-due-main"><div><p className="hero-label">{main?'Statement left to pay':'Statement not recorded'}</p>{main?<Money value={remainingBill(main)} className="net"/>:<p className="card-no-bill">No bill yet</p>}</div>
            {main&&<div className="card-due-date"><span>Due date</span><strong>{dateName(main.due,true)}</strong>{remainingBill(main)===0&&<span className="bill-cleared">Statement cleared</span>}</div>}</div>
          {main&&<><div className="bill-progress" role="progressbar" aria-label="Statement settlement progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={main.total?Math.min(100,Math.round((main.paid+(main.creditApplied??0))/main.total*100)):100}><span style={{width:(main.total?Math.min(100,(main.paid+(main.creditApplied??0))/main.total*100):100)+'%'}}/></div><div className="card-bill-note"><span>{fmt(main.paid)} paid · {fmt(main.creditApplied??0)} issuer credit of {fmt(main.total)}</span><span>{dateName(main.start)} – {dateName(main.close,true)}</span></div></>}
          {main&&<LedgerSum label="Statement reconciliation" lines={[
            {label:'Printed statement total',value:main.total},
            {label:'Recorded payments',value:main.paid,operator:'−'},
            {label:'Issuer credit applied',value:main.creditApplied??0,operator:'−'},
          ]}/>}
          {main&&<><ClosingDayPayments p={p} bill={main}/><ReleasedFromBill p={p} bill={main}/></>}
          <div className="card-due-actions"><button className="button card-pay" onClick={()=>p.open({kind:'entry',entryKind:'card-payment',account:card.id,statement:main?.id})}><ArrowUpRight size={16}/> Record payment</button><button className="button card-statement" onClick={()=>p.open({kind:'statement',account:card.id})}><FileText size={17}/> Add statement</button></div>
        </article>
        <section className="card-position" aria-label="Current card position">
          <header className="today-section-head"><h2>Current position</h2><button className="text-button" onClick={()=>p.open({kind:'account',id:card.id})}>Edit card</button></header>
          <div className="card-position-values"><div><small>Posted card payable</small><Money value={now}/><span>All posted balance, not just this bill</span></div><div><small>Unbilled linked EMI principal</small><Money value={unbilled}/><span>Not part of statement due</span></div></div>
          <div className="card-credit"><div><strong>{use}% utilised</strong><span>{fmt(Math.max(0,limit-now-unbilled))} available of {fmt(limit)}{(card.balance??0)>0?' · '+fmt(card.balance)+' credit balance':''}</span></div><div className="progress" role="progressbar" aria-label="Card utilisation" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(use,100)}><span style={{width:Math.min(use,100)+'%'}}/></div></div>
          <div className="card-minor"><div><small>Minimum left</small>{main?<Money value={remainingMinimum(main)}/>:<strong>Not recorded</strong>}</div><div><small>Billing cycle</small><strong>{card.cycleDay?'Day '+card.cycleDay:'Manual'}</strong><span>{card.dueDay?'Typical due day '+card.dueDay:'Due date on each bill'}</span></div><div><small>Reward points</small><strong>{points.toLocaleString('en-IN')}</strong><button className="text-button" onClick={()=>p.open({kind:'rewards',account:card.id})}>Update points</button></div></div>
        </section>
      </div>):null
  const cycle=card?<CardCycle key={'cycle:'+card.id} p={p} card={card.id} bills={bills} mode={mode} setMode={setMode}/>:null
  return <div className="cards-view">
    <Section eyebrow="BILLING & CREDIT" title="Cards." description="Know the difference between what you’ve charged and what your issuer expects next." action={<div className="toolbar inline"><button type="button" className="button secondary" onClick={()=>p.navigate('card-analytics')}><BarChart3 size={17}/> Card analytics</button><Add label="New card" click={()=>p.open({kind:'account',entryKind:'card'})}/></div>}/>
    {!card?<Panel><Empty title="No credit cards" description="Add a card to track utilisation, billing cycles, points and repayments."/></Panel>:<>
      <div className="segmented" aria-label="Choose card">{cards.map(a=><button key={a.id} aria-pressed={a.id===card.id} onClick={()=>setSelection(a.id)}>{a.name}</button>)}</div>
      <div className="segmented" aria-label="Card activity period"><button type="button" aria-pressed={mode==='bill'} onClick={()=>setMode('bill')}>By bill</button><button type="button" aria-pressed={mode==='calendar'} onClick={()=>setMode('calendar')}>By month</button></div>
      {mode==='calendar'?[cycle,summary]:[summary,cycle]}
      <CardStatementImports key={'statement-imports:'+card.id} p={p} card={card.id}/>
      <CardClosingPreference key={'card-closing:'+card.id} p={p} card={card}/>
      <Panel title="Statement history" className="separate" eyebrow="ISSUER SNAPSHOTS">
        {bills.length?<ul className="statement-list">{bills.map(s=>{
          const checked={...s,ledger:snap[s.id]??s.ledger};const diff=statementDifference(checked)
          return <li key={s.id}><div><strong>{s.name}</strong><small>{dateName(s.start)} to {dateName(s.close)} · Due {dateName(s.due)}</small>
            <small>Recorded on close: {fmt(Math.max(0,-checked.ledger))} · Paid {fmt(s.paid)} · Issuer credit {fmt(s.creditApplied??0)}</small></div>
            <Badge tone={diff===0||roundingAccepted(checked)?'green':'amber'}>{roundingAccepted(checked)?'Issuer rounding':diff===0?'Ledger total matches':s.rounding&&Math.abs(diff)<=100?'Rounding needs posting':fmt(Math.abs(diff))+' difference'}</Badge>
            <div className="right"><Money value={s.total}/><small>{fmt(remainingBill(s))} left</small></div>
            <button className="button small secondary" onClick={()=>p.open({kind:'statement',id:s.id,account:card.id})}>Review</button>
          </li>
        })}</ul>:<Empty title="No statement snapshots" description="Add the total, minimum and dates from your issuer to track the bill separately."/>}
      </Panel>
      <Panel title="Credit-card rewards" eyebrow="PROGRAM & POSTED BENEFITS" className="separate"><p className="caption"><strong>{points.toLocaleString('en-IN')} points</strong> · Points are not money until redeemed; cashback is a separate posted credit.</p><div className="toolbar inline"><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'cashback',account:card.id})}>Record direct cashback</button><button className="button secondary" onClick={()=>p.open({kind:'reward-program',account:card.id})}>Reward program</button><button className="button secondary" onClick={()=>p.open({kind:'rewards',account:card.id})}>Record points</button><button className="button primary" disabled={!p.data.rewardPrograms.some(x=>x.card===card.id&&x.statement)} onClick={()=>p.open({kind:'reward-credit',account:card.id})}>Redeem to statement</button></div>{p.data.rewardPrograms.filter(x=>x.card===card.id).map(x=><p key={x.id} className="caption">{x.name} · {x.checkout?x.checkout.points+' checkout points = '+fmt(x.checkout.value):'Checkout redemption off'} · {x.statement?x.statement.points+' points = '+fmt(x.statement.value)+' statement credit, minimum '+x.statement.minimumPoints+' points':'Statement redemption off'}</p>)}</Panel>
      {p.data.rewards.some(r=>r.card===card.id)&&<Panel className="separate" title="Points activity"><ul className="simple-list">{p.data.rewards.filter(r=>r.card===card.id).sort((a,b)=>b.date.localeCompare(a.date)).map(r=><li key={r.id}><div><strong>{r.note}</strong><small>{dateName(r.date)} · {r.kind??'Legacy points change'}{r.value!==undefined?' · '+fmt(r.value):''}</small></div><strong>{r.points>0?'+':''}{r.points.toLocaleString('en-IN')} pts</strong></li>)}</ul></Panel>}
    </>}
  </div>
}

const oldestFirst=(a:Obligation,b:Obligation)=>a.day.localeCompare(b.day)||a.label.localeCompare(b.label)||a.id.localeCompare(b.id)
export function People(p:ScreenProps) {
  const people=p.data.accounts.filter(a=>a.kind==='person'&&!a.archived)
  const [id,setId]=useState('');const person=people.find(x=>x.id===id)??people[0]
  const b=balances(people)
  const [obligationPage,setObligationPage]=useState<{person:string;revision:number;rows:Obligation[];next?:string}>()
  const current=obligationPage?.person===person?.id&&obligationPage?.revision===p.rev?obligationPage:undefined
  const obligations=current?.rows??[]
  useEffect(()=>{
    let alive=true
    if(person)p.ledger.relatedPage<Obligation>('obligation','openPerson',person.id,40).then(page=>{
      if(alive)setObligationPage({person:person.id,revision:p.rev,rows:page.items.toSorted(oldestFirst),next:page.next})
    }).catch(()=>{})
    return()=>{alive=false}
  },[person?.id,p.ledger,p.rev])
  const more=async()=>{
    if(!current?.next)return
    const page=await p.ledger.relatedPage<Obligation>('obligation','openPerson',current.person,40,current.next)
    setObligationPage(prior=>prior===current?{...current,rows:[...current.rows,...page.items].sort(oldestFirst),next:page.next}:prior)
  }
  return <>
    <Section eyebrow="MONEY BETWEEN PEOPLE" title="Shared money." description="Reimbursements, lending and borrowing, separate from your real cash." action={<Add label="Add a person" click={()=>p.open({kind:'account',entryKind:'person'})}/>}/>
    <div className="number-band halved"><div><small>Friends owe you</small><Money value={b.receivable}/></div><div><small>You owe friends</small><Money value={b.payable}/></div></div>
    {!person?<Panel><Empty title="No people yet" description="Add people before splitting an expense, lending money or recording a reimbursement."/></Panel>:<div className="detail-grid review-detail-grid">
      <Panel title="People" className="side-panel"><ul className="switch-list">{people.map(a=><li key={a.id}><button aria-pressed={a.id===person.id} onClick={()=>setId(a.id)}>
        <span className="avatar">{a.name.slice(0,1)}</span><span><strong>{a.name}</strong><small>{fmt(a.receivable??Math.max(0,a.balance))} to receive · {fmt(a.payable??Math.max(0,-a.balance))} to repay</small></span><Money value={Math.abs(a.balance)}/></button></li>)}</ul></Panel>
      <div><Panel title={person.name} eyebrow="PERSON LEDGER" action={<button className="text-button" onClick={()=>p.open({kind:'account',id:person.id})}>Edit person</button>}>
        <div className="toolbar inline"><button className="button primary" disabled={!person.receivable&&!Math.max(0,person.balance)} onClick={()=>p.open({kind:'entry',entryKind:'settle-in',person:person.id})}>Receive payment</button><button className="button secondary" disabled={!person.payable&&!Math.max(0,-person.balance)} onClick={()=>p.open({kind:'entry',entryKind:'settle-out',person:person.id})}>Repay person</button>
          <button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'lend',person:person.id})}>Lend money</button><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'borrow',person:person.id})}>Borrow</button></div>
        <p className="caption">Incoming and outgoing obligations stay separate; the net balance does not prevent a valid repayment.</p>
        <ul className="simple-list obligation-list">{obligations.map(o=><li key={o.id}><div><strong>{o.label}</strong><small>{o.remaining>0?'Owed to you':'You owe'} · {o.kind} · {dateName(o.day,true)}</small></div><Money value={Math.abs(o.remaining)}/><button className="button small secondary" onClick={()=>p.open({kind:'entry',entryKind:o.remaining>0?'settle-in':'settle-out',person:o.person,obligation:o.id,purchase:o.purchase,settlement:o})}>Settle this</button></li>)}</ul>
        {current?.next&&<button className="button secondary" onClick={more}>More obligations</button>}
        <QueryRows p={p} filters={{person:person.id}}/>
      </Panel></div>
    </div>}
  </>
}

export function Projects(p:ScreenProps) {
  const projects=p.data.projects
  const [id,setId]=useState(''),[rolls,setRolls]=useState<Rollup[]>([]),[failure,setFailure]=useState('')
  const project=projects.find(x=>x.id===id)??projects[0]
  useEffect(()=>{
    if(!project)return
    setRolls([]);setFailure('')
    let alive=true;const job=work(p.ledger,'rollups',{}) // Every month: advances and late refunds fall outside the trip's own dates.
    job.promise.then(r=>{if(alive)setRolls(r)}).catch(e=>{if(alive)setFailure(errorText(e))})
    return()=>{alive=false;job.cancel()}
  },[project?.id,p.ledger,p.rev])
  const totals=project?projectSlice(rolls,project.id):null
  return <>
    <Section eyebrow="MONEY WITH A PURPOSE" title="Trips & projects." description="See the complete cost of something, not just the individual transactions." action={<Add label="New trip or project" click={()=>p.open({kind:'project'})}/>}/>
    {!project||!totals?<Panel><Empty title="No projects yet" description="Give a trip or purchase goal a place of its own, then link relevant entries and EMIs."/></Panel>:<>
      <div className="segmented" aria-label="Select project">{projects.map(x=><button key={x.id} aria-pressed={x.id===project.id} onClick={()=>setId(x.id)}>{x.name}</button>)}</div>
      <div className="project-banner" style={{'--project':project.color} as React.CSSProperties}><div><span className="eyebrow"><MapPin size={15}/> {project.kind==='trip'?'TRIP':'PROJECT'} · {dateName(project.start)}{project.end?' – '+dateName(project.end):''}</span><h2>{project.name}</h2>
        <p>{project.notes??(project.people.length?project.people.length+' people linked':'Personal project')}</p><div className="avatar-stack">{project.people.map(id=><span className="avatar" key={id} title={p.data.accounts.find(a=>a.id===id)?.name}>{p.data.accounts.find(a=>a.id===id)?.name.slice(0,1)}</span>)}</div></div>
        <div className="project-banner-amount"><span>Total net cost</span><Money value={totals.gross-totals.refunded}/></div>
      </div>
      {failure&&<p className="notice error" role="alert">{failure}</p>}
      <div className="summary-rail"><div><span>Your cost</span><strong><Money value={totals.own}/></strong><small>After your refunds</small></div>
        <div><span>Friends’ share</span><strong><Money value={totals.expected}/></strong><small>After allocated refunds</small></div>
        <div><span>Reimbursed</span><strong><Money value={totals.recovered}/></strong><small>Linked settlements</small></div>
        <div><span>Linked EMI principal left</span><strong><Money value={sum(p.data.plans.filter(x=>x.project===project.id).map(principalLeft))}/></strong><small>Already part of card or loan debt</small></div></div>
      <div className="toolbar"><Add label="Add project expense" click={()=>p.open({kind:'entry',project:project.id})}/><button className="button secondary" onClick={()=>p.open({kind:'project',id:project.id})}>Edit project</button>
        {p.data.plans.some(x=>x.project===project.id)&&<button className="button secondary" onClick={()=>p.navigate('plans')}>View repayment plans</button>}</div>
      <Panel title="Project activity" eyebrow="LINKED POSTINGS"><QueryRows p={p} filters={{project:project.id}}/></Panel>
    </>}
  </>
}

function PlanParticipants({p,plan}:{p:ScreenProps;plan:ScreenProps['data']['plans'][number]}) {
  const [result,setResult]=useState<{purchase:string;rev:number;claim?:Claim;error?:boolean}>()
  const purchase=plan.purchase
  useEffect(()=>{
    if(!purchase)return
    let alive=true
    p.ledger.document<Claim>(purchase).then(claim=>{if(alive)setResult({purchase,rev:p.rev,claim})}).catch(()=>{if(alive)setResult({purchase,rev:p.rev,error:true})})
    return()=>{alive=false}
  },[p.ledger,purchase,p.rev])
  if(!purchase)return null
  const current=result?.purchase===purchase&&result.rev===p.rev?result:undefined
  if(!current)return <p className="caption" role="status">Reading purchase shares…</p>
  const claim=current.claim
  if(current.error||!claim)return <p className="notice" role="status">Linked purchase shares are unavailable. The repayment schedule still shows issuer amounts.</p>
  if(claim.reversed)return <p className="caption">The linked purchase has been reversed.</p>
  if(!claim.shares.length)return <p className="plan-owner"><UsersLabel/> Personal purchase · no friend shares recorded</p>
  return <section className="plan-participants" aria-label="Linked purchase ownership">
    <div className="today-section-head"><h3>Who shares the purchase?</h3><button className="text-button" onClick={()=>p.navigate('people')}>Shared money <ChevronRight size={14}/></button></div>
    <p className="caption">These are purchase shares after allocated refunds, not individual installment amounts. Issuer payment and friend settlements are independent.</p>
    <ul className="participant-list"><li className="participant"><span className="avatar person-self">Y</span><div><strong>You</strong><small>Your net purchase share</small></div><Money value={claim.own-claim.ownRefunded}/></li>{claim.shares.map(s=>{
      const name=p.data.accounts.find(a=>a.id===s.person)?.name??'Friend',pending=openShare(s)
      return <li className="participant" key={s.person}><span className="avatar">{name.slice(0,1)}</span><div><strong>{name}</strong><small>Share {fmt(s.amount-s.refunded)} · Settled {fmt(s.settled)}</small></div><div className="participant-status"><Badge tone={pending===0?'green':'amber'}>{pending>0?'Friend payment pending':pending<0?'You owe refund':'Settled'}</Badge>{pending!==0&&<Money value={Math.abs(pending)}/>}</div></li>
    })}</ul>
  </section>
}
function UsersLabel(){return <span className="mini-owner" aria-hidden="true">Y</span>}

/** For a plan that nothing has been posted against yet. */
function CancelPlan({p,plan,quote=false}:{p:ScreenProps;plan:ScreenProps['data']['plans'][number];quote?:boolean}){
  const [asking,setAsking]=useState(false),[id]=useState(newId),noun=quote?'quote':'plan'
  return <><button className={'button secondary '+(quote?'':'small')} onClick={()=>setAsking(true)}>Cancel this {noun}</button>
    {asking&&<Confirm title={'Cancel this '+noun+'?'} action={'Cancel '+noun} danger close={()=>setAsking(false)} run={async()=>{await p.ledger.command({id,type:'plan-cancel',plan:plan.id,day:p.day,label:'Cancel '+noun});p.saved(quote?'EMI quote cancelled':'Plan cancelled')}}>
      <p>{plan.name} leaves your plans. {quote?'The purchase stays on the card in full, and you can add another quote for it later.':'What you owe stays as it is, and you can add the right plan for it later.'}</p></Confirm>}</>
}
function CardPlan({ p, plan }: {p:ScreenProps;plan:ScreenProps['data']['plans'][number]}) {
  const t=plan.cardTerms!
  const quote=cardQuote(plan)
  const card=p.data.accounts.find(a=>a.id===plan.debt)
  const terms=p.data.statements.filter(s=>s.card===card?.id).toSorted((a,b)=>b.close.localeCompare(a.close))
  const last=terms[0]
  const unbilled=plan.emiAccount?principalLeft(plan):0
  const [history,setHistory]=useState<ScheduleRevision[]>([])
  useEffect(()=>{let alive=true;p.ledger.related<ScheduleRevision>('schedule-revision','plan',plan.id).then(r=>{if(alive)setHistory(r)}).catch(()=>{});return()=>{alive=false}},[p.ledger,plan.id,p.rev])
  const show=(mode:string,schedule?:string)=>p.open({kind:'card-emi-post',id:plan.id,entryKind:mode,schedule})
  return <>
    <Panel title={plan.name} eyebrow="INDIAN CREDIT CARD EMI" action={<Badge tone={plan.staleQuote||plan.certainty!=='exact'?'amber':'green'}>{plan.staleQuote?'Needs updated lender rows':plan.certainty==='exact'?'Exact · entered manually':'Estimated offer'}</Badge>}>
      <div className="plan-kind"><Badge>{offerNames[t.offer]}</Badge><span>{(t.aprBps/100).toFixed(2)}% APR · {(t.gstBps/100).toFixed(2)}% GST setting</span></div>
      <div className="plan-totals"><div><small>Unbilled plan principal</small><Money value={unbilled}/></div><div><small>Latest card statement due</small><Money value={last?remainingBill(last):0}/></div></div>
      <PlanParticipants p={p} plan={plan}/>
      <section className="plan-cost" aria-label="Estimated plan cost">
        <h3>What this EMI costs</h3>
        <LedgerSum label="Compared with paying in full" lines={[
          {label:plan.staleQuote?'Revised estimate':'All-in projected',value:quote.expected},
          {label:'Pay in full',value:t.payInFull,operator:'−'},
          {label:'Extra vs paying in full',value:quote.expectedExtra,operator:'=',detail:'Finance costs incl. GST: '+fmt(quote.fees)},
        ]}/>
      </section>
      <p className="caption">{fmt(t.checkout)} eligible checkout · {fmt(t.down)} down · {fmt(t.booked)} booked
        {t.offer==='upfront'?' · '+fmt(t.offset)+' offset built into checkout':t.offer==='cashback'?' · '+fmt(t.offset)+' promised cashback, '+fmt(quote.credited)+' posted':''}.
        {t.offerDate?' Offer date '+dateName(t.offerDate,true)+'.':''}
        {t.offer==='cashback'?' Projected cost without unposted cashback: '+fmt(quote.realizedEstimate)+'.':''}</p>
      {plan.staleQuote&&<p className="notice">Actual principal differed from the quote. Remaining principal has been reconciled exactly. Future interest and fees are a revised estimate; enter the lender’s updated rows to confirm them.</p>}
      <p className="caption">Billed to the card so far: {fmt(quote.billed)}. Card repayments settle that posted amount, never unbilled principal.</p>
      <div className="toolbar inline">
        {!plan.closed&&principalLeft(plan)>0&&plan.installments.some(i=>!i.actual)&&<button className="button secondary" onClick={()=>p.open({kind:'requote',id:plan.id})}>{plan.emiAccount?'Update remaining schedule':'Change instalments'}</button>}
        {!plan.emiAccount&&!plan.closed&&<button className="button primary" onClick={()=>show('convert')}>Confirm issuer conversion</button>}
        {!plan.emiAccount&&!plan.closed&&<CancelPlan p={p} plan={plan} quote/>}
        {t.offer==='cashback'&&<button className="button secondary" onClick={()=>show('offset')}>Post cashback or clawback</button>}
        {plan.emiAccount&&!plan.closed&&unbilled>0&&<button className="button secondary" onClick={()=>show('close')}>Post issuer closure</button>}
        {plan.closed&&<Badge tone="green">Closed {dateName(plan.closed,true)}</Badge>}
      </div>
    </Panel>
    <Panel className="separate" title="Installments" eyebrow="ISSUER · SCHEDULED VS ACTUAL" action={<Badge>{plan.installments.length} rows</Badge>}>
      <div className="schedule-table card-schedule" role="table" aria-label="Installment schedule">
        <div className="schedule-cols schedule-heading" role="row">{['Due / posted','Principal','Interest + GST','Fees + GST','Card charge','Issuer status'].map(x=><span key={x} role="columnheader">{x}</span>)}</div>
        {plan.installments.map(i=>{
          const actual=i.actual, row=actual??expectedRow(i)
          const linked=terms.find(s=>s.id===actual?.statement),delayedTax=actual?.laterTax?.amount??0
          return <div className="schedule-cols" role="row" key={i.id}>
            <strong role="cell">{dateName(i.due,true)}<small>{actual?'Posted '+dateName(actual.issuerDay??actual.day,true):plan.closed?'Closed before posting':i.roundingDelta?'Final rounding '+fmt(i.roundingDelta):'Scheduled'}</small>{actual?.issuerDay&&actual.issuerDay!==actual.day&&<small>Counts on {dateName(actual.day,true)}</small>}</strong>
            <span role="cell"><Money value={row.principal}/>{i.prior&&i.prior.principal!==row.principal&&<small>Previously {fmt(i.prior.principal)}</small>}</span>
            <span role="cell"><Money value={row.interest}/><small>+{fmt(sum([row.interestGst,delayedTax]))}{actual?.laterTax?' · includes '+fmt(delayedTax)+' billed separately on a later statement':''}</small></span>
            <span role="cell"><Money value={row.fee}/><small>+{fmt(row.feeGst)}</small></span>
            <span role="cell"><Money value={sum([billTotal(row),delayedTax])}/>{row.adjustment!==0&&<small>{fmt(row.adjustment)} rounding</small>}</span>
            <span role="cell">{actual?<Badge tone={linked&&remainingBill(linked)===0?'green':'soft'}>{linked&&remainingBill(linked)===0?(linked.creditApplied?'Cleared':'Paid'):'Posted'}</Badge>:plan.emiAccount&&!plan.closed?<><Badge>Scheduled</Badge><button className="button small secondary" onClick={()=>show('bill',i.id)} aria-label={'Post installment due '+dateName(i.due,true)}>Record posting</button></>:<Badge>{plan.closed?'Closed':'Forecast'}</Badge>}</span>
          </div>
        })}
      </div>
      {history.length>0&&<details className="form-details schedule-history"><summary>Previous lender schedules ({history.length})</summary>{history.toSorted((a,b)=>b.day.localeCompare(a.day)).map(h=><details key={h.id} className="schedule-history-item"><summary>{dateName(h.day,true)} · {h.previous.length} prior rows</summary><ul className="simple-list">{h.previous.map(i=><li key={i.id}><span>{dateName(i.due,true)} · {i.actual?'Posted':'Forecast at revision'}</span><span>Principal {fmt((i.actual??expectedRow(i)).principal)} · Total {fmt(billTotal(i.actual??expectedRow(i)))}</span></li>)}</ul></details>)}</details>}
      <p className="caption">Statements and actual lender amounts supersede any forecast. A separate bank-to-card payment clears the card balance, not this plan’s unbilled principal.</p>
    </Panel>
  </>
}
export function Plans(p:ScreenProps) {
  const [id,setId]=useState('');const plan=p.data.plans.find(x=>x.id===id)??p.data.plans[0]
  const [loanHistory,setLoanHistory]=useState<ScheduleRevision[]>([])
  useEffect(()=>{setLoanHistory([]);if(!plan||plan.cardTerms)return;let alive=true;p.ledger.related<ScheduleRevision>('schedule-revision','plan',plan.id).then(r=>{if(alive)setLoanHistory(r)}).catch(()=>{});return()=>{alive=false}},[p.ledger,plan?.id,plan?.cardTerms,p.rev])
  return <>
    <Section eyebrow="REPAYMENTS" title="Plans & EMIs." description="Separate the amount you bought from the amount you’re still repaying." action={<Add label="New repayment plan" click={()=>p.open({kind:'plan'})}/>}/>
    {!plan?<Panel><Empty title="No repayment schedules" description="Record a card purchase or draw a loan first, then add its lender schedule."/></Panel>:<div className="detail-grid review-detail-grid">
      <Panel title="Your plans" className="side-panel"><ul className="switch-list">{p.data.plans.map(a=><li key={a.id}><button aria-pressed={a.id===plan.id} onClick={()=>setId(a.id)}>
        <span className="squared"><CalendarDays size={18}/></span><span><strong>{a.name}</strong><small>{a.staleQuote?'Needs updated schedule':a.certainty==='exact'?'Lender schedule':'Estimate'}</small></span><Money value={principalLeft(a)}/></button></li>)}</ul></Panel>
      <div className="plan-main">{plan.cardTerms?<CardPlan p={p} plan={plan}/>:<>
        <Panel title={plan.name} eyebrow="REPAYMENT SCHEDULE" action={<Badge tone={plan.certainty==='exact'?'green':'amber'}>{plan.certainty==='exact'?'Exact · entered manually':'Estimated'}</Badge>}>
          <div className="plan-totals"><div><small>Principal left</small><Money value={principalLeft(plan)}/></div><div><small>Interest &amp; fees left</small><Money value={sum(plan.installments.map(i=>i.interest+i.fee-i.paidInterest-i.paidFee))}/></div></div>
          <p className="muted">{p.data.accounts.find(a=>a.id===plan.debt)?.name} · {plan.installments.filter(i=>!installmentDue(i)).length} of {plan.installments.length} paid
            {plan.noCost?' · No-cost EMI · '+fmt(plan.subsidy)+' interest offset recorded':''}</p>
          {p.data.accounts.find(a=>a.id===plan.debt)?.kind==='loan'&&!plan.noCost&&<><div className="inline-actions">
            <button className="button small secondary" onClick={()=>p.open({kind:'loan-revise',id:plan.id})}>Update rate / forecast</button>
            <button className="button small secondary" onClick={()=>p.open({kind:'loan-contribution',id:plan.id})}>Receive contribution</button>
            {plan.loanTerms&&<button className="button small secondary" onClick={()=>p.open({kind:'loan-payment',id:plan.id})}>Record actual / part payment</button>}
          </div>{plan.loanTerms&&<p className="muted">Monthly estimate · {(plan.loanTerms.aprBps/100).toFixed(2)}% APR · EMI {fmt(plan.loanTerms.emi)} · rate effective {dateName(plan.loanTerms.effective,true)}{plan.loanTerms.asOf&&plan.loanTerms.asOf!==plan.loanTerms.effective?' · Forecast as of '+dateName(plan.loanTerms.asOf,true):''}</p>}
          <p className="muted">Earmarked contributions remaining: {fmt(sum(p.data.reserves.filter(r=>r.loanPlan===plan.id).map(r=>r.amount)))}</p><button className="text-button" onClick={()=>p.navigate('activity',{linked:plan.id})}>Loan contributions and repayment history</button></>}
          <PlanParticipants p={p} plan={plan}/>
          {!plan.loanTerms&&!plan.closed&&plan.installments.every(i=>!i.paidPrincipal&&!i.paidInterest&&!i.paidFee)&&<div className="inline-actions"><CancelPlan p={p} plan={plan}/></div>}
        </Panel>
        <Panel className="separate schedule-panel" title="Installments" eyebrow="PLANNED AND ACTUAL" action={<Badge>{plan.installments.length} total</Badge>}>
          <div className="schedule-table" role="table" aria-label="Installment schedule">
            <div className="schedule-cols schedule-heading" role="row">{['Due date','Principal','Interest','Fees','Outstanding','Status'].map(x=><span key={x} role="columnheader">{x}</span>)}</div>
            {plan.installments.map(i=><div className="schedule-cols" role="row" key={i.id}>
              <strong role="cell">{dateName(i.due,true)}<small>{fmt(i.paidPrincipal+i.paidInterest+i.paidFee)} paid</small></strong>
              <span role="cell"><Money value={i.principal}/></span><span role="cell"><Money value={i.interest}/></span>
              <span role="cell"><Money value={i.fee}/></span><span role="cell"><Money value={installmentDue(i)}/></span>
              <span role="cell">{installmentDue(i)?<button className="button small secondary" aria-label={'Pay installment due '+dateName(i.due,true)} onClick={()=>p.open({kind:plan.loanTerms?'loan-payment':'installment',id:plan.id,schedule:i.id})}>Record</button>:<Badge tone="green">Paid</Badge>}</span>
            </div>)}
          </div>
          {loanHistory.length>0&&<details className="form-details schedule-history"><summary>Previous loan schedules ({loanHistory.length})</summary>{loanHistory.toSorted((a,b)=>b.day.localeCompare(a.day)||b.id.localeCompare(a.id)).map(h=><details key={h.id} className="schedule-history-item"><summary>{dateName(h.day,true)} · {h.previousLoanTerms?(h.previousLoanTerms.aprBps/100).toFixed(2)+'% prior APR':'Prior manual schedule'} · {h.previous.length} rows</summary><ul className="simple-list">{h.previous.map(i=><li key={i.id}><span>{dateName(i.due,true)} · {installmentDue(i)?'Forecast at revision':'Paid at revision'}</span><span>Principal {fmt(i.principal)} · Interest {fmt(i.interest)} · Fees {fmt(i.fee)} · Paid {fmt(sum([i.paidPrincipal,i.paidInterest,i.paidFee]))}</span></li>)}</ul></details>)}</details>}
        </Panel>
      </>}</div>
    </div>}
  </>
}

export function Subscriptions(p:ScreenProps) {
  const records=p.data.subscriptions,silent=!p.demo&&(p.remindersFailed||reminderState()!=='on')&&records.some(s=>s.reminder&&s.status==='active')
  const active=records.filter(s=>s.status==='active')
  const monthly=Math.round(sum(active.map(s=>Math.round(s.amount/({monthly:1,quarterly:3,yearly:12}[s.cadence])))))
  return <>
    <Section eyebrow="THINGS THAT RENEW" title="Subscriptions." description="Keep an intentional list of the software and services you pay for." action={<Add label="Add subscription" click={()=>p.open({kind:'subscription'})}/>}/>
    <div className="number-band halved"><div><small>Active subscriptions</small><strong>{active.length}</strong></div><div><small>Monthly equivalent · estimate</small><Money value={monthly}/></div></div>
    {silent&&<div className="notice"><p>{p.remindersFailed||reminderState()==='unsupported'?'This browser cannot show the reminders you asked for.':'The reminders you asked for are not allowed on this device yet.'} Check this list or Coming up on Today instead.</p><button className="text-button" onClick={()=>p.navigate('settings')}>Reminder settings <ChevronRight size={14}/></button></div>}
    <Panel title="Renewal calendar" eyebrow="NO AUTOMATIC POSTINGS">
      {records.length?<ul className="statement-list roomy">{records.map(s=><li key={s.id}><div><strong>{s.name}</strong><small>{p.data.catalog.categories.find(c=>c.id===s.category)?.name} · {p.data.accounts.find(a=>a.id===s.account)?.name}</small><small>{s.lastPaid?'Last recorded '+dateName(s.lastPaid,true)+' · ':''}{s.cadence}</small></div>
        <div><Badge tone={s.status==='active'?(s.next<p.day?'amber':'green'):'soft'}>{s.status==='active'?(s.next<p.day?'Pending · overdue':'Pending') : s.status}</Badge><small>Next: {dateName(s.next,true)}</small></div>
        <Money value={s.amount}/><div className="inline-actions">
          {s.status==='active'&&<button className="button small secondary" onClick={()=>p.open({kind:'entry',subscription:s.id,entryKind:'purchase'})}>Record paid</button>}
          <button className="button small plain" onClick={()=>p.open({kind:'subscription',id:s.id})}>Edit</button></div></li>)}</ul>:
        <Empty title="No subscriptions yet" description="Track your AI plans, media, storage and other recurring bills in one place."/>}
    </Panel>
  </>
}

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
export function Budgets(p:ScreenProps) {
  const budgets=p.data.budgets.filter(b=>b.month===p.month), roll=p.data.months.find(r=>r.month===p.month)
  const setAside=sum(p.data.reserves.map(r=>r.amount))
  const overall=budgets.find(b=>b.category==='all')
  const monthTargets=overall?.amount??sum(budgets.filter(b=>b.category!=='all').map(b=>b.amount))
  const [history,setHistory]=useState(false),[historyRolls,setHistoryRolls]=useState<Rollup[]>([]),[historyLimit,setHistoryLimit]=useState(24)
  const historicMonths=[...new Set(p.data.budgets.map(b=>b.month))].sort().reverse(),displayMonths=historicMonths.slice(0,historyLimit)
  useEffect(()=>{if(history){let alive=true;monthRolls(p.ledger,displayMonths).then(rows=>{if(alive)setHistoryRolls(rows)}).catch(()=>{});return()=>{alive=false}}},[history,p.rev,p.ledger,displayMonths.join(',')])
  return <>
    <Section eyebrow="GUARDRAILS" title="Budgets & reserves." description="A budget guides spending. A reserve marks cash set aside without moving it." action={<Add label="New budget" click={()=>p.open({kind:'budget'})}/>}/>
    <div className="number-band halved"><div><small>Budgeted for {monthName(p.month,false)}</small><Money value={monthTargets}/></div><div><small>Total reserved</small><Money value={setAside}/></div></div>
    <div className="overview-grid"><Panel title="Monthly budgets">{budgets.length?<ul className="budget-list">{budgets.map(b=>{
      const c=p.data.catalog.categories.find(c=>c.id===b.category), spent=b.category==='all'?roll?.spend??0:roll?.categories[b.category]??0
      const progress=Math.max(0,Math.min(100,spent/b.amount*100))
      const label=b.category==='all'?'Overall spending':c?.name??'Category'
      return <li key={b.id} className="budget-row">
        <div className="budget-record"><span className="entry-icon" style={iconStyle(c?.tint)}><CategoryIcon name={c?.icon}/></span><div><strong>{label}</strong><small>{fmt(spent)} of {fmt(b.amount)}</small></div></div>
        <div className={'progress '+(spent>b.amount?'over':'')} role="progressbar" aria-label={label} aria-valuenow={Math.round(progress)}><span style={{width:progress+'%'}}/></div>
        <div className="budget-actions">
          <button className="button small secondary" aria-label={'Edit '+label+' budget'} onClick={()=>p.open({kind:'budget',id:b.id})}>Edit</button>
          <button className="text-button" aria-label={'View transactions for '+label} onClick={()=>p.navigate('activity',{from:b.month+'-01',through:monthEnd(b.month),category:b.category==='all'?undefined:b.category})}>View transactions <ChevronRight size={15} aria-hidden="true"/></button>
        </div>
      </li>
    })}</ul>:<Empty title="No budgets this month" description="Pick a category and enter its spending target."/>}</Panel>
      <Panel title="Reserves" action={<button className="text-button" onClick={()=>p.open({kind:'reserve'})}><Plus size={17}/> New reserve</button>}>
        {p.data.reserves.length?<ul className="simple-list">{p.data.reserves.map(r=><li key={r.id}><div><strong>{r.name}</strong><small>{p.data.accounts.find(a=>a.id===r.account)?.name}{r.goal?' · Goal '+fmt(r.goal):''}</small></div><Money value={r.amount}/>{r.loanPlan?<Badge>Loan contribution</Badge>:<button className="button small plain" onClick={()=>p.open({kind:'reserve',id:r.id})}>Edit</button>}</li>)}</ul>:<Empty title="Nothing reserved" description="Earmark some of an account balance for a future purpose."/>}</Panel>
    </div>
    <Panel className="separate" title="Budget history" action={<button className="button secondary" onClick={()=>setHistory(!history)}>{history?'Hide history':'Show history'}</button>}>
      {history?<><ul className="simple-list">{displayMonths.map(m=>{const rows=p.data.budgets.filter(b=>b.month===m),target=rows.find(b=>b.category==='all')?.amount??sum(rows.map(b=>b.amount));return <li key={m}><strong>{monthName(m)}</strong><span>Spent {fmt(historyRolls.find(r=>r.month===m)?.spend??0)} · Target {fmt(target)}</span><button className="text-button" onClick={()=>p.navigate('activity',{from:m+'-01',through:monthEnd(m)})}>Journal</button></li>})}</ul>{historicMonths.length>historyLimit&&<button className="button secondary" onClick={()=>setHistoryLimit(x=>x+24)}>Load older budget months</button>}</>:<p className="muted">Review your budgeted months and their complete recorded spending, 24 at a time.</p>}
    </Panel>
  </>
}
const reportDateLabel=(date:string,emptyLabel:string)=>date?(dayInRange(date)?dateName(date,true):'Date incomplete'):emptyLabel

export function Reports(p:ScreenProps) {
  const [view,setView]=useState<'spending'|'cash'|'report'>('report')
  const [range,setRange]=useState(()=>({from:trailingSixMonths(p.month)[0]+'-01',through:monthEnd(p.month)}))
  const throughValid=dayInRange(range.through)
  const incompleteDate=Boolean(range.from&&!dayInRange(range.from)||range.through&&!throughValid)
  const chartMonth=throughValid?range.through.slice(0,7):p.month
  const [accountIds,setAccountIds]=useState<string[]>([]),[measures,setMeasures]=useState<ReportMeasure[]>(allMeasures),[merchant,setMerchant]=useState('')
  const filters=useMemo<Filters>(()=>({...range,accounts:accountIds,report:true,measures,merchant:merchant||undefined}),[range,accountIds,measures,merchant])
  const [result,setResult]=useState<{key:string;rows:ReportRollup[]}>(),[reportError,setError]=useState(''),[pending,setPending]=useState(true)
  const reportKey=JSON.stringify(filters)+':'+p.rev
  const rolls=!incompleteDate&&result?.key===reportKey?result.rows:[]
  const loading=!incompleteDate&&(pending||result?.key!==reportKey&&!reportError)
  useEffect(()=>{
    if(incompleteDate)return
    setPending(true);setError('');setResult(undefined);let alive=true
    const job=work(p.ledger,'rollups',filters)
    job.promise.then(r=>{if(alive){setResult({key:reportKey,rows:r});setPending(false)}}).catch(e=>{if(alive){setError(errorText(e));setPending(false)}})
    return()=>{alive=false;job.cancel()}
  },[filters,incompleteDate,p.ledger,reportKey])
  const totals=p.data.catalog.categories.map(c=>({...c,amount:sum(rolls.map(r=>r.categories[c.id]??0))})).filter(c=>c.amount!==0).sort((a,b)=>b.amount-a.amount)
  const maximum=Math.max(1,...totals.map(c=>Math.abs(c.amount)))
  const b=balances(p.data.accounts)
  const exportTotals=()=>{
    const csv=['Month,Income INR,Personal spending INR,Reimbursements INR,Earmarked loan contributions (not income) INR,Net income less personal spending INR,Cashback INR,Refunds INR,Cash in INR,Cash out INR,Net liquid cash flow INR,Checkout reward savings INR,Issuer reward credit INR',...rolls.map(r=>[r.month,...[r.income,r.spend,r.reimbursements??0,r.loanContributions??0,r.net??r.income-r.spend,r.cashback,r.refund,r.cashIn,r.cashOut,r.cashIn-r.cashOut,r.rewardSavings??0,r.rewardCredits??0].map(n=>(n/100).toFixed(2))].join(','))].join('\n')
    const file=new Blob([csv],{type:'text/csv'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.download='spendfolio-report.csv';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <>
    <Section eyebrow="THE BIG PICTURE" title="Insights" description="Look back over your cash flow, category spending and account composition." action={<button className="button secondary" disabled={incompleteDate||loading||!rolls.length||Boolean(reportError)} onClick={exportTotals}><ArrowDownToLine size={17}/> Export totals CSV</button>}/>
    <div className="segmented insights-tabs" aria-label="Insight view">{(['spending','cash','report'] as const).map((v,i)=><button type="button" key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{['Spending','Cash flow','Report builder'][i]}</button>)}</div>
    {view!=='report'&&<p className="caption insights-scope">{reportDateLabel(range.from,'Start')} – {reportDateLabel(range.through,'End')} · {accountIds.length?accountIds.length+' selected accounts':'All accounts'}{merchant?' · '+merchant:''}. Change the scope in Report builder.</p>}
    {view==='report'&&<>    <div className="toolbar report-controls"><Field label="From"><input type="date" min={FIRST_DAY} max={LAST_DAY} value={range.from} onChange={event=>setRange({...range,from:event.target.value})}/></Field><Field label="Through"><input type="date" min={FIRST_DAY} max={LAST_DAY} value={range.through} onChange={event=>setRange({...range,through:event.target.value})}/></Field>
      <Field label="Merchant"><select value={merchant} onChange={e=>setMerchant(e.target.value)}><option value="">All merchants</option>{[...p.data.catalog.merchants].sort((a,b)=>a.localeCompare(b)).map(name=><option key={name} value={name}>{name}</option>)}</select></Field>
      <span className="muted" role="status">{!incompleteDate&&(loading?'Preparing report on this device…':rolls.length+(rolls.length===1?' month covered':' months covered'))}</span></div>
    <Panel className="separate" title="Report scope">
      <fieldset className="reward-fieldset"><legend>Accounts (none selected = all)</legend><div className="toolbar inline">{p.data.accounts.filter(a=>a.kind!=='person').map(a=><label className="check" key={a.id}><input type="checkbox" checked={accountIds.includes(a.id)} onChange={e=>setAccountIds(old=>e.target.checked?[...old,a.id].sort():old.filter(id=>id!==a.id))}/>{a.name}{a.archived?' (archived)':''}</label>)}</div>{accountIds.length>0&&<button className="text-button" onClick={()=>setAccountIds([])}>All accounts</button>}</fieldset>
      <fieldset className="reward-fieldset"><legend>Include</legend><div className="toolbar inline">{(['income','spend','reimbursements'] as const).map((m,i)=><label className="check" key={m}><input type="checkbox" checked={measures.includes(m)} onChange={e=>setMeasures(old=>e.target.checked?allMeasures.filter(x=>x===m||old.includes(x)):old.filter(x=>x!==m))}/>{['Income','Personal spending','Reimbursements'][i]}</label>)}</div></fieldset>
      <p className="caption">Mixed funding allocates personal spending by actual funded proportions, to the paise. Refunds follow the account receiving the actual credit. Transfers and card repayments are not spending.</p>
    </Panel>
    <p className="caption">CSV exports are not encrypted. Keep them private; they cannot restore your book.</p>
    </>}
    {incompleteDate?<p className="notice error" role="status">Choose a valid date.</p>:reportError&&<p className="notice error" role="alert">{reportError}</p>}
    {view!=='cash'&&!incompleteDate&&<>
    <div className="number-band"><div><small>Income in period</small><Money value={sum(rolls.map(r=>r.income))}/></div><div><small>Personal spending</small><Money value={sum(rolls.map(r=>r.spend))}/></div><div><small>Cashback</small><Money value={sum(rolls.map(r=>r.cashback))}/></div><div><small>Refunds</small><Money value={sum(rolls.map(r=>r.refund))}/></div></div>
    <div className="number-band"><div><small>Purchase reimbursements</small><Money value={sum(rolls.map(r=>r.reimbursements??0))}/></div><div><small>Net income less personal spending</small><Money value={sum(rolls.map(r=>r.net??0))}/></div><div><small>Loan contributions (not income)</small><Money value={sum(rolls.map(r=>r.loanContributions??0))}/></div><div><small>Net liquid cash flow</small><Money value={sum(rolls.map(r=>r.cashIn-r.cashOut))}/></div></div>
    <p className="caption">Reimbursements are collections of purchase shares, not income or a second reduction of personal spending. Net income less personal spending includes only the checked income and spending measures; the cash flow shows actual liquid account movements of matching entries, excluding opening balances and adjustments. Earmarked external loan contributions are reported separately and never as salary or ordinary income.</p>
    </>}
    <div className="insights-results">
    {view!=='cash'&&!incompleteDate&&<Panel title="Realised reward benefits" className="separate"><div className="number-band halved"><div><small>Checkout reward savings</small><Money value={sum(rolls.map(r=>r.rewardSavings??0))}/></div><div><small>Issuer reward statement credits</small><Money value={sum(rolls.map(r=>r.rewardCredits??0))}/></div></div><p className="caption">Checkout savings are already reflected in net actual spending and are not new income or cash movements. Issuer reward credits are actual posted card benefits, not direct cashback.</p></Panel>}
    {view!=='spending'&&<Panel title="Cash flow" eyebrow="LAST SIX MONTHS IN RANGE" className="chart-panel"><Bars rolls={incompleteDate?undefined:rolls} month={chartMonth} large/><p className="caption"><ArrowDownLeft size={15}/> Green: cash in <ArrowUpRight size={15}/> Slate: cash out</p>{view==='cash'&&!incompleteDate&&<LedgerSum label="Net liquid cash flow" lines={[{label:'Cash in',value:sum(rolls.map(r=>r.cashIn))},{label:'Cash out',value:sum(rolls.map(r=>r.cashOut)),operator:'−'},{label:'Net liquid cash flow',value:sum(rolls.map(r=>r.cashIn-r.cashOut)),operator:'='}]}/>}</Panel>}
      {view!=='cash'&&!incompleteDate&&<Panel title="Where you spent" eyebrow="PERSONAL SHARE, NET OF REFUNDS">
        {totals.length?<ul className="budget-list report-cats">{totals.map(c=><li key={c.id}><button onClick={()=>p.navigate('activity',{...range,accounts:accountIds,merchant:merchant||undefined,category:c.id})} aria-label={'View journal for '+c.name}><span className="entry-icon" style={iconStyle(c.tint)}><CategoryIcon name={c.icon}/></span><strong>{c.name}</strong><Money value={c.amount}/></button><div className="progress"><span style={{width:Math.abs(c.amount)/maximum*100+'%',background:c.tint}}/></div></li>)}</ul>:<Empty title="No category spending here" description="Try a range with expense entries."/>}
      </Panel>}
    </div>
    {view==='report'&&!incompleteDate&&<><Panel className="separate" title="Report by month"><ul className="simple-list">{rolls.map(r=><li key={r.month}><strong>{monthName(r.month)}</strong><Money value={r.spend}/><button className="text-button" onClick={()=>p.navigate('activity',{accounts:accountIds,merchant:merchant||undefined,from:r.month+'-01'>range.from?r.month+'-01':range.from,through:monthEnd(r.month)<range.through?monthEnd(r.month):range.through})}>Journal (all entry types)</button></li>)}</ul></Panel>
    <Panel className="separate" title="Balance breakdown" eyebrow="CURRENT, NOT PERIOD-END" action={<Globe2 className="subtle-icon" size={22}/>}>
      <ul className="simple-list">{[['Liquid accounts',b.cash],['Holdings',b.holdings],['Credit card balances',b.cards],['Loan balances',b.loans],['People owe you',b.receivable],['You owe people',-b.payable],['Net worth',b.net]].map(([name,v])=><li key={name}><strong>{name}</strong><Money value={Number(v)}/></li>)}</ul>
    </Panel></>}
  </>
}
