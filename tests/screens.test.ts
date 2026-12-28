import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../src/data/demo'
import { queryEvents } from '../src/data/queries'
import type { Budget, Deletion, Entry, Holding, Plan, Project, Reserve, Rewards, RewardProgram, Statement, Subscription, Template } from '../src/domain/model'
import { arrange, ownAccounts } from '../src/ui/arrange'
import { EntryList } from '../src/ui/common'
import Forms, { Detail } from '../src/ui/forms'
import type { FormMode, FormRequest, ScreenProps, Workspace } from '../src/ui/types'
import * as screens from '../src/ui/screens'
import { Overview } from '../src/ui/overview'

const ledger=await demoBook(),noop=()=>{}
let serial=0
const run=(command:Record<string,unknown>)=>ledger.command({id:'s'+ ++serial,day:DEMO_DATE,label:'Screen test',...command} as never)
await run({id:'gone',type:'purchase',funding:[{account:'main',amount:100}],category:'food',shares:[],label:'Deleted tea'});await run({type:'delete',entry:'gone'})
await run({id:'renewal',type:'purchase',day:'2026-12-20',funding:[{account:'card',amount:5000_00}],category:'tools',shares:[],label:'Chat plan',subscription:'chat',subscriptionDue:'2026-12-26'})
await run({id:'wrong',type:'purchase',funding:[{account:'main',amount:100}],category:'food',shares:[],label:'Wrong tea'});await run({id:'fix',type:'correct',entry:'wrong',reason:'User corrected posting'})
async function props():Promise<ScreenProps>{
  const data:Workspace=arrange({accounts:await ledger.accounts(),catalog:await ledger.book(),recent:(await queryEvents(ledger,{})).items.slice(0,10),statements:await ledger.list<Statement>('statement'),rewards:await ledger.list<Rewards>('reward'),rewardPrograms:await ledger.list<RewardProgram>('reward-program'),
    plans:await ledger.list<Plan>('plan'),projects:await ledger.list<Project>('project'),holdings:await ledger.list<Holding>('holding'),subscriptions:await ledger.list<Subscription>('subscription'),reserves:await ledger.list<Reserve>('reserve'),budgets:await ledger.list<Budget>('budget'),templates:await ledger.list<Template>('template'),months:[],
    voided:new Map(),deletions:await ledger.list<Deletion>('deletion')})
  return {data,ledger,month:DEMO_MONTH,day:DEMO_DATE,demo:true,rev:0,remindersFailed:false,navigate:noop,open:noop,inspect:noop,saved:noop}
}
const p=await props(),entry=async(id:string)=>(await ledger.entry(id))!
const form=(req:FormRequest)=>renderToStaticMarkup(createElement(Forms,{p,req,close:noop,after:noop}))
const detail=(e:Entry)=>renderToStaticMarkup(createElement(Detail,{p,entry:e,close:noop}))
const find=(label:string)=>p.data.recent.find(e=>e.label===label)

test('every screen and form draws with paise on each amount',()=>{
  const pages=[Overview,screens.Activity,screens.Accounts,screens.Cards,screens.People,screens.Projects,screens.Plans,screens.Subscriptions,screens.Holdings,screens.Budgets,screens.Reports].map(screen=>renderToStaticMarkup(createElement(screen,p)))
  const kinds:FormMode[]=['account','project','plan','statement','rewards','subscription','holding','budget','reserve','catalog','template','reconcile','batch','reward-program','reward-credit','link-cashback']
  const entries=['purchase','income','transfer','refund','cashback','card-payment','adjustment','lend','borrow','settle-in','settle-out','loan-draw','valuation']
  const drawn=[...pages,...kinds.map(kind=>form({kind})),...entries.map(entryKind=>form({kind:'entry',entryKind})),form({kind:'statement',id:'dec-hdfc',account:'card'}),form({kind:'requote',id:'display-emi'}),form({kind:'budget',id:'budget:2026-12:food'})]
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
  const listed=renderToStaticMarkup(createElement(EntryList,{items:[await entry('wrong'),await entry('renewal')],accounts:p.data.accounts,categories:p.data.catalog.categories,inspect:noop,voided:new Map([['renewal','reversed' as const]])}))
  assert.equal(listed.match(/entry-row voided/g)?.length,2,'an entry reversed by an earlier version is marked too');assert.ok(listed.includes('>Corrected<')&&listed.includes('>Reversed<'))
})
test('correcting a renewal starts from the entry, and a reversal from its own date',async()=>{
  const source=await entry('renewal'),correct=form({kind:'entry',entryKind:'purchase',source,action:'correct'})
  assert.match(correct,/name="amount"[^>]*value="5000.00"/);assert.match(correct,/name="title"[^>]*value="Chat plan"/)
  assert.match(form({kind:'entry',entryKind:'reversal',purchase:source.id,source}),/name="day"[^>]*value="2026-12-20"/)
})
