import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardBook, emi, posting, spend } from './support/book'
import type { Book } from './support/book'
import { dayInUse, dueDay, installmentDue } from '../src/domain/math'
import { loanPaymentGuess, nextLoanDue } from '../src/domain/loans'
import { validateIntegrity } from '../src/data/integrity'
import type { Document, Holding, Plan, Subscription } from '../src/domain/model'

type Schedule=Holding|Subscription
const schedule=async(b:Book,id:string)=>(await b.ledger.document<Schedule>(id))!
const premium=(next:string,cadence:string,extra:Record<string,unknown>={})=>({type:'save',record:{type:'holding',id:'cover',name:'Cover',account:'policy',invested:0,next,expected:100_00,cadence,...extra}})
const renewal=(next:string,cadence:string)=>({type:'save',record:{type:'subscription',id:'plan',name:'Plan',account:'bank',category:'tools',amount:100_00,next,cadence,status:'active',reminder:false}})
const paid=(link:Record<string,unknown>,id?:string)=>({type:'purchase',day:'2026-12-01',funding:[{account:'bank',amount:100_00}],category:'other',shares:[],...link,...(id?{id}:{})})
const payNext=async(b:Book,id:string,entry?:string)=>{const d=await schedule(b,id);return b.run(paid(d.type==='holding'?{holding:id,holdingDue:d.next}:{subscription:id,subscriptionDue:d.next},entry))}
async function covered(){const b=await cardBook();await b.account('policy','insurance');return b}
/** The due dates that show one after another while each is paid. */
async function dues(b:Book,id:string,count:number){const list:string[]=[];for(let i=0;i<count;i++){list.push((await schedule(b,id)).next!);await payNext(b,id)}return list}
/** Replace a record with one that a version before the due day was kept had saved. */
async function saveAs(b:Book,d:Document){
  await b.adapter.compareAndWrite(await b.adapter.revision(),[{store:'documents',id:d.id,value:d,bucket:d.type,order:d.id}]);await checked(b)
}
const checked=(b:Book)=>validateIntegrity(b.adapter.source(),false)
const withoutDay=async(b:Book,id:string)=>{const d=await schedule(b,id);delete d.anchorDay;await saveAs(b,d)}

test('premiums and subscriptions due at the end of a month keep their day after a short one',async()=>{
  const cases:[string,string,string[]][]=[
    ['2026-01-31','monthly',['2026-01-31','2026-02-28','2026-03-31','2026-04-30','2026-05-31']],
    ['2026-01-30','monthly',['2026-01-30','2026-02-28','2026-03-30','2026-04-30','2026-05-30']],
    ['2026-01-29','monthly',['2026-01-29','2026-02-28','2026-03-29']],
    ['2026-02-28','monthly',['2026-02-28','2026-03-28','2026-04-28']],
    ['2024-02-29','yearly',['2024-02-29','2025-02-28','2026-02-28','2027-02-28','2028-02-29']],
    ['2024-02-29','quarterly',['2024-02-29','2024-05-29','2024-08-29','2024-11-29','2025-02-28','2025-05-29']],
    ['2025-11-30','quarterly',['2025-11-30','2026-02-28','2026-05-30','2026-08-30']],
  ]
  for(const [first,cadence,expected] of cases){
    const b=await covered();await b.run(renewal(first,cadence));assert.deepEqual(await dues(b,'plan',expected.length),expected,'subscription '+cadence)
    if(cadence!=='quarterly'){await b.run(premium(first,cadence));assert.deepEqual(await dues(b,'cover',expected.length),expected,'premium '+cadence)}
    await b.restorable()
  }
})
test('a due date chosen by hand sets the day, and saving other details keeps it',async()=>{
  const b=await covered();await b.run(premium('2026-01-31','monthly'));await payNext(b,'cover')
  await b.run(premium('2026-02-28','monthly',{expected:120_00}));await payNext(b,'cover');assert.equal((await schedule(b,'cover')).next,'2026-03-31')
  await b.run(premium('2026-03-28','monthly'));await payNext(b,'cover');assert.equal((await schedule(b,'cover')).next,'2026-04-28')
  await b.run(premium('2026-04-28','once'));await payNext(b,'cover');assert.equal((await schedule(b,'cover')).next,undefined)
  await b.run({type:'save',record:{type:'holding',id:'cover',name:'Cover',account:'policy',invested:0}});assert.equal((await schedule(b,'cover')).anchorDay,undefined)
  await b.restorable()
})
test('schedules saved before the day was kept still open, take payments and pass the backup check',async()=>{
  for(const kind of ['cover','plan']){
    const b=await covered();await b.run(kind==='cover'?premium('2026-01-31','monthly'):renewal('2026-01-31','monthly'));await withoutDay(b,kind);await checked(b)
    await payNext(b,kind,'jan');assert.equal((await schedule(b,kind)).next,'2026-02-28');await payNext(b,kind);assert.equal((await schedule(b,kind)).next,'2026-03-31');await checked(b)
  }
  // One that had already moved to the 28th gets its day back with the payment that moved it.
  const b=await covered();await b.run(premium('2026-01-31','monthly'));await payNext(b,'cover','jan');await withoutDay(b,'cover');await payNext(b,'cover','feb');assert.equal((await schedule(b,'cover')).next,'2026-03-28')
  await b.run({type:'delete',day:'2026-12-02',entry:'feb'});await b.run({type:'delete',day:'2026-12-02',entry:'jan'});assert.equal((await schedule(b,'cover')).next,'2026-01-31')
  assert.deepEqual(await dues(b,'cover',3),['2026-01-31','2026-02-28','2026-03-31']);await checked(b)
})
test('deleting and restoring payments around a short month leaves the day as it was',async()=>{
  for(const kind of ['cover','plan']){
    const b=await covered();await b.run(kind==='cover'?premium('2026-01-31','monthly'):renewal('2026-01-31','monthly'));for(const id of ['jan','feb','mar'])await payNext(b,kind,id)
    for(const id of ['mar','feb','jan'])await b.run({id:'no-'+id,type:'delete',day:'2026-12-02',entry:id})
    assert.equal((await schedule(b,kind)).next,'2026-01-31')
    for(const id of ['feb','jan','mar'])await b.run({type:'restore',day:'2026-12-02',entry:id})
    assert.equal((await schedule(b,kind)).next,'2026-04-30');await payNext(b,kind);assert.equal((await schedule(b,kind)).next,'2026-05-31');await b.restorable()
  }
})

const open=async(b:Book,id='home')=>(await b.plan(id)).installments.filter(i=>installmentDue(i)>0)
async function loanBook(dueDates:string[],opened='2026-01-02'){
  const b=await cardBook();await b.account('lender','loan',-9_00_000_00);const part=9_00_000_00/dueDates.length
  await b.run({type:'plan',day:opened,plan:{type:'plan',id:'home',name:'Home loan',debt:'lender',certainty:'estimated',noCost:false,subsidy:0,installments:dueDates.map((due,i)=>({id:'row'+i,due,principal:part,interest:0,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}))}})
  return b
}
const revise=(day:string,first:string,months=60)=>({type:'loan-revise',day,plan:'home',terms:{aprBps:900,emi:20758_00,months,first,mode:'emi',effective:day}})
async function pay(b:Book,day:string,next:string,principal?:number,id='pay:'+day){
  const [row]=await open(b);principal??=row.principal
  await b.run({type:'emi-payment',id,day,plan:'home',installment:id+':actual',funding:[{account:'bank',amount:principal+row.interest}],loanActual:{principal,interest:row.interest,fee:0,reserve:0,next}})
}
test('a loan due at the end of a month keeps its day through payments, rate changes and extra payments',async()=>{
  const b=await loanBook(['2026-01-31']);await b.run(revise('2026-01-02','2026-01-31'))
  await pay(b,'2026-01-31',nextLoanDue(await b.plan('home'),'2026-01-31'));assert.deepEqual((await open(b)).slice(0,4).map(i=>i.due),['2026-02-28','2026-03-31','2026-04-30','2026-05-31'])
  await b.run(revise('2026-02-10','2026-02-28',50));assert.deepEqual((await open(b)).slice(0,3).map(i=>i.due),['2026-02-28','2026-03-31','2026-04-30'])
  await pay(b,'2026-02-15','2026-02-28',5000_00);assert.deepEqual((await open(b)).slice(0,3).map(i=>i.due),['2026-02-28','2026-03-31','2026-04-30'])
  await pay(b,'2026-02-28','2026-03-31');await pay(b,'2026-03-31','2026-04-30');assert.deepEqual((await open(b)).slice(0,2).map(i=>i.due),['2026-04-30','2026-05-31'])
  // The lender moved it to the 10th.
  await pay(b,'2026-04-30','2026-06-10');assert.deepEqual((await open(b)).slice(0,2).map(i=>i.due),['2026-06-10','2026-07-10']);await b.restorable()
})
test('a loan forecast saved without its day, or started from a lender schedule, reads the day from its dates',async()=>{
  const b=await loanBook(['2026-01-31']);await b.run(revise('2026-01-02','2026-01-31'))
  const saved=async()=>{const p=await b.plan('home');delete p.loanTerms!.anchorDay;await saveAs(b,p)}
  await saved();await pay(b,'2026-01-31','2026-02-28');await saved();await pay(b,'2026-02-28','2026-03-31');assert.deepEqual((await open(b)).slice(0,3).map(i=>i.due),['2026-03-31','2026-04-30','2026-05-31'])
  const c=await loanBook(['2026-02-28','2026-03-31','2026-04-30','2026-05-31']);await c.run(revise('2026-02-05','2026-02-28',12));assert.deepEqual((await open(c)).slice(0,3).map(i=>i.due),['2026-02-28','2026-03-31','2026-04-30'])
  const d=await loanBook(['2026-02-28','2026-03-28','2026-04-28']);await d.run(revise('2026-02-05','2026-02-28',12));assert.deepEqual((await open(d)).slice(0,2).map(i=>i.due),['2026-02-28','2026-03-28'])
})
test('the next loan date follows the payment’s own date, also past the end of the schedule',async()=>{
  const b=await loanBook(['2026-10-31','2026-11-30','2026-12-31']),p=await b.plan('home')
  assert.equal(nextLoanDue(p,'2026-10-02'),'2026-10-31');assert.equal(nextLoanDue(p,'2026-10-31'),'2026-11-30','an old payment entered late does not skip the dates after it')
  assert.equal(nextLoanDue(p,'2026-12-31'),'2027-01-31');assert.equal(nextLoanDue(p,'2027-02-03'),'2027-02-28')
  assert.equal(nextLoanDue({...p,installments:[]} as Plan,'2026-10-31'),'2026-11-30')
  // A last instalment that was not covered goes on with the same day.
  await b.run(revise('2026-10-02','2026-10-31',1));await pay(b,'2026-10-31',nextLoanDue(await b.plan('home'),'2026-10-31'),1000_00);assert.equal((await open(b))[0].due,'2026-11-30')
  await b.restorable()
})
test('a payment before the due date counts as the instalment or as extra only when the amounts show it',()=>{
  const row={id:'r',due:'2026-12-05',principal:13_258_00,interest:7_500_00,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}
  assert.equal(loanPaymentGuess(row,13_258_00,7_500_00),'instalment');assert.equal(loanPaymentGuess(row,13_300_00,7_450_00),'instalment','the lender’s split differs a little from the estimate')
  assert.equal(loanPaymentGuess(row,50_000_00,0),'extra');assert.equal(loanPaymentGuess(row,20_758_00,0),'extra','an extra payment as large as the instalment')
  for(const [principal,interest] of [[0,0],[50_000_00,7_500_00],[1000_00,200_00]])assert.equal(loanPaymentGuess(row,principal,interest),undefined)
  assert.equal(loanPaymentGuess({...row,interest:0},13_258_00,0),undefined,'an interest-free loan does not show which it is')
})
test('a card EMI that runs on after its last posting keeps its day',async()=>{
  assert.equal(dueDay('2026-02-28',31),31);assert.equal(dueDay('2026-03-28',31),28);assert.equal(dayInUse('2026-02-28',['2025-12-31','2026-01-31','2026-02-28']),31);assert.equal(dayInUse('2026-02-28',['2026-02-28']),28)
  const b=await cardBook();await b.run({id:'phone',...spend(3000_00,{day:'2025-12-31'})})
  const plan=emi('phone-emi','phone',3000_00,2,'2025-12-31');plan.plan.installments.forEach((row,i)=>{row.due=['2026-01-31','2026-02-28'][i]})
  await b.run(plan);await b.run({type:'emi-convert',day:'2025-12-31',plan:'phone-emi'})
  for(const [i,day] of ['2026-01-31','2026-02-28'].entries())await b.run({type:'emi-bill',day,plan:'phone-emi',installment:'phone-emi:'+i,actual:posting(day,1000_00)})
  assert.equal((await b.plan('phone-emi')).installments.at(-1)!.due,'2026-03-31')
})
