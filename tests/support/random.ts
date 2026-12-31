import { emi, posting } from './book'
import type { Book } from './book'
import type { Claim, Document, Entry, Holding, Obligation, Plan, RewardProgram, Statement, Subscription } from '../../src/domain/core/model'
import { openShare } from '../../src/domain/ledger/obligations'

/** A small repeatable generator, so a failure names the run that caused it. */
export const random=(seed:number)=>()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
export const day=(n:number)=>new Date(Date.UTC(2026,10,1+n)).toISOString().slice(0,10)
const LAST=day(57)
type Loose=Record<string,unknown>

export async function openBook(b:Book){
  await b.account('bank','bank',50_000_00);await b.account('cash','cash',2000_00);await b.account('card','card');await b.account('other','card')
  await b.account('ann','person');await b.account('raj','person');await b.account('loan','loan',-10_000_00);await b.account('fund','investment');await b.account('policy','insurance')
  await b.run({type:'save',record:{type:'project',id:'trip',name:'Trip',kind:'trip',start:day(5),color:'#777390',people:['ann'],status:'open'}})
  for(const [id,account] of [['music','card'],['news','bank']])await b.run({type:'save',record:{type:'subscription',id,name:id,amount:100_00,category:'tools',account,next:day(2),cadence:'monthly',status:'active',reminder:false}})
  await b.run({type:'save',record:{type:'holding',id:'cover',name:'Cover',account:'policy',invested:0,next:day(6),expected:900_00,cadence:'monthly'}})
  await b.run({type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Points',checkout:{points:4,value:100}}})
  await b.run({type:'reward',day:day(0),card:'card',points:20_000,kind:'earn'})
}
/** One plausible action on this book, or nothing when the pick does not apply. */
export function nextAction(b:Book,r:()=>number,step:number):Loose|undefined {
  const pick=<T>(list:T[])=>list[Math.floor(r()*list.length)],amount=(top=500)=>100*(1+Math.floor(r()*top))+(r()<.3?Math.floor(r()*100):0)
  const entries=([...b.adapter.records.get('entries')!.values()] as Entry[]),docs=[...b.adapter.records.get('documents')!.values()] as Document[]
  const of=<T extends Document>(type:T['type'])=>docs.filter((d):d is T=>d.type===type),active=entries.filter(e=>!e.voided&&e.kind!=='reversal')
  const bills=of<Statement>('statement'),statement=pick(bills),card=pick(['card','card','other']),deleted=of<Extract<Document,{type:'deletion'}>>('deletion').filter(d=>!d.restored)
  // Closing days decide most of what can go wrong, so they come up often.
  const on=statement&&r()<.35?statement.close:day(Math.floor(r()*58)),entry=pick(active)?.id,purchase=pick(active.filter(e=>e.kind==='purchase')),claim=purchase&&of<Claim>('claim').find(q=>q.id===purchase.id)
  const share=claim?.shares.find(s=>openShare(s)>0),debt=pick(of<Obligation>('obligation').filter(o=>o.remaining)),owed=pick(of<Obligation>('obligation').filter(o=>o.remaining<0)),plan=pick(of<Plan>('plan')),row=plan?.installments.find(i=>!i.actual)
  const sub=pick(of<Subscription>('subscription')),cover=pick(of<Holding>('holding')),program=of<RewardProgram>('reward-program')[0],rate=program?.checkout
  const credit=statement&&r()<.6?{statementCredit:{id:statement.id,amount:amount(40),...(r()<.3?{minimum:amount(5)}:{})}}:{}
  const shares=()=>r()<.5?[]:r()<.5?[{person:'ann',amount:300_00}]:[{person:'ann',amount:200_00},{person:'raj',amount:133_33}]
  const names=()=>({merchant:pick([undefined,'Corner shop',' CORNER SHOP','Café']),tags:pick([[],['work'],['Work','gift']]),note:pick([undefined,'gift note'])})
  const buy=(extra:Loose={}):Loose=>({type:'purchase',...names(),day:on,funding:r()<.3?[{account:card,amount:amount()+400_00},{account:'bank',amount:amount()}]:[{account:pick([card,'bank','cash']),amount:amount()+400_00}],category:pick(['food','travel']),shares:shares(),...(r()<.4?{project:'trip'}:{}),...extra})
  return pick<()=>Loose|undefined>([
    ()=>buy(r()<.3?{nextCycle:[card]}:{}),()=>buy(),
    ()=>({type:'purchase',day:on,funding:[{account:card,amount:5000_00}],category:'food',shares:[{person:'ann',amount:500_00}]}),
    ()=>rate&&{type:'purchase',day:on,funding:[{account:card,amount:500_00}],category:'food',shares:[],checkout:500_00+100*rate.value/rate.points*4,redemption:{card:'card',points:400}},
    ()=>sub&&{type:'purchase',day:on,funding:[{account:sub.account,amount:amount()}],category:'tools',shares:[],subscription:sub.id,subscriptionDue:sub.next},
    ()=>sub&&{type:'purchase',day:on,funding:[{account:sub.account,amount:amount()}],category:'tools',shares:[],subscription:sub.id,subscriptionDue:sub.next},
    ()=>cover?.next?{type:'purchase',day:on,funding:[{account:'bank',amount:amount()}],category:'other',shares:[],holding:cover.id,holdingDue:cover.next}:undefined,
    ()=>sub&&{type:'save',day:LAST,record:{...sub,status:pick(['active','active','paused']),cadence:pick(['monthly','monthly','quarterly'])}},
    ()=>({type:'card-payment',day:on,card,funding:[{account:pick(['bank','cash']),amount:amount()}],...(r()<.4&&statement?{statement:statement.id}:{})}),
    ()=>({type:'card-payment',day:statement?.close??on,card:statement?.card??card,funding:[{account:'bank',amount:amount()}]}),
    ()=>share&&{type:'card-payment',day:on,card,purchase:purchase.id,funding:[{account:share.person,amount:Math.min(openShare(share),amount(100))},...(r()<.5?[{account:'bank',amount:amount()}]:[])]},
    ()=>purchase&&{type:'refund',day:on,...(r()<.3?names():{}),account:pick([card,'bank']),purchase:purchase.id,amount:amount(200),...(r()<.2?{category:'other'}:{})},
    ()=>purchase&&{type:'refund',day:on,account:pick([card,'bank']),purchase:purchase.id,amount:100_00,allocation:{own:r()<.5?100_00:0,shares:[{person:'ann',amount:100_00}]}},
    ()=>({type:'cashback',day:on,account:card,amount:amount(60),...credit,...(purchase&&r()<.4?{purchase:purchase.id}:{})}),
    ()=>({type:'cashback',day:statement?.close??on,account:statement?.card??card,amount:amount(60)+40_00,...credit}),
    ()=>{const loose=pick(active.filter(e=>e.kind==='cashback'&&!e.linked));return loose&&purchase&&{type:'link-cashback',day:LAST,purchase:purchase.id,credit:loose.id}},
    ()=>({type:pick(['lend','borrow','settle-in','settle-out']),day:on,person:pick(['ann','ann','raj']),account:pick(['bank','cash']),amount:amount(200)}),
    ()=>share&&{type:'settle-in',day:on,person:share.person,account:'bank',amount:Math.min(openShare(share),amount(200)),purchase:purchase.id},
    ()=>({type:'borrow',day:day(3),person:'raj',account:'bank',amount:400_00}),
    ()=>owed&&{type:'settle-out',day:on>owed.day?on:LAST,person:owed.person,account:'bank',amount:Math.min(-owed.remaining,amount(150))},
    ()=>debt&&{type:debt.remaining>0?'settle-in':'settle-out',day:LAST,person:debt.person,account:'bank',amount:Math.min(Math.abs(debt.remaining),amount(200)),obligation:debt.id},
    ()=>({type:'loan-draw',day:on,loan:'loan',account:'bank',amount:amount()}),
    ()=>({type:'transfer',day:on,...names(),from:'bank',to:pick(['fund','cash']),amount:amount()}),()=>({type:'income',day:on,...names(),account:'bank',amount:amount()}),
    ()=>({type:'adjustment',day:on,account:pick(['bank','card','ann','raj']),amount:amount(50)*pick([1,-1])}),()=>({type:'valuation',day:on,account:'fund',amount:amount(50)}),
    ()=>({type:'reconcile',day:LAST,account:pick(['bank','card','ann']),reported:amount()*pick([1,-1])}),
    ()=>({type:'statement',day:LAST,statement:{id:pick(['s1','s2','s3']),name:'Bill',card,start:day(pick([0,0,25])),close:r()<.4&&active.length?pick(active).day:day(Math.floor(r()*50)),due:LAST,total:amount()*pick([1,4]),minimum:pick([0,10_00]),rounding:r()<.2}}),
    ()=>statement&&{type:'statement',day:LAST,statement:{id:statement.id,name:'Bill',card:statement.card,start:statement.start,close:r()<.3?on:statement.close,due:statement.due,total:amount()*pick([1,4]),minimum:0,rounding:false}},
    ()=>statement&&r()<.3?{type:'statement-withdraw',day:LAST,statement:statement.id}:undefined,
    ()=>entry&&statement?{type:'bill-link',day:LAST,entry,...(r()<.7?{statement:statement.id,...(r()<.7?{amount:amount(80)}:{})}:{})}:undefined,
    ()=>{const near=statement&&pick(active.filter(e=>['card-payment','refund','cashback'].includes(e.kind)&&e.day>=statement.close&&e.legs.some(l=>l.account===statement.card)));return near&&{type:'bill-link',day:LAST,entry:near.id,...(r()<.7?{statement:statement!.id,...(near.kind==='card-payment'?{}:{amount:Math.min(near.amount,amount(60))})}:{})}},
    ()=>purchase&&{type:'bill-link',day:LAST,entry:purchase.id,nextCycle:r()<.6?[card]:[]},
    ()=>purchase&&emi('plan'+step,purchase.id,5000_00,2,day(5)),
    ()=>plan&&{type:pick(['emi-convert','emi-convert','plan-cancel']),day:on,plan:plan.id},
    ()=>plan&&row&&{type:'emi-bill',day:on,plan:plan.id,installment:row.id,actual:posting(on,row.principal)},
    ()=>entry?{type:'amend',day:LAST,entry,label:'Renamed',...names(),...(r()<.3?{note:' spaced ',tags:['later']}:{})}:undefined,
    ()=>({type:'reward-program',program:{...program,checkout:{points:4,value:pick([100,200])}}}),
    ()=>({type:'catalog',categories:(docs.find(d=>d.id==='catalog') as Extract<Document,{type:'catalog'}>).categories.map(c=>c.id==='travel'?{...c,archived:!c.archived}:c)}),
    ()=>entry===undefined?undefined:{type:'correct',id:'fix'+step,day:LAST,entry,...pick([{},{reason:'  '},{reason:' Wrong amount '},{reason:'Wrong amount'}]),...(r()<.8?{replacement:{...pick<()=>Loose>([buy,buy,()=>({type:'transfer',day:on,...names(),from:'bank',to:'fund',amount:amount()}),()=>({type:'income',day:on,...names(),account:'bank',amount:amount()})])(),id:'fix'+step+':corrected',label:'Corrected'}}:{})},
    ()=>({type:'batch',id:'batch'+step,day:LAST,postings:[{...buy(),id:'batch'+step+':0',label:'One'},{type:'income',id:'batch'+step+':1',label:'Two',day:on,account:'bank',amount:amount()}]}),
    ()=>entry?{type:'reversal',day:r()<.5?active.find(e=>e.id===entry)!.day:on,entry}:undefined,
    ()=>entry?{type:'delete',day:LAST,entry}:undefined,()=>entry?{type:'delete',day:LAST,entry}:undefined,
    ()=>deleted.length?{type:'restore',day:LAST,entry:pick(deleted).entry}:undefined,()=>deleted.length?{type:'restore',day:LAST,entry:pick(deleted).entry}:undefined,
  ])()
}
