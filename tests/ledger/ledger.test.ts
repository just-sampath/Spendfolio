import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, Claim, Command, Kind, Plan, Project, Statement, Subscription } from '../../src/domain/core/model'
import { addMonths, allocate, estimatedSchedule, fmt, installmentDue, parseMoney, principalLeft, remainingBill, roundingAccepted, statementDifference, typedAmount } from '../../src/domain/core/math'
import { Ledger, MemoryAdapter } from '../../src/data/core/repository'
import { balances, projectSlice, queryEvents } from '../../src/data/core/queries'
import { demoBook } from '../../src/data/demo/demo'

const day='2026-03-10'
let counter=0
const m=(label='Posting',date=day)=>({id:'t-'+ ++counter,label,day:date})
const account=(id:string,kind:Kind,balance=0):Command=>({...m(id,'2026-02-01'),type:'account',account:{type:'account',id,name:id,balance:0,kind,...kind==='card'?{limit:50_000_00}:{}},opening:balance})
async function fixture(){
  const b=new Ledger(new MemoryAdapter())
  for (const c of [account('bank','bank',100_000_00),account('cash','cash',1_500_00),account('cc','card'),account('loan','loan'),account('fd','fd'),account('a','person'),account('b','person'),account('c','person')])await b.command(c)
  const project:Project={type:'project',id:'coorg',name:'Coorg',kind:'trip',start:day,color:'#777390',people:['a','b','c'],status:'open'}
  await b.command({...m('Trip'),type:'save',record:project});return b
}
const purchase=(amount:number,options:Partial<Extract<Command,{type:'purchase'}>>={}):Extract<Command,{type:'purchase'}>=>({...m('Purchase'),type:'purchase',funding:[{account:'bank',amount}],category:'food',shares:[],...options})
const get=(l:Ledger,id:string)=>l.document<Account>(id).then(a=>a!.balance)

test('paise parsing, stable largest remainder, and anchored month dates',()=>{
  assert.equal(parseMoney('₹ 1,23,456.07'),12_345_607)
  assert.equal(parseMoney('-0.01'),-1)
  // An amount copied from the app reads back as itself, below zero too.
  for(const n of [0,-1,5,-500_00,1_23_456_07,-12_34_567_89])assert.equal(parseMoney(fmt(n)),n)
  // The app's keypad goes on from a pasted amount, and knows digits, a point and a hyphen.
  assert.deepEqual([fmt(500_00),fmt(-500_00),fmt(-1_23_456_07),' 500 '].map(typedAmount),['500.00','-500.00','-1,23,456.07','500'])
  for(const [typed,n] of [['−500.00',-500_00],['₹-5',-5_00],[' 500 ',500_00]] as const)assert.equal(parseMoney(typed),n)
  for(const value of ['1e4','3.001','1,,000','67a.89','1,2','−₹−5','--5','5−','.50'])assert.throws(()=>parseMoney(value))
  assert.deepEqual([...allocate(101,[{id:'b',weight:1},{id:'a',weight:1},{id:'c',weight:1}])],[['a',34],['b',34],['c',33]])
  assert.equal(addMonths('2028-01-31',1),'2028-02-29');assert.equal(addMonths('2028-02-29',1,31),'2028-03-31')
})
test('journal postings balance; withdrawals and valuations are separated from expenses and cash flow',async()=>{
  const l=await fixture()
  const x={...m(),type:'transfer' as const,from:'bank',to:'cash',amount:100_50}
  await l.command(x);await l.command({...m(),type:'valuation',account:'fd',amount:250_01})
  assert.equal(await get(l,'bank'),99_899_50);assert.equal(await get(l,'cash'),1_600_50)
  assert.equal((await l.entry(x.id))!.legs.reduce((s,v)=>s+v.delta,0),0)
  const r=(await l.month('2026-03'))!;assert.equal(r.spend,0);assert.equal(r.cashOut,0);assert.equal(r.cashIn,0)
  await assert.rejects(l.command({...m(),type:'transfer',from:'bank',to:'bank',amount:1}),/different/)
})
test('same retry posts once across interleaving writers and explicit changed replays fail',async()=>{
  const l=await fixture(),a=purchase(321_10),b=purchase(123_20)
  await Promise.all([l.command(a),l.command(b),l.command(a),l.command(b)])
  assert.equal((await l.month('2026-03'))?.spend,444_30)
  await assert.rejects(l.command({...a,label:'Different'}),/retry identifier/)
})
test('multi-party purchase, mixed funding, partial reimbursement and refund preserve own vs others',async()=>{
  const l=await fixture()
  const e=purchase(101,{project:'coorg',funding:[{account:'cc',amount:64},{account:'cash',amount:37}],shares:[{person:'a',amount:23},{person:'b',amount:19},{person:'c',amount:12}]})
  await l.command(e)
  assert.equal(await get(l,'cc'),-64);assert.equal(await get(l,'a'),23)
  await l.command({...m(),type:'settle-in',account:'bank',person:'a',amount:9,purchase:e.id})
  await assert.rejects(l.command({...m(),type:'settle-in',account:'bank',person:'a',amount:15,purchase:e.id}),/outstanding/)
  await l.command({...m(),type:'refund',account:'cc',purchase:e.id,amount:33})
  await l.command({...m(),type:'cashback',account:'cc',purchase:e.id,amount:5})
  const q=(await l.document<Claim>(e.id))!
  assert.equal(q.refunded,33);assert.equal(q.ownRefunded+q.shares.reduce((n,s)=>n+s.refunded,0),33)
  assert.equal(q.shares[0].settled,9)
  const r=(await l.month('2026-03'))!
  assert.equal(r.spend,47-q.ownRefunded);assert.equal(r.cashback,5);assert.equal(r.income,0)
  assert.equal(projectSlice([r],'coorg').gross,101);assert.equal(projectSlice([r],'coorg').recovered,9)
  await assert.rejects(l.command({...m(),type:'refund',account:'cc',purchase:e.id,amount:69}),/unrefunded/)
})
test('card statement closes on its date, explicitly accepts price rounding, and tracks partial payments',async()=>{
  const l=await fixture()
  await l.command(purchase(18_000_09,{day:'2026-03-09',funding:[{account:'cc',amount:18_000_09}]}))
  await l.command(purchase(42_00,{day:'2026-03-12',funding:[{account:'cc',amount:42_00}]}))
  await l.command({...m(),type:'statement',statement:{id:'bill',card:'cc',name:'March',start:'2026-02-11',close:'2026-03-10',due:'2026-03-29',total:18_000_35,minimum:900_00,rounding:true}})
  let s=(await l.document<Statement>('bill'))!
  assert.equal(statementDifference(s),0);assert.ok(roundingAccepted(s));assert.ok(!roundingAccepted({...s,rounding:false}))
  assert.equal(await get(l,'cc'),-18_042_35)
  await l.command({...m('Card pay','2026-03-13'),type:'card-payment',card:'cc',statement:'bill',funding:[{account:'bank',amount:9_000_00}]})
  s=(await l.document<Statement>('bill'))!
  assert.equal(remainingBill(s),9000_35);assert.equal(await get(l,'cc'),-9042_35)
  assert.equal((await l.month('2026-03'))?.spend,18_042_09)
})
test('partial EMI friend funding reduces debt and receivables; only interest/fees add cost',async()=>{
  const l=await fixture()
  const e=purchase(12_000_00,{project:'coorg',funding:[{account:'cc',amount:12_000_00}],shares:[{person:'a',amount:3_000_00},{person:'b',amount:1_000_00}]})
  await l.command(e)
  const p:Plan={type:'plan',id:'plan-a',name:'Camera share',debt:'cc',purchase:e.id,certainty:'exact',noCost:false,subsidy:0,installments:estimatedSchedule(3,'2026-03-31',12_000_00,300_00,99_01)}
  await l.command({...m(),type:'plan',plan:p})
  const row=p.installments[0]
  await l.command({...m('Part EMI','2026-03-31'),type:'emi-payment',plan:p.id,installment:row.id,funding:[{account:'a',amount:1_500_00},{account:'bank',amount:1_000_00}]})
  const after=(await l.document<Plan>(p.id))!
  const fees=row.fee+row.interest
  assert.equal(principalLeft(after),12_000_00-(2500_00-fees))
  assert.equal(await get(l,'cc'),-principalLeft(after))
  assert.equal(await get(l,'a'),1500_00)
  assert.equal((await l.month('2026-03'))?.spend,8000_00+fees)
  assert.equal(installmentDue(after.installments[0]),installmentDue(row)-2500_00)
  assert.equal(balances(await l.accounts()).receivable,2500_00)
  await assert.rejects(l.command({...m(),type:'emi-payment',plan:p.id,installment:row.id,funding:[{account:'bank',amount:10_000_00}]}),/remaining amount/)
})
test('loan draw and maturity tracking do not fabricate income; reserves cannot exceed cash',async()=>{
  const l=await fixture()
  await l.command({...m(),type:'loan-draw',loan:'loan',account:'bank',amount:100_000_00})
  assert.equal(await get(l,'loan'),-100_000_00);assert.equal((await l.month('2026-03'))?.income,0)
  await l.command({...m(),type:'save',record:{type:'reserve',id:'first',name:'First',account:'cash',amount:1200_00}})
  await assert.rejects(l.command({...m(),type:'save',record:{type:'reserve',id:'over',name:'Over',account:'cash',amount:301_00}}),/existing reserves/)
})
test('subscription renewal requires a confirmed occurrence and preserves its month anchor',async()=>{
  const l=await fixture()
  const sub:Subscription={type:'subscription',id:'studio',name:'Design plan',account:'cc',category:'tools',amount:100_00,next:'2026-03-31',cadence:'monthly',status:'active',reminder:false}
  await l.command({...m(),type:'save',record:sub})
  const c=purchase(100_00,{category:'tools',subscription:sub.id,subscriptionDue:sub.next,funding:[{account:'cc',amount:100_00}]})
  await l.command(c)
  await assert.rejects(l.command({...c,id:'different'}),/no longer pending/)
  const s=(await l.document<Subscription>(sub.id))!
  assert.equal(s.next,'2026-04-30')
  await l.command({...c,id:'next-one',day:'2026-04-30',subscriptionDue:s.next})
  assert.equal((await l.document<Subscription>(sub.id))?.next,'2026-05-31')
})
test('metadata amendments are searchable and a reversal has an immutable, balanced trail',async()=>{
  const l=await fixture(),e={...m('Coffee receipt'),type:'income' as const,account:'cash',amount:39_13}
  await l.command(e)
  await l.command({...m('Price correction'),type:'amend',entry:e.id,tags:['work']})
  assert.equal((await queryEvents(l,{search:'work'})).items[0].id,e.id)
  assert.equal((await l.month('2026-03'))?.entries,1)
  const reverse={...m('Reverse'),type:'reversal' as const,entry:e.id}
  await l.command(reverse)
  assert.equal((await l.month('2026-03'))?.income,0)
  await assert.rejects(l.command({...reverse,id:'again'}),/already been reversed/)
})
test('a command type without its own planner is refused',async()=>{
  const l=await fixture()
  for(const type of ['toString','constructor','nonsense'])await assert.rejects(l.command({...m(),type} as unknown as Command),/Unknown posting type/)
})
test('cursor traversal over several months has no duplicates and supports explicit largest-amount order',async()=>{
  const l=await fixture()
  for(let i=0;i<114;i++)await l.command(purchase(i+1,{label:'Market '+i,day:i<60?'2026-03-10':'2026-04-11'}))
  for(const order of ['new','old','amount'] as const){
    const f={search:'market',order}
    const a=await queryEvents(l,f),b=await queryEvents(l,f,a.next),c=await queryEvents(l,f,b.next)
    assert.equal(new Set([...a.items,...b.items,...c.items].map(x=>x.id)).size,114)
    if(order==='amount')assert.equal(a.items[0].amount,114)
    if(order==='old')assert.equal(a.items[0].day,'2026-03-10')
  }
})
test('the full synthetic workspace seeds without financial rule errors',async()=>{
  const l=await demoBook();assert.equal((await l.book()).months.at(-1),'2026-12')
  assert.equal((await l.list<Plan>('plan')).length,2)
  assert.equal((await l.list<Statement>('statement')).length,2)
  assert.ok(roundingAccepted((await l.document<Statement>('dec-hdfc'))!))
})
