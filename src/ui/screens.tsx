import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownLeft, ArrowDownToLine, ArrowUpRight, CalendarDays, ChevronRight, CreditCard,
  FileText, Globe2, ListFilter, MapPin, Plus, Search, SlidersHorizontal, Sparkles, Wallet,
} from 'lucide-react'
import { balances, projectSlice } from '../data/queries'
import type { Filters, QueryCursor } from '../data/queries'
import { work } from '../data/work'
import type { Account, Entry, Rollup } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { addMonths, dateName, fmt, installmentDue, monthEnd, monthName, principalLeft, remainingBill, roundingAccepted, statementDifference, sum } from '../domain/math'
import { billTotal, cardQuote, expectedRow, offerNames } from '../domain/card-emi'
import { balanceAt } from '../domain/ledger'
import { AccountIcon, accountLabels, Badge, CategoryIcon, Empty, EntryList, entryNames, errorText, Field, Money, Panel, Section } from './common'
import type { ScreenProps } from './types'
import { Bars, Orbit } from './overview'

function Add({label,click}:{label:string;click:()=>void}) {
  return <button className="button primary" onClick={click}><Plus size={18}/>{label}</button>
}
function QueryRows({p,filters,empty='No matching entries'}:{p:ScreenProps;filters:Filters;empty?:string}) {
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
    {rows.length>0&&<EntryList items={rows} accounts={p.data.accounts} categories={p.data.catalog.categories} inspect={p.inspect}/>}
    {!rows.length&&!loading&&!failure&&<Empty title={empty} description="Entries that match this view will appear here."/>}
    <div className="query-foot" aria-live="polite">{loading?'Reading the ledger…':rows.length>0?rows.length+' entries shown':''}
      {next&&!loading&&<button className="button secondary" onClick={()=>setCursor(next)}>Load more</button>}</div>
  </>
}
export function Activity(p:ScreenProps) {
  const [q,setQ]=useState(''),[kind,setKind]=useState(''),[acc,setAcc]=useState(''),[category,setCategory]=useState('')
  const [sort,setSort]=useState<Filters['order']>('new');const [all,setAll]=useState(false)
  return <>
    <Section eyebrow="JOURNAL" title="Activity." description="Every movement, in one dependable ledger." action={<Add label="New entry" click={()=>p.open({kind:'entry'})}/>}/>
    <Panel className="flush filter-panel">
      <div className="activity-filters">
        <label className="searchbox"><Search size={18}/><input aria-label="Search entries" placeholder="Search name, note or tag" value={q} onChange={e=>setQ(e.target.value)}/></label>
        <label className="compact-select"><ListFilter size={16}/><select aria-label="Entry type" value={kind} onChange={e=>setKind(e.target.value)}><option value="">All entry types</option>{Object.entries(entryNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <label className="compact-select"><Wallet size={16}/><select aria-label="Filter account" value={acc} onChange={e=>setAcc(e.target.value)}><option value="">All accounts</option>{p.data.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="compact-select"><SlidersHorizontal size={16}/><select aria-label="Filter category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{p.data.catalog.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
      <div className="activity-control"><label className="check"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> All months</label>
        <select aria-label="Sort entries" value={sort} onChange={e=>setSort(e.target.value as Filters['order'])}><option value="new">Newest first</option><option value="old">Oldest first</option><option value="amount">Largest amount</option></select></div>
      <QueryRows p={p} filters={{search:q,kind:kind as Entry['kind']||undefined,account:acc||undefined,category:category||undefined,order:sort,...(!all?{from:p.month+'-01',through:monthEnd(p.month)}:{})}}/>
    </Panel>
  </>
}

function AccountRows({p,accounts,actions=true}:{p:ScreenProps;accounts:Account[];actions?:boolean}) {
  return <ul className="record-list">{accounts.map(a=><li key={a.id}>
    <span className="squared"><AccountIcon account={a.kind}/></span>
    <div><strong>{a.name}</strong><small>{a.institution??accountLabels[a.kind]}{a.lastFour?' · •• '+a.lastFour:''}</small></div>
    <Money value={a.balance} precise className={a.balance<0?'negative':''}/>
    {actions&&<button className="button small secondary" onClick={()=>p.open({kind:'account',id:a.id})} aria-label={'Edit '+a.name}>Edit</button>}
  </li>)}</ul>
}
export function Accounts(p:ScreenProps) {
  const active=p.data.accounts.filter(a=>!a.archived)
  const b=balances(active)
  const groups=[{title:'Everyday balances',items:active.filter(a=>liquidKinds.includes(a.kind))},{title:'Borrowed money',items:active.filter(a=>['card','loan'].includes(a.kind))},{title:'Longer-term accounts',items:active.filter(a=>holdingKinds.includes(a.kind))}]
  return <>
    <Section eyebrow="YOUR BALANCE SHEET" title="Accounts." description="Bank accounts, wallets, cash and everything else you keep a balance in." action={<Add label="New account" click={()=>p.open({kind:'account'})}/>}/>
    <div className="number-band"><div><small>Liquid</small><Money value={b.cash}/></div><div><small>Holdings</small><Money value={b.holdings}/></div><div><small>Debt balances</small><Money value={b.cards+b.loans}/></div><div><small>People, net</small><Money value={b.receivable-b.payable}/></div></div>
    <div className="collection">{groups.map(g=><Panel key={g.title} title={g.title} action={g.items.length?<Badge>{g.items.length} accounts</Badge>:undefined}>
      {g.items.length?<AccountRows p={p} accounts={g.items}/>:<Empty title={'No '+g.title.toLowerCase()+' yet'} description="Add the accounts you want to include in your money book."/>}
    </Panel>)}</div>
  </>
}

export function Cards(p:ScreenProps) {
  const billsDue=(id:string)=>remainingBill(p.data.statements.filter(b=>b.card===id).toSorted((a,b)=>b.close.localeCompare(a.close))[0]??{total:0,paid:0} as (typeof p.data.statements)[number])
  const cards=p.data.accounts.filter(a=>a.kind==='card'&&!a.archived).sort((a,b)=>billsDue(b.id)-billsDue(a.id)||a.name.localeCompare(b.name))
  const [selection,setSelection]=useState(''),[snap,setSnap]=useState<Record<string,number>>({})
  const card=cards.find(a=>a.id===selection)??cards[0]
  const bills=p.data.statements.filter(s=>s.card===card?.id).sort((a,b)=>b.close.localeCompare(a.close))
  const main=bills[0];const points=sum(p.data.rewards.filter(r=>r.card===card?.id).map(r=>r.points))
  const liveBills=useMemo(()=>bills.slice(0,8),[p.data.statements,card?.id]) // bounded live recalculation; historical snapshots remain preserved
  useEffect(()=>{
    let alive=true
    if(card) Promise.all(liveBills.map(async s=>[s.id,await balanceAt(p.ledger,p.data.catalog.months,card.id,s.close)] as const)).then(r=>{if(alive)setSnap(Object.fromEntries(r))}).catch(()=>{})
    return()=>{alive=false}
  },[p.ledger,p.data.catalog.months,card?.id,liveBills,p.rev])
  const now=Math.max(0,-(card?.balance??0)),limit=card?.limit??0
  const unbilled=sum(p.data.plans.filter(x=>x.debt===card?.id&&x.cardTerms&&x.emiAccount).map(principalLeft))
  const use=limit?Math.round((now+unbilled)/limit*100):0
  return <>
    <Section eyebrow="BILLING & CREDIT" title="Cards." description="Know the difference between what you’ve charged and what your issuer expects next." action={<Add label="New card" click={()=>p.open({kind:'account',entryKind:'card'})}/>}/>
    {!card?<Panel><Empty title="No credit cards" description="Add a card to track utilisation, billing cycles, points and repayments."/></Panel>:<>
      <div className="segmented" aria-label="Choose card">{cards.map(a=><button key={a.id} aria-pressed={a.id===card.id} onClick={()=>setSelection(a.id)}>{a.name}</button>)}</div>
      <div className="overview-grid card-grid">
        <article className="folio-hero credit-face"><Orbit/><div className="hero-top"><CreditCard size={24}/><span className="hero-index">CREDIT ACCOUNT</span></div><p className="hero-label">{card.institution??'Credit card'}</p><h2>{card.name}</h2>
          <div className="credit-bottom"><span>•••• {card.lastFour??'••••'}</span><strong>{card.cycleDay?'Closes on day '+card.cycleDay:'Manual cycle'}</strong></div>
        </article>
        <Panel title="Current position" eyebrow="LIVE BALANCE" action={<button className="text-button" onClick={()=>p.open({kind:'account',id:card.id})}>Edit card</button>}>
          <div className="position-values"><div><small>Posted card payable</small><Money value={now} precise/></div><div><small>Credit limit</small><Money value={limit}/></div></div>
          <div className="progress" role="progressbar" aria-label="Card utilisation" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(use,100)}><span style={{width:Math.min(use,100)+'%'}}/></div>
          <p className="muted">{use}% utilised · {fmt(Math.max(0,limit-now-unbilled))} available{(card.balance??0)>0?' · '+fmt(card.balance)+' credit balance':''}</p><p className="muted">Unbilled linked EMI principal: {fmt(unbilled,true)}. Not part of statement due.</p>
        </Panel>
      </div>
      <div className="summary-rail"><div><span>Latest bill left</span><strong><Money value={main?remainingBill(main):0}/></strong><small>{main?'Due '+dateName(main.due):'No statement recorded'}</small></div>
        <div><span>Minimum left</span><strong><Money value={main?Math.max(0,main.minimum-main.paid):0}/></strong><small>After linked payments</small></div>
        <div><span>Reward points</span><strong>{points.toLocaleString('en-IN')}</strong><small>Manual points ledger</small></div>
        <div><span>Billing cycle</span><strong>{card.cycleDay?'Day '+card.cycleDay:'Manual'}</strong><small>{card.dueDay?'Typical due day '+card.dueDay:'Due date on each bill'}</small></div></div>
      <div className="toolbar">
        <button className="button primary" onClick={()=>p.open({kind:'entry',entryKind:'card-payment',account:card.id,statement:main?.id})}><ArrowUpRight size={16}/> Record payment</button>
        <button className="button secondary" onClick={()=>p.open({kind:'statement',account:card.id})}><FileText size={17}/> Add statement</button>
        <button className="button secondary" onClick={()=>p.open({kind:'rewards',account:card.id})}><Sparkles size={17}/> Update points</button>
      </div>
      <Panel title="Statement history" eyebrow="ISSUER SNAPSHOTS">
        {bills.length?<ul className="statement-list">{bills.map(s=>{
          const checked={...s,ledger:snap[s.id]??s.ledger};const diff=statementDifference(checked)
          return <li key={s.id}><div><strong>{s.name}</strong><small>{dateName(s.start)} to {dateName(s.close)} · Due {dateName(s.due)}</small>
            <small>Recorded on close: {fmt(Math.max(0,-checked.ledger),true)} · Paid {fmt(s.paid,true)}</small></div>
            <Badge tone={diff===0||roundingAccepted(checked)?'green':'amber'}>{diff===0?'Reconciled':roundingAccepted(checked)?'Issuer rounding':fmt(Math.abs(diff),true)+' difference'}</Badge>
            <div className="right"><Money value={s.total} precise/><small>{fmt(remainingBill(s),true)} left</small></div>
            <button className="button small secondary" onClick={()=>p.open({kind:'statement',id:s.id,account:card.id})}>Review</button>
          </li>
        })}</ul>:<Empty title="No statement snapshots" description="Add the total, minimum and dates from your issuer to track the bill separately."/>}
      </Panel>
      {p.data.rewards.some(r=>r.card===card.id)&&<Panel className="separate" title="Points activity"><ul className="simple-list">{p.data.rewards.filter(r=>r.card===card.id).sort((a,b)=>b.date.localeCompare(a.date)).map(r=><li key={r.id}><div><strong>{r.note}</strong><small>{dateName(r.date)}</small></div><strong>{r.points>0?'+':''}{r.points.toLocaleString('en-IN')} pts</strong></li>)}</ul></Panel>}
    </>}
  </>
}

export function People(p:ScreenProps) {
  const people=p.data.accounts.filter(a=>a.kind==='person'&&!a.archived)
  const [id,setId]=useState('');const person=people.find(x=>x.id===id)??people[0]
  const b=balances(people)
  return <>
    <Section eyebrow="MONEY BETWEEN PEOPLE" title="Shared money." description="Reimbursements, lending and borrowing, separate from your real cash." action={<Add label="Add a person" click={()=>p.open({kind:'account',entryKind:'person'})}/>}/>
    <div className="number-band halved"><div><small>Friends owe you</small><Money value={b.receivable}/></div><div><small>You owe friends</small><Money value={b.payable}/></div></div>
    {!person?<Panel><Empty title="No people yet" description="Add people before splitting an expense, lending money or recording a reimbursement."/></Panel>:<div className="detail-grid">
      <Panel title="People" className="side-panel"><ul className="switch-list">{people.map(a=><li key={a.id}><button aria-pressed={a.id===person.id} onClick={()=>setId(a.id)}>
        <span className="avatar">{a.name.slice(0,1)}</span><span><strong>{a.name}</strong><small>{a.balance>0?'Owes you':a.balance<0?'You owe':'Settled'}</small></span><Money value={Math.abs(a.balance)}/></button></li>)}</ul></Panel>
      <div><Panel title={person.name} eyebrow="PERSON LEDGER" action={<button className="text-button" onClick={()=>p.open({kind:'account',id:person.id})}>Edit person</button>}>
        <div className="toolbar inline"><button className="button primary" onClick={()=>p.open({kind:'entry',entryKind:person.balance>=0?'settle-in':'settle-out',person:person.id})}>Settle balance</button>
          <button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'lend',person:person.id})}>Lend money</button><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'borrow',person:person.id})}>Borrow</button></div>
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
    let alive=true;const job=work(p.ledger,'rollups',{from:project.start})
    job.promise.then(r=>{if(alive)setRolls(r)}).catch(e=>{if(alive)setFailure(errorText(e))})
    return()=>{alive=false;job.cancel()}
  },[project?.id,project?.start,p.ledger,p.rev])
  const totals=project?projectSlice(rolls,project.id):null
  return <>
    <Section eyebrow="MONEY WITH A PURPOSE" title="Trips & projects." description="See the complete cost of something, not just the individual transactions." action={<Add label="New trip or project" click={()=>p.open({kind:'project'})}/>}/>
    {!project||!totals?<Panel><Empty title="No projects yet" description="Give a trip or purchase goal a place of its own, then link relevant entries and EMIs."/></Panel>:<>
      <div className="segmented" aria-label="Select project">{projects.map(x=><button key={x.id} aria-pressed={x.id===project.id} onClick={()=>setId(x.id)}>{x.name}</button>)}</div>
      <div className="project-banner" style={{'--project':project.color} as React.CSSProperties}><Orbit/><div><span className="eyebrow"><MapPin size={15}/> {project.kind==='trip'?'TRIP':'PROJECT'} · {dateName(project.start)}{project.end?' – '+dateName(project.end):''}</span><h2>{project.name}</h2>
        <p>{project.notes??(project.people.length?project.people.length+' people linked':'Personal project')}</p><div className="avatar-stack">{project.people.map(id=><span className="avatar" key={id} title={p.data.accounts.find(a=>a.id===id)?.name}>{p.data.accounts.find(a=>a.id===id)?.name.slice(0,1)}</span>)}</div></div>
        <div className="project-banner-amount"><span>Total net cost</span><Money value={totals.gross-totals.refunded} precise/></div>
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

function CardPlan({ p, plan }: {p:ScreenProps;plan:ScreenProps['data']['plans'][number]}) {
  const t=plan.cardTerms!
  const quote=cardQuote(plan)
  const card=p.data.accounts.find(a=>a.id===plan.debt)
  const terms=p.data.statements.filter(s=>s.card===card?.id).toSorted((a,b)=>b.close.localeCompare(a.close))
  const last=terms[0]
  const unbilled=plan.emiAccount?principalLeft(plan):0
  const show=(mode:string,schedule?:string)=>p.open({kind:'card-emi-post',id:plan.id,entryKind:mode,schedule})
  return <>
    <Panel title={plan.name} eyebrow="INDIAN CREDIT CARD EMI" action={<Badge tone={plan.certainty==='exact'?'green':'amber'}>{plan.certainty==='exact'?'Exact · entered manually':'Estimated offer'}</Badge>}>
      <div className="plan-kind"><Badge>{offerNames[t.offer]}</Badge><span>{(t.aprBps/100).toFixed(2)}% APR · {(t.gstBps/100).toFixed(2)}% GST setting</span></div>
      <div className="plan-totals"><div><small>Unbilled plan principal</small><Money value={unbilled} precise/></div><div><small>Latest card statement due</small><Money value={last?remainingBill(last):0} precise/></div></div>
      <div className="plan-quote"><div><small>All-in projected</small><Money value={quote.expected} precise/></div><div><small>Extra vs paying in full</small><Money value={quote.expectedExtra} precise/></div><div><small>Finance costs incl. GST</small><Money value={quote.fees} precise/></div></div>
      <p className="caption">{fmt(t.checkout,true)} eligible checkout · {fmt(t.down,true)} down · {fmt(t.booked,true)} booked
        {t.offer==='upfront'?' · '+fmt(t.offset,true)+' offset built into checkout':t.offer==='cashback'?' · '+fmt(t.offset,true)+' promised cashback, '+fmt(quote.credited,true)+' posted':''}.
        {t.offerDate?' Offer date '+dateName(t.offerDate,true)+'.':''}
        {t.offer==='cashback'?' Projected cost without unposted cashback: '+fmt(quote.realizedEstimate,true)+'.':''}</p>
      <div className="toolbar inline">
        {!plan.emiAccount&&!plan.closed&&<button className="button primary" onClick={()=>show('convert')}>Confirm issuer conversion</button>}
        {t.offer==='cashback'&&<button className="button secondary" onClick={()=>show('offset')}>Post cashback or clawback</button>}
        {plan.emiAccount&&!plan.closed&&unbilled>0&&<button className="button secondary" onClick={()=>show('close')}>Post issuer closure</button>}
        {plan.closed&&<Badge tone="green">Closed {dateName(plan.closed,true)}</Badge>}
      </div>
    </Panel>
    <Panel className="separate" title="Installments" eyebrow="SCHEDULED VS ACTUAL CARD POSTINGS" action={<Badge>{plan.installments.length} rows</Badge>}>
      <div className="schedule-table card-schedule" role="table" aria-label="Installment schedule">
        <div className="schedule-cols schedule-heading" role="row">{['Due / posted','Principal','Interest + GST','Fees + GST','Card charge','Status'].map(x=><span key={x} role="columnheader">{x}</span>)}</div>
        {plan.installments.map(i=>{
          const actual=i.actual, row=actual??expectedRow(i)
          const linked=terms.find(s=>s.id===actual?.statement)
          return <div className="schedule-cols" role="row" key={i.id}>
            <strong role="cell">{dateName(i.due,true)}<small>{actual?'Posted '+dateName(actual.day):plan.closed?'Closed before posting':i.roundingDelta?'Final rounding '+fmt(i.roundingDelta,true):'Scheduled'}</small></strong>
            <span role="cell"><Money value={row.principal} precise/></span>
            <span role="cell"><Money value={row.interest} precise/><small>+{fmt(row.interestGst,true)}</small></span>
            <span role="cell"><Money value={row.fee} precise/><small>+{fmt(row.feeGst,true)}</small></span>
            <span role="cell"><Money value={billTotal(row)} precise/>{row.adjustment!==0&&<small>{fmt(row.adjustment,true)} rounding</small>}</span>
            <span role="cell">{actual?<Badge tone="green">{linked&&remainingBill(linked)===0?'Paid':'Posted'}</Badge>:plan.emiAccount&&!plan.closed?<button className="button small secondary" onClick={()=>show('bill',i.id)} aria-label={'Post installment due '+dateName(i.due,true)}>Post</button>:<Badge>Forecast</Badge>}</span>
          </div>
        })}
      </div>
      <p className="caption">Statements and actual lender amounts supersede any forecast. A separate bank-to-card payment clears the card balance, not this plan’s unbilled principal.</p>
    </Panel>
  </>
}
export function Plans(p:ScreenProps) {
  const [id,setId]=useState('');const plan=p.data.plans.find(x=>x.id===id)??p.data.plans[0]
  return <>
    <Section eyebrow="REPAYMENTS" title="Plans & EMIs." description="Separate the amount you bought from the amount you’re still repaying." action={<Add label="New repayment plan" click={()=>p.open({kind:'plan'})}/>}/>
    {!plan?<Panel><Empty title="No repayment schedules" description="Record a card purchase or draw a loan first, then add its lender schedule."/></Panel>:<div className="detail-grid">
      <Panel title="Your plans" className="side-panel"><ul className="switch-list">{p.data.plans.map(a=><li key={a.id}><button aria-pressed={a.id===plan.id} onClick={()=>setId(a.id)}>
        <span className="squared"><CalendarDays size={18}/></span><span><strong>{a.name}</strong><small>{a.certainty==='exact'?'Lender schedule':'Estimate'}</small></span><Money value={principalLeft(a)}/></button></li>)}</ul></Panel>
      <div className="plan-main">{plan.cardTerms?<CardPlan p={p} plan={plan}/>:<>
        <Panel title={plan.name} eyebrow="REPAYMENT SCHEDULE" action={<Badge tone={plan.certainty==='exact'?'green':'amber'}>{plan.certainty==='exact'?'Exact · entered manually':'Estimated'}</Badge>}>
          <div className="plan-totals"><div><small>Principal left</small><Money value={principalLeft(plan)} precise/></div><div><small>Interest &amp; fees left</small><Money value={sum(plan.installments.map(i=>i.interest+i.fee-i.paidInterest-i.paidFee))} precise/></div></div>
          <p className="muted">{p.data.accounts.find(a=>a.id===plan.debt)?.name} · {plan.installments.filter(i=>!installmentDue(i)).length} of {plan.installments.length} paid
            {plan.noCost?' · No-cost EMI · '+fmt(plan.subsidy)+' interest offset recorded':''}</p>
        </Panel>
        <Panel className="separate schedule-panel" title="Installments" eyebrow="PLANNED AND ACTUAL" action={<Badge>{plan.installments.length} total</Badge>}>
          <div className="schedule-table" role="table" aria-label="Installment schedule">
            <div className="schedule-cols schedule-heading" role="row">{['Due date','Principal','Interest','Fees','Outstanding','Status'].map(x=><span key={x} role="columnheader">{x}</span>)}</div>
            {plan.installments.map(i=><div className="schedule-cols" role="row" key={i.id}>
              <strong role="cell">{dateName(i.due,true)}<small>{fmt(i.paidPrincipal+i.paidInterest+i.paidFee,true)} paid</small></strong>
              <span role="cell"><Money value={i.principal} precise/></span><span role="cell"><Money value={i.interest} precise/></span>
              <span role="cell"><Money value={i.fee} precise/></span><span role="cell"><Money value={installmentDue(i)} precise/></span>
              <span role="cell">{installmentDue(i)?<button className="button small secondary" aria-label={'Pay installment due '+dateName(i.due,true)} onClick={()=>p.open({kind:'installment',id:plan.id,schedule:i.id})}>Record</button>:<Badge tone="green">Paid</Badge>}</span>
            </div>)}
          </div>
        </Panel>
      </>}</div>
    </div>}
  </>
}

export function Subscriptions(p:ScreenProps) {
  const records=p.data.subscriptions.toSorted((a,b)=>a.next.localeCompare(b.next))
  const active=records.filter(s=>s.status==='active')
  const monthly=Math.round(sum(active.map(s=>Math.round(s.amount/({monthly:1,quarterly:3,yearly:12}[s.cadence])))))
  return <>
    <Section eyebrow="THINGS THAT RENEW" title="Subscriptions." description="Keep an intentional list of the software and services you pay for." action={<Add label="Add subscription" click={()=>p.open({kind:'subscription'})}/>}/>
    <div className="number-band halved"><div><small>Active subscriptions</small><strong>{active.length}</strong></div><div><small>Monthly equivalent · estimate</small><Money value={monthly}/></div></div>
    <Panel title="Renewal calendar" eyebrow="NO AUTOMATIC POSTINGS">
      {records.length?<ul className="statement-list roomy">{records.map(s=><li key={s.id}><div><strong>{s.name}</strong><small>{p.data.catalog.categories.find(c=>c.id===s.category)?.name} · {p.data.accounts.find(a=>a.id===s.account)?.name}</small><small>{s.lastPaid?'Last recorded '+dateName(s.lastPaid,true)+' · ':''}{s.cadence}</small></div>
        <div><Badge tone={s.status==='active'?(s.next<p.day?'amber':'green'):'soft'}>{s.status==='active'?(s.next<p.day?'Pending · overdue':'Pending') : s.status}</Badge><small>Next: {dateName(s.next,true)}</small></div>
        <Money value={s.amount} precise/><div className="inline-actions">
          {s.status==='active'&&<button className="button small secondary" onClick={()=>p.open({kind:'entry',subscription:s.id,entryKind:'purchase'})}>Record paid</button>}
          <button className="button small plain" onClick={()=>p.open({kind:'subscription',id:s.id})}>Edit</button></div></li>)}</ul>:
        <Empty title="No subscriptions yet" description="Track your AI plans, media, storage and other recurring bills in one place."/>}
    </Panel>
  </>
}

export function Holdings(p:ScreenProps) {
  const holdings=p.data.accounts.filter(a=>holdingKinds.includes(a.kind)&&!a.archived)
  return <>
    <Section eyebrow="LONG-TERM MONEY" title="Holdings." description="Manual valuations and schedules for investments, fixed deposits and insurance." action={<Add label="New holding account" click={()=>p.open({kind:'account',entryKind:'investment'})}/>}/>
    <div className="number-band halved"><div><small>Combined holding value</small><Money value={sum(holdings.map(h=>h.balance))}/></div><div><small>Scheduled items</small><strong>{p.data.holdings.filter(h=>h.next).length}</strong></div></div>
    <Panel title="Holdings accounts" action={<button className="text-button" onClick={()=>p.open({kind:'holding'})}><Plus size={17}/> Add schedule</button>}>
      {!holdings.length?<Empty title="No holdings" description="Add an investment, deposit or insurance account to start tracking it."/>:<ul className="record-list">{holdings.map(a=><li key={a.id}><span className="squared"><AccountIcon account={a.kind}/></span><div><strong>{a.name}</strong><small>{accountLabels[a.kind]}</small></div>
        <Money value={a.balance} precise/><button className="button small secondary" onClick={()=>p.open({kind:'entry',entryKind:'valuation',account:a.id})}>Valuation</button></li>)}</ul>}
    </Panel>
    <Panel className="separate" title="Maturities & premium dates">
      {!p.data.holdings.length?<Empty title="No schedule recorded" description="Add statements, maturity dates, expected amounts and manual premium dates."/>:<ul className="statement-list">{p.data.holdings.map(h=><li key={h.id}>
        <div><strong>{h.name}</strong><small>{h.note??p.data.accounts.find(a=>a.id===h.account)?.name}</small></div>
        <Badge>{h.next?dateName(h.next,true):'No date'}</Badge><div className="right"><Money value={h.expected??0}/><small>{h.cadence??'Manual'}</small></div><button className="button small secondary" onClick={()=>p.open({kind:'holding',id:h.id})}>Edit</button></li>)}</ul>}
    </Panel>
  </>
}
export function Budgets(p:ScreenProps) {
  const budgets=p.data.budgets.filter(b=>b.month===p.month), roll=p.data.months.find(r=>r.month===p.month)
  const setAside=sum(p.data.reserves.map(r=>r.amount))
  return <>
    <Section eyebrow="GUARDRAILS" title="Budgets & reserves." description="A budget guides spending. A reserve marks cash set aside without moving it." action={<Add label="New budget" click={()=>p.open({kind:'budget'})}/>}/>
    <div className="number-band halved"><div><small>Budgeted for {monthName(p.month,false)}</small><Money value={sum(budgets.map(b=>b.amount))}/></div><div><small>Total reserved</small><Money value={setAside}/></div></div>
    <div className="overview-grid"><Panel title="Monthly budgets">{budgets.length?<ul className="budget-list">{budgets.map(b=>{
      const c=p.data.catalog.categories.find(c=>c.id===b.category), spent=roll?.categories[b.category]??0
      const progress=Math.max(0,Math.min(100,spent/b.amount*100))
      return <li key={b.id}><button onClick={()=>p.open({kind:'budget',id:b.id})}><span className="entry-icon" style={{background:c?.tint}}><CategoryIcon name={c?.icon}/></span><span><strong>{c?.name??'Category'}</strong><small>{fmt(spent)} of {fmt(b.amount)}</small></span><ChevronRight size={16}/></button><div className={'progress '+(spent>b.amount?'over':'')} role="progressbar" aria-label={c?.name??'Budget'} aria-valuenow={Math.round(progress)}><span style={{width:progress+'%'}}/></div></li>
    })}</ul>:<Empty title="No budgets this month" description="Pick a category and enter its spending target."/>}</Panel>
      <Panel title="Reserves" action={<button className="text-button" onClick={()=>p.open({kind:'reserve'})}><Plus size={17}/> New reserve</button>}>
        {p.data.reserves.length?<ul className="simple-list">{p.data.reserves.map(r=><li key={r.id}><div><strong>{r.name}</strong><small>{p.data.accounts.find(a=>a.id===r.account)?.name}{r.goal?' · Goal '+fmt(r.goal):''}</small></div><Money value={r.amount}/><button className="button small plain" onClick={()=>p.open({kind:'reserve',id:r.id})}>Edit</button></li>)}</ul>:<Empty title="Nothing reserved" description="Earmark some of an account balance for a future purpose."/>}</Panel>
    </div>
  </>
}
export function Reports(p:ScreenProps) {
  const [range,setRange]=useState({from:addMonths(p.month+'-01',-5),through:monthEnd(p.month)})
  const [rolls,setRolls]=useState<Rollup[]>([]),[reportError,setError]=useState(''),[loading,setLoading]=useState(true)
  useEffect(()=>{
    setLoading(true);setError('');let alive=true
    const job=work(p.ledger,'rollups',range)
    job.promise.then(r=>{if(alive){setRolls(r);setLoading(false)}}).catch(e=>{if(alive){setError(errorText(e));setLoading(false)}})
    return()=>{alive=false;job.cancel()}
  },[range,p.ledger,p.rev])
  const totals=p.data.catalog.categories.map(c=>({...c,amount:sum(rolls.map(r=>r.categories[c.id]??0))})).filter(c=>c.amount!==0).sort((a,b)=>b.amount-a.amount)
  const maximum=Math.max(1,...totals.map(c=>Math.abs(c.amount)))
  const b=balances(p.data.accounts)
  const exportTotals=()=>{
    const csv=['Month,Income INR,Personal spending INR,Cashback INR,Refunds INR,Cash in INR,Cash out INR',...rolls.map(r=>[r.month,...[r.income,r.spend,r.cashback,r.refund,r.cashIn,r.cashOut].map(n=>(n/100).toFixed(2))].join(','))].join('\n')
    const file=new Blob([csv],{type:'text/csv'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.download='spendfolio-report.csv';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <>
    <Section eyebrow="THE BIG PICTURE" title="Reports." description="Look back over your cash flow, category spending and account composition." action={<button className="button secondary" disabled={loading||!rolls.length||Boolean(reportError)} onClick={exportTotals}><ArrowDownToLine size={17}/> Export totals CSV</button>}/>
    <div className="toolbar report-controls"><Field label="From"><input type="date" value={range.from} onChange={e=>setRange({...range,from:e.target.value})}/></Field><Field label="Through"><input type="date" value={range.through} onChange={e=>setRange({...range,through:e.target.value})}/></Field>
      <span className="muted" role="status">{loading?'Preparing report on this device…':rolls.length+(rolls.length===1?' month with activity':' months with activity')}</span></div>
    {reportError&&<p className="notice error" role="alert">{reportError}</p>}
    <div className="number-band"><div><small>Income in period</small><Money value={sum(rolls.map(r=>r.income))}/></div><div><small>Personal spending</small><Money value={sum(rolls.map(r=>r.spend))}/></div><div><small>Cashback</small><Money value={sum(rolls.map(r=>r.cashback))}/></div><div><small>Refunds</small><Money value={sum(rolls.map(r=>r.refund))}/></div></div>
    <div className="overview-grid"><Panel title="Cash flow" eyebrow="LAST SIX MONTHS IN RANGE" className="chart-panel"><Bars rolls={rolls} month={range.through.slice(0,7)||p.month} large/><p className="caption"><ArrowDownLeft size={15}/> Green: cash in <ArrowUpRight size={15}/> Violet: cash out</p></Panel>
      <Panel title="Where you spent" eyebrow="PERSONAL SHARE, NET OF REFUNDS">
        {totals.length?<ul className="budget-list report-cats">{totals.map(c=><li key={c.id}><div><span className="entry-icon" style={{background:c.tint}}><CategoryIcon name={c.icon}/></span><strong>{c.name}</strong><Money value={c.amount}/></div><div className="progress"><span style={{width:Math.abs(c.amount)/maximum*100+'%',background:c.tint}}/></div></li>)}</ul>:<Empty title="No category spending here" description="Try a range with expense entries."/>}
      </Panel></div>
    <Panel className="separate" title="Balance breakdown" eyebrow="CURRENT, NOT PERIOD-END" action={<Globe2 className="subtle-icon" size={22}/>}>
      <ul className="simple-list">{[['Liquid accounts',b.cash],['Holdings',b.holdings],['Credit card balances',b.cards],['Loan balances',b.loans],['People owe you',b.receivable],['You owe people',-b.payable],['Net worth',b.net]].map(([name,v])=><li key={name}><strong>{name}</strong><Money value={Number(v)} precise/></li>)}</ul>
    </Panel>
  </>
}
