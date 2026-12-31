import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Ledger, MemoryAdapter, type Adapter } from '../../src/data/core/repository'
import { queryEvents } from '../../src/data/core/queries'
import type { Account, Claim, Rewards, Statement, CashbackExpectation, RewardProgram } from '../../src/domain/core/model'
import { remainingBill, remainingMinimum } from '../../src/domain/core/math'
import { expectedCashback, rewardValue } from '../../src/domain/cards/rewards'

const day=(n:number)=>`2026-01-${String(n).padStart(2,'0')}`
const m=(id:string,date=1)=>({id,label:id,day:day(date)})
const balance=async(l:Ledger,id='card')=>(await l.document<Account>(id))!.balance
const points=async(l:Ledger)=> (await l.related<Rewards>('reward','card','card')).reduce((n,r)=>n+r.points,0)
const program:RewardProgram={type:'reward-program',id:'reward-program:card',card:'card',name:'Example rewards',checkout:{points:1,value:100},statement:{points:1,value:100,minimumPoints:30}}
async function book(open=-10000,adapter:Adapter=new MemoryAdapter()){
  const l=new Ledger(adapter)
  await l.command({...m('open-card'),type:'account',account:{type:'account',id:'card',kind:'card',name:'Example card',balance:0,limit:1000000},opening:open})
  await l.command({...m('open-bank'),type:'account',account:{type:'account',id:'bank',kind:'bank',name:'Bank',balance:0},opening:100000})
  await l.command({...m('open-friend'),type:'account',account:{type:'account',id:'friend',kind:'person',name:'Friend',balance:0},opening:0})
  await l.command({...m('configure'),type:'reward-program',program})
  await l.command({...m('earn'),type:'reward',card:'card',points:100,kind:'earn'})
  return l
}
const statement=(id:string,total:number,close=5,start=1)=>({id,card:'card',name:id,start:day(start),close:day(close),due:day(28),total,minimum:Math.min(1500,total),rounding:false})
async function due(l:Ledger,id='bill'){return (await l.document<Statement>(id))!}

test('checkout redemption is atomic, tracks net for money and shares, and no points-only cash/statement transaction is invented',async()=>{
  const l=await book()
  const c={...m('coffees',3),type:'purchase' as const,category:'food',checkout:3500,redemption:{card:'card',points:30},funding:[{account:'card',amount:500}],shares:[{person:'friend',amount:200}],manual:true,time:'14:28'}
  await l.command(c);await l.command(c)
  const e=(await l.entry(c.id))!,q=(await l.document<Claim>(c.id))!
  assert.equal(e.time,'14:28');assert.equal(e.rewardUse!.value,3000);assert.equal(e.amount,500);assert.equal(e.own,300);assert.equal(q.total,500);assert.equal(q.own,300)
  assert.equal(await balance(l),-10500);assert.equal(await points(l),70);assert.equal(await balance(l,'friend'),200)
  assert.equal(e.cashIn,0);assert.equal(e.cashOut,0);assert.equal(e.cashback,0)
  const roll=(await l.month('2026-01'))!;assert.equal(roll.spend,300);assert.equal(roll.rewardSavings,3000)
  assert.equal((await queryEvents(l,{account:'card',from:day(3),through:day(3)})).items.length,1)
  await assert.rejects(l.command({...c,id:'too-many-friends',shares:[{person:'friend',amount:501}]}),/Friend shares/)
  await assert.rejects(l.command({...c,id:'wrong-net',checkout:3501}),/Funding must equal/)
  await assert.rejects(l.command({...c,checkout:3501}),/retry identifier/)
  assert.equal(await points(l),70)
})

test('fully covered checkout is a real zero-money purchase and can be compensated, without cash flow, debt, or a statement movement',async()=>{
  const l=await book()
  const c={...m('free',3),type:'purchase' as const,category:'food',checkout:3000,redemption:{card:'card',points:30},funding:[],shares:[]}
  await l.command(c);const e=(await l.entry(c.id))!;assert.equal(e.amount,0);assert.equal(e.spend,0);assert.deepEqual(e.legs,[]);assert.equal(e.rewardUse?.value,3000);assert.equal(await balance(l),-10000);assert.equal(await balance(l,'bank'),100000);assert.equal(await points(l),70)
  assert.equal((await queryEvents(l,{kind:'purchase'})).items[0].id,'free');assert.equal((await queryEvents(l,{account:'card',from:day(3),through:day(3)})).items.length,0)
  await l.command({...m('undo-free',4),type:'reversal',entry:c.id});assert.equal(await points(l),100);assert.deepEqual((await l.entry('undo-free'))!.legs,[]);assert.equal((await l.month('2026-01'))!.rewardSavings,0)
  await assert.rejects(l.command({...m('undo-twice',4),type:'reversal',entry:c.id}),/already been reversed/)
  await assert.rejects(l.command({...c,id:'unfunded',redemption:undefined,checkout:undefined}),/only a fully redeemed/)
  await assert.rejects(l.command({...c,id:'missing-card-time',manual:true}),/local transaction time/)
})

test('reward checkout correction returns old points and spends replacement points in one operation',async()=>{
  const l=await book()
  await l.command({...m('incorrect',3),time:'09:12',manual:true,type:'purchase',category:'food',funding:[{account:'bank',amount:500}],shares:[],checkout:3500,redemption:{card:'card',points:30}})
  await l.command({...m('adjust-purchase',4),type:'correct',entry:'incorrect',replacement:{...m('adjust-purchase:corrected',3),manual:true,time:'09:13',type:'purchase',category:'food',funding:[{account:'bank',amount:700}],shares:[],checkout:2700,redemption:{card:'card',points:20}}})
  assert.equal(await points(l),80);assert.equal(await balance(l,'bank'),99300);assert.equal((await l.document<import('../../src/domain/core/model').Correction>('adjust-purchase'))!.reason,'User corrected posting');assert.equal((await l.month('2026-01'))!.rewardSavings,2000);assert.equal((await l.entry('adjust-purchase:reversal'))!.time,'09:12');assert.equal((await l.entry('adjust-purchase:corrected'))!.time,'09:13')
  const before=await l.adapter.revision();await assert.rejects(l.command({...m('bad-correction',5),type:'correct',entry:'adjust-purchase:corrected',reason:'Invalid redemptions must be atomic',replacement:{...m('bad-correction:corrected',3),type:'purchase',category:'food',checkout:20000,redemption:{card:'card',points:200},funding:[],shares:[]}}),/Not enough/);assert.equal(await l.adapter.revision(),before);assert.equal(await points(l),80)
})

test('direct cashback posts on its real card date; expectations and linking an already existing credit never move money',async()=>{
  const l=await book()
  await l.command({...m('original',2),type:'purchase',category:'shopping',funding:[{account:'card',amount:3000}],shares:[]})
  const before=await balance(l);await l.command({...m('expect',2),type:'cashback-expectation',purchase:'original',amount:300,rateBps:1000})
  assert.equal(await balance(l),before);assert.equal((await l.document<CashbackExpectation>('cashback-expectation:original'))!.rateBps,1000);assert.equal((await l.month('2026-01'))!.cashback,0)
  await l.command({...m('early-credit',4),type:'cashback',account:'card',amount:300,time:'12:45',manual:true})
  await l.command({...m('link',4),type:'link-cashback',purchase:'original',credit:'early-credit'})
  assert.equal(await balance(l),-12700);assert.equal((await l.document<Claim>('original'))!.cashback,300);assert.equal((await l.entry('early-credit'))!.linked,'original');assert.equal((await l.entry('early-credit'))!.day,day(4))
  assert.equal((await queryEvents(l,{linked:'original',kind:'cashback'})).items.length,1);assert.equal((await queryEvents(l,{account:'card',from:day(4),through:day(4)})).items[0].id,'early-credit')
  await assert.rejects(l.command({...m('duplicate-link',4),type:'link-cashback',purchase:'original',credit:'early-credit'}),/previously unlinked/)
  await l.command({...m('snapshot',5),type:'statement',statement:statement('bill',12700)});assert.equal((await due(l)).ledger,-12700)
  await l.command({...m('late-unapplied',6),type:'cashback',account:'card',amount:200});assert.equal(await balance(l),-12500);assert.equal(remainingBill(await due(l)),12700)
  await l.command({...m('late-applied',7),type:'cashback',account:'card',amount:300,statementCredit:{id:'bill',amount:250,minimum:100}})
  const s=await due(l);assert.equal(s.total,12700);assert.equal(s.paid,0);assert.equal(s.creditApplied,250);assert.equal(remainingBill(s),12450);assert.equal(remainingMinimum(s),1400);assert.equal((await l.month('2026-01'))!.cashback,800);assert.equal((await l.month('2026-01'))!.cardPayments,undefined)
})

test('issuer reward statement credit obeys threshold and conversion, preserves printed total, and distinguishes real payments',async()=>{
  const l=await book()
  await l.command({...m('statement',5),type:'statement',statement:statement('bill',10000)})
  const start=await l.adapter.revision()
  await assert.rejects(l.command({...m('below',6),type:'reward-credit',card:'card',points:29,amount:2900}),/threshold/)
  await assert.rejects(l.command({...m('wrong-value',6),type:'reward-credit',card:'card',points:30,amount:2999}),/conversion rate/)
  await assert.rejects(l.command({...m('too-applied',6),type:'reward-credit',card:'card',points:30,amount:3000,statementCredit:{id:'bill',amount:3001}}),/outstanding bill/)
  assert.equal(await l.adapter.revision(),start);assert.equal(await points(l),100)
  const posting={...m('credit',5),type:'reward-credit' as const,card:'card',points:30,amount:3000,statementCredit:{id:'bill',amount:2500,minimum:200},manual:true,time:'20:03'}
  await l.command(posting);await l.command(posting)
  assert.equal(await points(l),70);assert.equal(await balance(l),-7000);assert.equal(await balance(l,'bank'),100000)
  let s=await due(l);assert.equal(s.paid,0);assert.equal(s.sameDayCredit,3000);assert.equal(s.creditApplied,2500);assert.equal(remainingBill(s),7500);assert.equal(remainingMinimum(s),1300);assert.equal(s.total,10000)
  const e=(await l.entry('credit'))!;assert.equal(e.kind,'reward-credit');assert.equal(e.cashback,0);assert.equal(e.cashIn,0);assert.equal(e.income,0);assert.equal((await l.month('2026-01'))!.rewardCredits,3000)
  await l.command({...m('review',5),type:'statement',statement:statement('bill',10000)});assert.equal((await due(l)).ledger,-10000)
  await l.command({...m('payment',8),type:'card-payment',card:'card',statement:'bill',funding:[{account:'bank',amount:2000}]});s=await due(l);assert.equal(s.paid,2000);assert.equal(remainingBill(s),5500);assert.equal(remainingMinimum(s),0);assert.equal(s.total,10000)
  await assert.rejects(l.command({...m('generic-undo',9),type:'reversal',entry:'credit'}),/dependent posting/)
  assert.equal(await points(l),70);assert.equal(rewardValue({points:2,value:100},3),150);assert.throws(()=>rewardValue({points:3,value:100},1),/whole paise/)
})

test('points history guards backdated and concurrent overdraws and configuration changes never revalue redeemed benefits',async()=>{
  const l=await book();await l.command({...m('expire',9),card:'card',type:'reward',points:-20,kind:'expire'});assert.equal(await points(l),80)
  await assert.rejects(l.command({...m('backdate',2),type:'reward-credit',card:'card',points:90,amount:9000}),/Not enough/)
  const a=new Ledger(l.adapter),b=new Ledger(l.adapter)
  const results=await Promise.allSettled([a.command({...m('parallel-1',10),type:'reward-credit',card:'card',points:50,amount:5000}),b.command({...m('parallel-2',10),type:'reward-credit',card:'card',points:50,amount:5000})])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(await points(l),30);assert.equal(await balance(l),-5000)
  await l.command({...m('new-rate',11),type:'reward-program',program:{...program,statement:{points:1,value:50,minimumPoints:30}}})
  const credit=results[0].status==='fulfilled'?'parallel-1':'parallel-2';assert.equal((await l.entry(credit))!.rewardUse!.value,5000)
  await l.command({...m('adjust',11),type:'reward',card:'card',points:2,kind:'adjust'});assert.equal(await points(l),32)
  await assert.rejects(l.command({...m('negative-earn',11),type:'reward',card:'card',points:-2,kind:'earn'}),/positive earn/)
})


test('encrypted backup restores both reward mechanisms, actual credit links and local time without duplicating point debits',async()=>{
  const {IDBFactory}=await import('fake-indexeddb')
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const {createVault,restoreVault}=await import('../../src/data/core/vault')
  const phrase='synthetic rewards round trip only';const a=await createVault(phrase);let restored:Awaited<ReturnType<typeof restoreVault>>|undefined
  try{
    const l=await book(-10000,a)
    const partial={...m('partial',2),time:'09:37',manual:true,type:'purchase' as const,category:'food',checkout:3500,redemption:{card:'card',points:30},funding:[{account:'card',amount:500}],shares:[]}
    await l.command(partial)
    await l.command({...m('fully-redeemed',3),manual:true,time:'10:42',type:'purchase',category:'food',checkout:1000,redemption:{card:'card',points:10},funding:[],shares:[]})
    await l.command({...m('expected',3),type:'cashback-expectation',purchase:'partial',rateBps:2000,amount:100})
    await l.command({...m('statement',4),type:'statement',statement:statement('bill',10500,4)})
    await l.command({...m('actual-cashback',5),time:'08:52',manual:true,type:'cashback',account:'card',amount:100,statementCredit:{id:'bill',amount:100}})
    await l.command({...m('late-association',5),type:'link-cashback',purchase:'partial',credit:'actual-cashback'})
    await l.command({...m('actual-reward-credit',6),type:'reward-credit',card:'card',points:30,amount:3000,statementCredit:{id:'bill',amount:2500},manual:true,time:'19:05'})
    const data=await a.backup(),revision=await l.adapter.revision();const balances=(await l.accounts()).map(x=>[x.id,x.balance]).sort()
    restored=await restoreVault(data,phrase,true);const next=new Ledger(restored)
    assert.deepEqual((await next.accounts()).map(x=>[x.id,x.balance]).sort(),balances);assert.equal(await next.adapter.revision(),revision);assert.equal(await points(next),30)
    assert.equal((await next.entry('partial'))!.time,'09:37');assert.equal((await next.entry('fully-redeemed'))!.amount,0);assert.equal((await next.entry('actual-cashback'))!.linked,'partial')
    assert.equal((await next.entry('actual-reward-credit'))!.rewardUse!.value,3000);assert.equal((await due(next)).creditApplied,2600);assert.equal(remainingBill(await due(next)),7900)
    await next.command(partial);assert.equal(await points(next),30);assert.equal(await next.adapter.revision(),revision)
  }finally{restored?.lock(false);a.lock(false)}
})


test('three actual funding sources and cashpoints preserve exact independent collectible shares', async()=>{
  const l=await book()
  await l.command({...m('open-cash'),type:'account',account:{type:'account',id:'cash',kind:'cash',name:'Cash',balance:0},opening:10000})
  await l.command({...m('open-friend2'),type:'account',account:{type:'account',id:'friend2',kind:'person',name:'Friend two',balance:0},opening:0})
  await l.command({...m('mixed-shares',2),type:'purchase',category:'food',checkout:13000,redemption:{card:'card',points:30},funding:[{account:'card',amount:2000},{account:'bank',amount:5000},{account:'cash',amount:3000}],shares:[{person:'friend',amount:3000},{person:'friend2',amount:1234}],manual:true,time:'16:10'})
  const e=(await l.entry('mixed-shares'))!,q=(await l.document<Claim>('mixed-shares'))!
  assert.equal(e.amount,10000);assert.equal(e.own,5766);assert.equal(e.rewardUse?.value,3000);assert.equal(q.shares[0].amount,3000);assert.equal(q.shares[1].amount,1234)
  assert.equal(await balance(l,'card'),-12000);assert.equal(await balance(l,'bank'),95000);assert.equal(await balance(l,'cash'),7000);assert.equal(await balance(l,'friend'),3000);assert.equal(await balance(l,'friend2'),1234);assert.equal(await points(l),70)
  assert.equal((await l.month('2026-01'))!.spend,5766)
})

test('expected cashback is rounded to the nearest paisa, halves up',()=>{
  assert.equal(expectedCashback(1_000_00,500),50_00)
  assert.equal(expectedCashback(99_99,150),1_50)
  assert.equal(expectedCashback(50,100),1)
  assert.equal(expectedCashback(49,100),0)
  assert.equal(expectedCashback(1_234_56,0),0)
  // Larger than a plain number can multiply exactly.
  assert.equal(expectedCashback(9_00_00_00_00_000_00,9_999),8_99_91_00_00_000_00)
})
