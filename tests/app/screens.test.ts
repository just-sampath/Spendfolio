import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../src/data/demo/demo'
import { queryEvents } from '../../src/data/core/queries'
import type { Budget, Deletion, Entry, Holding, Plan, Project, Reserve, Rewards, RewardProgram, Statement, Subscription, Template } from '../../src/domain/core/model'
import { arrange, ownAccounts } from '../../src/ui/shared/core/arrange'
import { EntryList } from '../../src/ui/shared/components/entry-rows'
import Forms from '../../src/ui/features/entries/forms/forms'
import { Detail } from '../../src/ui/features/entries/detail/entry-detail'
import type { EntryMode, FormRequest, ScreenProps, Workspace } from '../../src/ui/shared/core/types'
import { Accounts } from '../../src/ui/features/accounts/accounts'
import { Activity } from '../../src/ui/features/activity/activity'
import { Budgets } from '../../src/ui/features/planning/budgets'
import { Cards } from '../../src/ui/features/cards/cards'
import { Holdings } from '../../src/ui/features/holdings/holdings'
import { People } from '../../src/ui/features/people/people'
import { Plans } from '../../src/ui/features/planning/plans'
import { Projects } from '../../src/ui/features/planning/projects'
import { Reports } from '../../src/ui/features/reports/reports'
import { Subscriptions } from '../../src/ui/features/planning/subscriptions'
import { LoanPaymentDates } from '../../src/ui/features/entries/fields/loan-fields'
import { OwedAfter, OwedCheck } from '../../src/ui/features/entries/fields/owed-check'
import { Overview } from '../../src/ui/features/overview/overview'

const ledger=await demoBook(),noop=()=>{}
let serial=0
const run=(command:Record<string,unknown>)=>ledger.command({id:'s'+ ++serial,day:DEMO_DATE,label:'Screen test',...command} as never)
await run({id:'gone',type:'purchase',funding:[{account:'main',amount:100}],category:'food',shares:[],label:'Deleted tea'});await run({type:'delete',entry:'gone'})
await run({id:'renewal',type:'purchase',day:'2026-12-20',funding:[{account:'card',amount:5000_00}],category:'tools',shares:[],label:'Chat plan',subscription:'chat',subscriptionDue:'2026-12-26'})
await run({id:'wrong',type:'purchase',funding:[{account:'main',amount:100}],category:'food',shares:[],label:'Wrong tea'});await run({id:'fix',type:'correct',entry:'wrong',reason:'User corrected posting'})
async function props():Promise<ScreenProps>{
  const data:Workspace=arrange({accounts:await ledger.accounts(),catalog:await ledger.book(),recent:(await queryEvents(ledger,{})).items.slice(0,10),statements:await ledger.list<Statement>('statement'),rewards:await ledger.list<Rewards>('reward'),rewardPrograms:await ledger.list<RewardProgram>('reward-program'),
    plans:await ledger.list<Plan>('plan'),projects:await ledger.list<Project>('project'),holdings:await ledger.list<Holding>('holding'),subscriptions:await ledger.list<Subscription>('subscription'),reserves:await ledger.list<Reserve>('reserve'),budgets:await ledger.list<Budget>('budget'),templates:await ledger.list<Template>('template'),months:[],
    deletions:await ledger.list<Deletion>('deletion')})
  return {data,ledger,month:DEMO_MONTH,day:DEMO_DATE,demo:true,rev:0,todayForAction:()=>DEMO_DATE,remindersFailed:false,navigate:noop,open:noop,inspect:noop,saved:noop}
}
const p=await props(),entry=async(id:string)=>(await ledger.entry(id))!
const form=(req:FormRequest)=>renderToStaticMarkup(createElement(Forms,{p,req,close:noop,after:noop,beginSave:()=>noop,saving:false}))
const detail=(e:Entry)=>renderToStaticMarkup(createElement(Detail,{...p,entry:e,close:noop,beginSave:()=>noop,saving:false}))
const find=(label:string)=>p.data.recent.find(e=>e.label===label)

test('every screen and form draws with paise on each amount',()=>{
  const pages=[Overview,Activity,Accounts,Cards,People,Projects,Plans,Subscriptions,Holdings,Budgets,Reports].map(screen=>renderToStaticMarkup(createElement(screen,p)))
  const kinds=['account','project','plan','statement','rewards','subscription','holding','budget','reserve','catalog','template','reconcile','batch','reward-program','reward-credit','link-cashback'] as const
  const entries:EntryMode[]=['purchase','income','transfer','refund','cashback','card-payment','adjustment','lend','borrow','settle-in','settle-out','loan-draw','valuation']
  const drawn=[...pages,...kinds.map(kind=>form(kind==='link-cashback'?{kind,purchase:'homestay'}:kind==='reconcile'||kind==='reward-program'||kind==='reward-credit'?{kind,account:'card'}:{kind})),...entries.map(entryKind=>form({kind:'entry',entryKind})),form({kind:'statement',id:'dec-hdfc',account:'card'}),form({kind:'requote',id:'display-emi'}),form({kind:'budget',id:'budget:2026-12:food'})]
  for(const html of drawn){
    assert.ok(html.length>100)
    const amounts=html.replace(/class="chart-axis">.*?<\/div>|up to ₹1 /g,'').match(/₹[\d,]+(\.\d+)?/g)??[]
    for(const amount of amounts)assert.match(amount,/\.\d\d$/)
  }
})
test('an unbilled EMI balance is never offered as an account to pay from or adjust',()=>{
  const emiAccount=p.data.plans.find(x=>x.id==='display-emi')!.emiAccount!;assert.ok(p.data.accounts.some(a=>a.id===emiAccount));assert.ok(!ownAccounts(p.data).some(a=>a.id===emiAccount))
  for(const req of [{kind:'entry'},{kind:'entry',entryKind:'adjustment'},{kind:'entry',entryKind:'loan-draw'},{kind:'batch'},{kind:'plan'}] as FormRequest[])assert.ok(!form(req).includes('value="'+emiAccount+'"'),JSON.stringify(req))
})
test('an entry offers only what still applies to it',async()=>{
  const has=(html:string,...labels:string[])=>labels.map(label=>html.includes('>'+label+'<')||html.includes('> '+label+'<'))
  const payment=(await queryEvents(ledger,{kind:'card-payment'})).items[0];assert.deepEqual(has(detail(payment),'Delete','Reverse','Correct posting'),[true,false,false])
  assert.deepEqual(has(detail(await entry('renewal')),'Delete','Reverse','Correct posting','My bank put this on the next bill'),[true,true,true,true])
  for(const id of ['gone','wrong'])assert.deepEqual(has(detail(await entry(id)),'Delete','Reverse','Correct posting','Refund'),[false,false,false,false],id)
  assert.ok(detail(await entry('gone')).includes('You can restore it until 21 Jan 2027'));assert.ok(!find('Deleted tea'),'a deleted entry is not listed')
  await run({id:'back',type:'purchase',funding:[{account:'main',amount:100}],category:'food',shares:[],label:'Returned tea'});await run({type:'reversal',entry:'back'})
  const listed=renderToStaticMarkup(createElement(EntryList,{items:[await entry('wrong'),await entry('back')],accounts:p.data.accounts,categories:p.data.catalog.categories,inspect:noop}))
  assert.equal(listed.match(/entry-row voided/g)?.length,2);assert.ok(listed.includes('>Corrected<')&&listed.includes('>Reversed<'))
})
test('correcting a renewal starts from the entry, and a reversal from its own date',async()=>{
  const source=await entry('renewal'),correct=form({kind:'entry',entryKind:'purchase',source,action:'correct'})
  assert.match(correct,/name="amount"[^>]*value="5000.00"/);assert.match(correct,/name="title"[^>]*value="Chat plan"/)
  assert.match(form({kind:'entry',entryKind:'reversal',purchase:source.id,source}),/name="day"[^>]*value="2026-12-20"/)
})
const field=(html:string,name:string)=>html.match(new RegExp('<input[^>]*name="'+name+'"[^>]*>'))?.[0]
test('a copy starts without the next-bill tick, and a correction keeps it for its own card only',async()=>{
  const bill=p.data.statements.find(s=>s.id==='dec-neo')!;await run({id:'moved',type:'purchase',day:bill.close,funding:[{account:'neo',amount:300_00},{account:'card',amount:200_00}],category:'food',shares:[],nextCycle:['neo']})
  const source=await entry('moved'),boxes=(html:string)=>[...html.matchAll(/<input[^>]*name="next-cycle"[^>]*>/g)].map(([x])=>x.match(/value="(\w+)"/)![1]+(x.includes('checked')?' ticked':''))
  assert.deepEqual(boxes(form({kind:'entry',entryKind:'purchase',source,action:'duplicate'})),[]);assert.deepEqual(boxes(form({kind:'entry',entryKind:'purchase',source,action:'correct'})),['neo ticked'])
})
test('a copy of a purchase paid partly with points starts from the full price, and a correction from the points it used',async()=>{
  const rate={points:4,value:100},value=2_00,points=8
  await run({type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Points',checkout:rate}});await run({type:'reward',card:'card',points:5000,kind:'earn'})
  await run({id:'points',type:'purchase',funding:[{account:'card',amount:900_00}],category:'food',shares:[],checkout:900_00+value,redemption:{card:'card',points}})
  const source=await entry('points'),now=await props(),draw=(action:'duplicate'|'correct',at=now)=>renderToStaticMarkup(createElement(Forms,{p:at,req:{kind:'entry',entryKind:'purchase',source,action},close:noop,after:noop,beginSave:()=>noop,saving:false}))
  const copy=draw('duplicate'),correct=draw('correct'),full='value="902.00"'
  assert.ok(field(copy,'amount')!.includes(full));assert.ok(!copy.includes('Net to pay'));assert.ok(field(correct,'amount')!.includes(full));assert.match(correct,/Net to pay<\/small><strong>₹900\.00/);assert.ok(correct.includes('The points it used are filled in again'))
  // A rate that has changed since would change what was paid, so it is chosen again.
  const changed=draw('correct',{...now,data:{...now.data,rewardPrograms:now.data.rewardPrograms.map(x=>({...x,checkout:{points:4,value:200}}))}})
  assert.ok(field(changed,'amount')!.includes('value="900.00"'));assert.ok(!changed.includes('Net to pay')&&changed.includes('choose checkout redemption explicitly again'))
})
test('a balance typed without a minus sign on a card or loan is confirmed as a credit first',()=>{
  const draw=(kind:'card'|'loan'|'bank',value?:number,was?:number)=>renderToStaticMarkup(createElement(OwedCheck,{kind,value,was,flip:noop}))
  const typed=draw('card',5000_00,-5000_00);assert.match(typed,/says your bank owes you ₹5,000\.00/);assert.match(typed,/<input(?=[^>]*type="checkbox")[^>]*required/);assert.ok(typed.includes('>I owe ₹5,000.00<'))
  assert.equal(draw('card',-5000_00),'<p class="caption wide" role="status">You owe ₹5,000.00.</p>');assert.ok(draw('loan',1_00).includes('your lender owes me'))
  assert.ok(!draw('card',200_00,200_00).includes('checkbox'),'a credit that is already recorded needs no second confirmation');for(const html of [draw('bank',5000_00),draw('card',0),draw('card')])assert.equal(html,'')
  const change=(before:number,by:number)=>renderToStaticMarkup(createElement(OwedAfter,{kind:'card',before,change:by}))
  assert.ok(change(-5000_00,-500_00).includes('You will owe ₹5,500.00, ₹500.00 more than now.'));assert.ok(change(-5000_00,500_00).includes('₹4,500.00, ₹500.00 less'));assert.match(change(-500_00,5000_00),/your bank owes you ₹4,500\.00.*required/);assert.ok(!change(100_00,50_00).includes('checkbox'))
  assert.ok(form({kind:'reconcile',account:'card'}).includes('Money you owe needs a minus sign'));assert.ok(!form({kind:'reconcile',account:'main'}).includes('minus sign'))
  assert.ok(form({kind:'account',entryKind:'card'}).includes('Money you owe needs a minus sign'));assert.ok(form({kind:'account',entryKind:'person'}).includes('What they owe you.'))
  assert.ok(form({kind:'entry',entryKind:'adjustment',account:'card'}).includes('Use a minus sign to add to what you owe.'));assert.ok(form({kind:'entry',entryKind:'adjustment',account:'main'}).includes('Use a minus sign to reduce this balance.'))
})
test('a loan payment suggests the next date, and asks when it cannot tell an early instalment from an extra payment',()=>{
  const due=(date:string,i:number)=>({id:'r'+i,due:date,principal:13_258_00,interest:7_500_00,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}),plan={...p.data.plans.find(x=>x.id==='edu-emi')!,installments:['2026-12-05','2027-01-05','2027-02-05'].map(due)}
  const draw=(opened:string,principal='',interest='',instalment?:string)=>{const html=renderToStaticMarkup(createElement(LoanPaymentDates,{plan,opened,instalment,amounts:{principal,interest},time:null}));return [field(html,'first')!.match(/value="([^"]*)"/)?.[1]??'',html.includes('paid early')?(html.match(/<input[^>]*name="covers"[^>]*>/g)!.map(x=>x.includes('checked')?'x':'-').join('')):'not asked']}
  assert.deepEqual(draw('2026-12-05'),['2027-01-05','not asked']);assert.deepEqual(draw('2026-12-09'),['2027-01-05','not asked'])
  assert.deepEqual(draw('2026-12-04'),['','--']);assert.deepEqual(draw('2026-12-04','13258','7500'),['2027-01-05','x-']);assert.deepEqual(draw('2026-12-04','20758','0'),['2026-12-05','-x'])
  assert.deepEqual(draw('2026-12-04','','','r0'),['2027-01-05','x-'],'opened from the instalment itself');assert.deepEqual(draw('2026-12-04','','','r1'),['','--'])
})

test('loan date drafts do not calculate a forecast for an unfinished year',()=>{
  const plan={...p.data.plans.find(plan=>plan.id==='edu-emi')!,installments:[]}
  const nextForecast=(opened:string)=>{
    const html=renderToStaticMarkup(createElement(LoanPaymentDates,{plan,opened,amounts:{principal:'',interest:''},time:null}))
    return field(html,'first')?.match(/value="([^"]*)"/)?.[1]
  }
  for(const day of ['0002-12-22','0020-12-22','0202-12-22','2026-02-30','2199-12-31']){
    assert.equal(nextForecast(day),'',day)
  }
  assert.equal(nextForecast('2025-12-22'),'2026-01-22')
})
