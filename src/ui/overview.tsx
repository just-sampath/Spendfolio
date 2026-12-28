import { ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronRight, CirclePlus, CreditCard, PiggyBank, Users, Wallet } from 'lucide-react'
import { addMonths, dateName, fmt, installmentDue, monthName, remainingBill, sum } from '../domain/math'
import { billTotal, expectedRow } from '../domain/card-emi'
import { balances } from '../data/queries'
import type { Rollup } from '../domain/model'
import type { ScreenProps } from './types'
import { Badge, Empty, EntryList, Money, Panel, Section } from './common'

export function Orbit() {
  return <svg className="orbit" viewBox="0 0 450 380" fill="none" aria-hidden="true">
    <g stroke="currentColor" strokeWidth="1">
      <ellipse cx="306" cy="225" rx="122" ry="209" transform="rotate(-30 306 225)"/>
      <ellipse cx="306" cy="225" rx="147" ry="206" transform="rotate(-30 306 225)" opacity=".72"/>
      <ellipse cx="306" cy="225" rx="174" ry="209" transform="rotate(-30 306 225)" opacity=".53"/>
      <ellipse cx="306" cy="225" rx="199" ry="213" transform="rotate(-30 306 225)" opacity=".35"/>
      <ellipse cx="306" cy="225" rx="224" ry="217" transform="rotate(-30 306 225)" opacity=".22"/>
      <path d="M0 227h450M305 0v380" strokeDasharray="2 7" opacity=".4"/>
      <circle cx="306" cy="225" r="32" opacity=".35"/>
    </g>
    <path d="M306 206q4 15 19 19-15 4-19 19-4-15-19-19 15-4 19-19Z" fill="currentColor"/>
    <circle cx="158" cy="115" r="3" fill="currentColor"/><circle cx="388" cy="108" r="4" fill="currentColor"/>
  </svg>
}
export function Bars({rolls,month,large=false}:{rolls:Rollup[];month:string;large?:boolean}) {
  const months=Array.from({length:6},(_,i)=>addMonths(month+'-01',i-5).slice(0,7))
  const items=months.map(m=>({m,roll:rolls.find(r=>r.month===m)}))
  const max=Math.max(100,...items.flatMap(({roll})=>[roll?.cashIn??0,roll?.cashOut??0]))
  return <div className={'bar-view '+(large?'expanded':'')} aria-label="Six months of cash in and cash out">
    <div className="chart-axis">
      {[max,max*2/3,max/3,0].map((v,i)=><span key={i}>{v>10000?'₹'+(v/100_000).toLocaleString('en-IN',{maximumFractionDigits:0})+'k':fmt(v)}</span>)}
    </div>
    <div className="bar-plot">
      <div className="gridlines"><i/><i/><i/><i/></div>
      {items.map(({m,roll},i)=><div className={'bar-set '+(i===5?'current':'')} key={m}>
        <div className="bars">
          <span className="bar one" style={{height:String(Math.max(0,(roll?.cashIn??0)/max*100))+'%'}} title={'In: '+fmt(roll?.cashIn??0)}/>
          <span className="bar two" style={{height:String(Math.max(0,(roll?.cashOut??0)/max*100))+'%'}} title={'Out: '+fmt(roll?.cashOut??0)}/>
        </div>
        <span className="bar-label">{monthName(m,false).slice(0,3)}</span>
      </div>)}
    </div>
  </div>
}
export function upcoming(p:ScreenProps) {
  const latest=new Map<string,ScreenProps['data']['statements'][number]>()
  for(const s of p.data.statements.filter(x=>x.close<=p.day)){const old=latest.get(s.card);if(!old||old.close<s.close)latest.set(s.card,s)}
  return [
    ...[...latest.values()].filter(s=>remainingBill(s)>0).map(s=>({id:s.id,label:p.data.accounts.find(a=>a.id===s.card)?.name??'Card statement',type:'Card balance due',day:s.due,amount:remainingBill(s),route:'cards' as const})),
    ...p.data.subscriptions.filter(s=>s.status==='active').map(s=>({id:s.id,label:s.name,type:'Renews',day:s.next,amount:s.amount,route:'subscriptions' as const})),
    ...p.data.plans.flatMap(p=>{const row=p.closed?undefined:p.installments.find(i=>p.cardTerms?!i.actual:installmentDue(i)>0);return row?[{id:p.id,label:p.name,type:p.cardTerms?'Upcoming card EMI':'Installment due',day:row.due,amount:p.cardTerms?billTotal(expectedRow(row)):installmentDue(row),route:'plans' as const}]:[]}),
    ...p.data.holdings.flatMap(h=>h.next?[{id:h.id,label:h.name,type:'Holding schedule',day:h.next,amount:h.expected??0,route:'holdings' as const}]:[]),
  ].sort((a,b)=>a.day.localeCompare(b.day)||a.label.localeCompare(b.label))
}
export function Overview(p:ScreenProps) {
  const {data,month,navigate,open,inspect}=p
  const b=balances(data.accounts); const held=sum(data.reserves.map(r=>r.amount))
  const roll=data.months.find(r=>r.month===month), old=data.months.find(r=>r.month===addMonths(month+'-01',-1).slice(0,7))
  const soon=upcoming(p).slice(0,4)
  const compare=roll&&old&&old.spend>0?Math.round((roll.spend-old.spend)/old.spend*100):null
  return <>
    <Section eyebrow="THE MONEY BOOK" title="Money in focus." description="The whole picture, from everyday spending to what you owe. " action={<Badge tone={p.demo?'amber':'green'}>{p.demo?'Sample workspace':'Private vault'}</Badge>}/>
    {!data.accounts.length&&<Panel className="first-step"><Empty title="Your book starts here" description="Add your first bank account, wallet or cash balance. Then start recording the money you move." action={<button className="button primary" onClick={()=>open({kind:'account'})}><CirclePlus size={17}/> Add an account</button>}/></Panel>}
    <div className="overview-grid">
      <section className="folio-hero">
        <Orbit/>
        <div className="hero-top"><span className="hero-badge"><span/> LIVE BALANCES</span><span className="hero-index">FIG. 01</span></div>
        <p className="hero-label">Your net worth</p>
        <Money value={b.net} className="net" precise/>
        <p className="hero-caption">Everything you own, less everything you owe.</p>
        <div className="mobile-priority"><div><small>Available after reserves</small><Money value={b.cash-held}/></div><div><small>Personal spend this month</small><Money value={roll?.spend??0}/></div></div><div className="hero-divider"/>
        <dl className="hero-foot"><div><dt><Wallet size={14}/> Liquid money</dt><dd><Money value={b.cash}/></dd></div>
          <div><dt><PiggyBank size={14}/> Set aside</dt><dd><Money value={held}/></dd></div>
          <div className="wide-balance"><dt><CreditCard size={14}/> Cards &amp; loans</dt><dd><Money value={Math.max(0,-b.cards-b.loans)}/></dd></div>
          <div className="compact-balance"><dt><CreditCard size={14}/> Card payable</dt><dd><Money value={sum(data.accounts.filter(a=>a.kind==='card').map(a=>Math.max(0,-a.balance)))}/></dd></div>
          <div className="compact-balance"><dt><CreditCard size={14}/> Loan principal</dt><dd><Money value={sum(data.accounts.filter(a=>a.kind==='loan').map(a=>Math.max(0,-a.balance)))}/></dd></div>
          <div><dt><Users size={14}/> Friends owe you</dt><dd><Money value={b.receivable}/></dd></div>
          <div className="compact-balance"><dt><Users size={14}/> You owe friends</dt><dd><Money value={b.payable}/></dd></div></dl>
      </section>
      <Panel className="chart-panel" title="Cash flow" eyebrow="MONEY IN MOTION" action={<button className="icon-button plain" aria-label="Open reports" onClick={()=>navigate('reports')}><ArrowUpRight size={20}/></button>}>
        <div className="flow-totals"><div><small><ArrowDownLeft size={14}/> In</small><strong><Money value={roll?.cashIn??0}/></strong></div><div><small><ArrowUpRight size={14}/> Out</small><strong><Money value={roll?.cashOut??0}/></strong></div></div>
        <Bars rolls={data.months} month={month}/>
        <div className="chart-foot"><span><span className="dot green-dot"/> Cash in</span><span><span className="dot violet-dot"/> Cash out</span><small>{monthName(month)}</small></div>
      </Panel>
    </div>
    <div className="summary-rail">
      <div><span>Personal spending</span><strong><Money value={roll?.spend??0}/></strong>{compare!==null&&<small>{compare===0?'Flat vs prior month':(compare>0?'+':'')+compare+'% vs prior month'}</small>}</div>
      <div><span>Income</span><strong><Money value={roll?.income??0}/></strong><small>Excludes reimbursements</small></div>
      <div><span>Available cash</span><strong><Money value={b.cash-held}/></strong><small>After reserves</small></div>
      <div><span>Refunds &amp; cashback</span><strong><Money value={sum([roll?.refund??0,roll?.cashback??0])}/></strong><small>Tracked separately</small></div>
    </div>
    <div className="overview-grid lower-grid">
      <Panel className="ledger-panel" title="Latest entries" eyebrow="THE EVERYDAY LEDGER" action={<button className="text-button" onClick={()=>navigate('activity')}>All activity <ArrowRight size={15}/></button>}>
        {data.recent.length?<EntryList items={data.recent.slice(0,5)} accounts={data.accounts} categories={data.catalog.categories} inspect={inspect}/>:<Empty title="Nothing recorded this month" description="Add an entry whenever money moves."/>}
      </Panel>
      <Panel className="due-panel" title="On the horizon" eyebrow="UP NEXT" action={<CalendarDays className="subtle-icon" size={21}/>}>
        {soon.length?<ul className="due-list">{soon.map(a=><li key={a.id}><button onClick={()=>navigate(a.route)}>
          <span className="date-chip"><strong>{a.day.slice(-2)}</strong><small>{dateName(a.day).replace(/^[0-9]+\s/,'')}</small></span>
          <span><strong>{a.label}</strong><small>{a.type}</small></span><Money value={a.amount}/><ChevronRight size={14}/></button></li>)}</ul>:<Empty title="All clear" description="Bills, repayments and renewals will appear here."/>}
      </Panel>
    </div>
  </>
}
