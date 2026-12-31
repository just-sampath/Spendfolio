import assert from 'node:assert/strict'
import {test} from 'node:test'
import 'fake-indexeddb/auto'
import { Ledger, MemoryAdapter, type Store, type Write } from '../../src/data/core/repository'
import { validateIntegrity, type RecordSource } from '../../src/data/integrity/integrity'
import type { Account, Command, Entry, Plan, Reserve, LoanTerms } from '../../src/domain/core/model'
import { principalLeft, sum, estimatedSchedule } from '../../src/domain/core/math'
import { loanForecast, loanReserveId, monthlyInterest } from '../../src/domain/planning/loans'
class Capture extends MemoryAdapter {
  readonly records=new Map<Store,Map<string,unknown>>()
  override async compareAndWrite(revision:number,writes:Write[]){
    const ok=await super.compareAndWrite(revision,writes)
    if(ok)for(const w of writes){const rows=this.records.get(w.store)??new Map<string,unknown>();this.records.set(w.store,rows);if(w.remove)rows.delete(w.id);else rows.set(w.id,structuredClone(w.value))}
    return ok
  }
  source(change?:(store:Store,id:string,v:unknown)=>unknown):RecordSource {
    const all=structuredClone(this.records)
    if(change)for(const [store,rows] of all)for(const [id,value] of rows){const next=change(store,id,value);if(next!==undefined)rows.set(id,next)}
    return {async *scan<T>(store:Store){for(const [id,value] of all.get(store)??[])yield {hash:id,value:value as T}},async entry(id){return all.get('entries')?.get(id) as Entry|undefined},async operationHash(id){return id}}
  }
}
const m=(id:string,day='2026-01-01')=>({id,day,label:id,time:'08:30',manual:true})
const terms:LoanTerms={aprBps:900,emi:600000,months:120,first:'2026-02-01',mode:'tenure',effective:'2026-01-01'}
test('monthly estimate retains exact paise principal and supports fixed tenure or fixed EMI',()=>{
  assert.equal(monthlyInterest(10000001,900),75000)
  const a=loanForecast(50000000,terms,'a'),b=loanForecast(50000000,{...terms,aprBps:800},'b'),c=loanForecast(50000000,{...terms,aprBps:800,mode:'emi'},'c')
  assert.equal(sum(a.map(x=>x.principal)),50000000);assert.ok(b.length<a.length);assert.equal(c.length,120)
  assert.equal(sum(c.map(x=>x.principal)),50000000);assert.ok(b.every(x=>x.principal+x.interest<=terms.emi))
  assert.throws(()=>loanForecast(50000000,{...terms,emi:1},'bad'),/interest/)
})
test('family loan contributions reserve real cash without income, part payments release only principal, rate reductions preserve history, restore checks pass',async()=>{
  const adapter=new Capture(),l=new Ledger(adapter),write=(c:Command)=>l.command(c)
  await write({...m('bank-create'),type:'account',account:{type:'account',id:'bank',kind:'bank',name:'Bank',balance:0},opening:3000000})
  await write({...m('loan-create'),type:'account',account:{type:'account',id:'loan',kind:'loan',name:'Family loan',balance:0},opening:-50000000})
  const plan:Plan={type:'plan',id:'plan',name:'Family mortgage',debt:'loan',certainty:'estimated',noCost:false,subsidy:0,installments:estimatedSchedule(120,'2026-02-01',50000000,0,0)}
  await write({...m('plan-create'),type:'plan',plan})
  await write({...m('configure'),type:'loan-revise',plan:'plan',terms})
  const contrib={...m('grandfather','2026-01-02'),type:'loan-contribution' as const,plan:'plan',account:'bank',amount:10000000}
  await write(contrib);await write(contrib)
  await write({...m('mother','2026-01-03'),type:'loan-contribution',plan:'plan',account:'bank',amount:500000})
  await assert.rejects(write({...contrib,id:'too-large',day:'2026-01-03',amount:50000000}),/cannot exceed the principal/i)
  const id=loanReserveId('plan','bank')
  assert.equal((await l.document<Reserve>(id))!.amount,10500000)
  assert.equal((await l.document<Account>('bank'))!.balance,13500000)
  assert.equal((await l.month('2026-01'))!.income,0)
  await assert.rejects(write({...m('strand-reserve','2026-01-03'),type:'reconcile',account:'loan',reported:-500000}),/strand earmarked contributions/i)
  assert.equal((await l.entry('grandfather'))!.cashIn,10000000)
  await assert.rejects(write({...m('accidental','2026-01-03'),type:'purchase',category:'food',funding:[{account:'bank',amount:4000000}],shares:[]}),/earmarked loan contributions/i)
  const payment={...m('part','2026-01-04'),type:'emi-payment' as const,plan:'plan',installment:'part:actual',funding:[{account:'bank',amount:10100001}],loanActual:{principal:10000000,interest:100000,fee:1,reserve:10000000,next:'2026-02-01'}}
  await assert.rejects(write({...payment,id:'invalid',installment:'invalid:actual',loanActual:{...payment.loanActual,reserve:10000001}}),/only.*principal/i)
  await write(payment);await write(payment)
  assert.equal((await l.document<Account>('loan'))!.balance,-40000000);assert.equal((await l.document<Account>('bank'))!.balance,3399999)
  assert.equal((await l.document<Reserve>(id))!.amount,500000)
  assert.equal((await l.month('2026-01'))!.spend,100001)
  const before=(await l.document<Plan>('plan'))!,paid=before.installments.find(i=>i.id==='part:actual')
  assert.equal(before.loanTerms?.effective,'2026-01-01');assert.equal(before.loanTerms?.asOf,'2026-01-04')
  await write({...m('revised','2026-01-05'),type:'loan-revise',plan:'plan',terms:{...terms,aprBps:800,effective:'2026-01-05'}})
  const after=(await l.document<Plan>('plan'))!;assert.deepEqual(after.installments.find(i=>i.id==='part:actual'),paid)
  assert.equal(principalLeft(after),40000000);assert.ok(after.installments.length<before.installments.length)
  await validateIntegrity(adapter.source())
  await assert.rejects(validateIntegrity(adapter.source((store,key,value)=>store==='documents'&&key===id?{...value as Reserve,amount:500001}:undefined)),/reserve differs/i)
  await assert.rejects(write({...m('unreserve','2026-01-06'),type:'save',record:{...(await l.document<Reserve>(id))!,amount:0}}),/released only/i)
})

test('encrypted archive restores actual contributions, precise payment and revised forecast with reports intact',async()=>{
  const {IDBFactory}=await import('fake-indexeddb')
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const {createVault,restoreVault}=await import('../../src/data/core/vault')
  const {monthReports,queryEvents}=await import('../../src/data/core/queries')
  const phrase='synthetic loan contribution archive only'
  const adapter=await createVault(phrase);let fresh:Awaited<ReturnType<typeof restoreVault>>|undefined
  try{
    const l=new Ledger(adapter),write=(c:Command)=>l.command(c)
    await write({...m('bank-init'),type:'account',account:{type:'account',id:'bank',kind:'bank',name:'Bank',balance:0},opening:1000000})
    await write({...m('loan-init'),type:'account',account:{type:'account',id:'loan',kind:'loan',name:'Family loan',balance:0},opening:-50000000})
    await write({...m('plan-init'),type:'plan',plan:{type:'plan',id:'plan',name:'Family loan',debt:'loan',certainty:'estimated',noCost:false,subsidy:0,installments:estimatedSchedule(120,'2026-02-01',50000000,0,0)}})
    await write({...m('first-rate'),type:'loan-revise',plan:'plan',terms})
    await write({...m('family-receipt','2026-01-02'),time:'07:16',type:'loan-contribution',plan:'plan',account:'bank',amount:10000000})
    const payment={...m('family-pay','2026-01-03'),time:'19:32',type:'emi-payment' as const,plan:'plan',installment:'family-pay:actual',funding:[{account:'bank',amount:8050001}],loanActual:{principal:8000000,interest:50000,fee:1,reserve:8000000,next:'2026-02-01'}}
    await write(payment)
    await write({...m('reduced-rate','2026-01-04'),type:'loan-revise',plan:'plan',terms:{...terms,aprBps:800,mode:'emi',effective:'2026-01-04'}})
    const roll=await monthReports(l,{from:'2026-01-01',through:'2026-01-31',report:true,accounts:['bank']})
    const rev=await adapter.revision(),before=await l.document<Plan>('plan')
    const backup=await adapter.backup()
    fresh=await restoreVault(backup,phrase,true)
    const next=new Ledger(fresh)
    assert.equal(await fresh.revision(),rev)
    assert.deepEqual(await next.document<Plan>('plan'),before)
    assert.equal((await next.document<Reserve>(loanReserveId('plan','bank')))!.amount,2000000)
    assert.equal((await next.document<Account>('loan'))!.balance,-42000000)
    assert.equal((await next.document<Account>('bank'))!.balance,2949999)
    assert.equal((await next.entry('family-pay'))!.time,'19:32')
    assert.equal((await next.entry('family-receipt'))!.time,'07:16')
    assert.deepEqual(await monthReports(next,{from:'2026-01-01',through:'2026-01-31',report:true,accounts:['bank']}),roll)
    assert.equal(roll[0].loanContributions,10000000);assert.equal(roll[0].income,0);assert.equal(roll[0].spend,50001)
    assert.equal((await queryEvents(next,{kind:'loan-contribution'})).items.length,1)
    await next.command(payment);assert.equal(await fresh.revision(),rev)
  }finally{fresh?.lock(false);adapter.lock(false)}
})
