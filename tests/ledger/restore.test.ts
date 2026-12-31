import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bill, Book, cardBook, emi, pay, spend } from '../support/book'
import { figures } from '../support/figures'
import { remainingBill } from '../../src/domain/core/math'
import type { Claim, Deletion, Plan, Statement, Subscription } from '../../src/domain/core/model'

const DAY='2026-12-20'
const remove=(b:Book,entry:string,id='delete-'+entry)=>b.run({id,type:'delete',day:DAY,entry})
const restore=(b:Book,entry:string,id='restore-'+entry)=>b.run({id,type:'restore',day:DAY,entry})
const link=(entry:string,extra:Record<string,unknown>={})=>({type:'bill-link',day:DAY,entry,...extra})
const due=async(b:Book,id='bill')=>remainingBill(await b.bill(id))
/** Delete and restore one entry. Nothing a screen shows may differ afterwards. */
async function unchanged(b:Book,entry:string){
  const before=figures(b);await remove(b,entry);await b.restorable()
  await restore(b,entry);assert.deepEqual(figures(b),before);await b.restorable()
}
async function people(){
  const b=await cardBook();await b.account('ann','person');await b.account('raj','person')
  await b.run({type:'save',record:{type:'project',id:'trip',name:'Trip',kind:'trip',start:'2026-12-01',color:'#777390',people:['ann'],status:'open'}})
  await b.run({id:'dinner',...spend(1000_00),project:'trip',shares:[{person:'ann',amount:500_00}]});return b
}
async function subscribed(status='active',last='2026-12-15'){
  const b=await cardBook()
  await b.run({type:'save',record:{type:'subscription',id:'sub',name:'Assistant',amount:500_00,category:'tools',account:'card',next:'2026-10-05',cadence:'monthly',status:'active',reminder:false}})
  for(const [id,day,date] of [['oct','2026-12-12','2026-10-05'],['nov','2026-12-12','2026-11-05'],['dec',last,'2026-12-05']])await b.run({id,...spend(500_00),day,category:'tools',subscription:'sub',subscriptionDue:date})
  if(status!=='active')await b.run({type:'save',record:{...await sub(b),status}})
  return b
}
const sub=async(b:Book)=>(await b.ledger.document<Subscription>('sub'))!

test('a closing-day payment comes back on the side of the close it was on',async()=>{
  // Paid before the close: the printed bill of 200 already includes it.
  const early=await cardBook();await early.run(spend(250_00));await early.run({id:'paid',...pay(50_00,'2026-12-10')});await early.run(bill(200_00))
  assert.equal(await due(early),200_00);await unchanged(early,'paid');assert.equal(await due(early),200_00)
  // Taken off the bill by hand after it was entered.
  const off=await cardBook();await off.run(spend(250_00));await off.run(bill(200_00));await off.run({id:'paid',...pay(50_00,'2026-12-10')});await off.run(link('paid'))
  assert.equal(await due(off),200_00);await unchanged(off,'paid');assert.equal(await due(off),200_00)
  // Counted towards the bill by hand, and then again as a restored entry.
  await off.run(link('restore-paid:restored',{statement:'bill'}));assert.equal(await due(off),150_00)
  await unchanged(off,'restore-paid:restored');assert.equal(await due(off),150_00)
})
test('a bill recorded, corrected or withdrawn while a payment was deleted treats it as if it had stayed',async()=>{
  const b=await cardBook();await b.run(spend(250_00));await b.run({id:'paid',...pay(50_00,'2026-12-10')});await remove(b,'paid')
  await b.run(bill(200_00));await restore(b,'paid');assert.equal(await due(b),200_00);await b.restorable()
  // Once the close moves before the payment, its date alone puts it after the bill.
  const moved=await cardBook();await moved.run(spend(250_00));await moved.run({id:'paid',...pay(50_00,'2026-12-10')});await moved.run(bill(200_00));await remove(moved,'paid')
  await moved.run(bill(200_00,{close:'2026-12-08'}));await restore(moved,'paid');assert.equal(await due(moved),150_00);await moved.restorable()
  const gone=await cardBook();await gone.run(spend(250_00));await gone.run(bill(250_00));await gone.run({id:'paid',...pay(50_00,'2026-12-10')});await remove(gone,'paid')
  await gone.run({type:'statement-withdraw',day:DAY,statement:'bill'});await restore(gone,'paid')
  assert.equal((await gone.ledger.entry('restore-paid:restored'))!.statement,undefined);await gone.restorable()
})
test('refunds and cashback linked to a bill later keep that link, even on a bill paid in full since',async()=>{
  for(const [type,day] of [['refund','2026-12-15'],['refund','2026-12-10'],['cashback','2026-12-15'],['cashback','2026-12-10']]){
    const b=await cardBook();await b.run({id:'shirt',...spend(200_00)});await b.run(bill(200_00,{minimum:20_00}));await b.run({id:'back',type,day,account:'card',amount:30_00,purchase:'shirt'})
    await b.run(link('back',{statement:'bill',amount:30_00,minimum:5_00}));assert.equal(await due(b),170_00);await unchanged(b,'back')
    await b.run(pay(200_00,'2026-12-16'));await unchanged(b,'restore-back:restored');assert.equal((await b.bill()).creditApplied,30_00)
    await b.run(link('restore-restore-back:restored:restored'));await unchanged(b,'restore-restore-back:restored:restored');assert.equal((await b.bill()).creditApplied,undefined)
  }
})
test('a credit whose place on the bill was taken comes back without the link',async()=>{
  const b=await cardBook();await b.run(spend(200_00));await b.run(bill(200_00));const credit={type:'cashback',day:'2026-12-15',account:'card',amount:150_00,statementCredit:{id:'bill',amount:150_00}}
  await b.run({id:'one',...credit});await remove(b,'one');await b.run({id:'two',...credit});await restore(b,'one')
  assert.equal((await b.ledger.entry('restore-one:restored'))!.statementCredit,undefined);assert.equal(await due(b),50_00);await b.restorable()
})
test('a refund goes back to the same people after another refund changed the split',async()=>{
  const b=await people();await b.run({id:'first',type:'refund',day:'2026-12-05',account:'bank',purchase:'dinner',amount:100_00})
  await b.run({type:'refund',day:'2026-12-06',account:'bank',purchase:'dinner',amount:300_00,allocation:{own:300_00,shares:[]}})
  await unchanged(b,'first');assert.equal((await b.ledger.document<Claim>('dinner'))!.shares[0].refunded,50_00)
})
test('a settlement returns to the debts it settled, whatever was recorded since',async()=>{
  const b=await people();await b.run({type:'lend',day:'2026-12-04',person:'ann',account:'bank',amount:100_00})
  await b.run({id:'got',type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:520_00})
  await b.run({type:'lend',day:'2026-11-20',person:'ann',account:'bank',amount:300_00});await unchanged(b,'got')
  // A refund after a reimbursement can leave you owing part of it back.
  const c=await people();await c.run({id:'got',type:'settle-in',day:'2026-12-04',person:'ann',account:'bank',amount:400_00,purchase:'dinner'})
  await c.run({type:'refund',day:'2026-12-05',account:'bank',purchase:'dinner',amount:800_00});await unchanged(c,'got')
})
test('entries that belong to a purchase follow it once it is restored or corrected',async()=>{
  const b=await people(),before=figures(b)
  const parts=[{id:'back',type:'refund',day:'2026-12-05',account:'bank',purchase:'dinner',amount:100_00},{id:'cash',type:'cashback',day:'2026-12-05',account:'card',purchase:'dinner',amount:20_00},{id:'got',type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:50_00,purchase:'dinner'},{id:'share',type:'settle-in',day:'2026-12-12',person:'ann',account:'bank',amount:30_00},{id:'friend',type:'card-payment',day:'2026-12-13',card:'card',purchase:'dinner',funding:[{account:'ann',amount:40_00}]}]
  for(const part of parts)await b.run(part)
  const after=figures(b);for(const {id} of parts)await remove(b,id)
  await remove(b,'dinner');for(const {id} of parts)await assert.rejects(restore(b,id),/“Test entry”, which is deleted too\. Restore that one first/)
  await restore(b,'dinner');assert.deepEqual(figures(b),before);for(const {id} of [...parts].reverse())await restore(b,id)
  assert.deepEqual(figures(b),after);await b.restorable()
  // The app asks for these to be deleted before a purchase is corrected.
  const c=await people();for(const part of parts)await c.run(part);for(const {id} of parts)await remove(c,id)
  await c.run({id:'fix',type:'correct',day:DAY,entry:'dinner',replacement:{id:'fix:corrected',day:'2026-12-01',label:'Dinner',...spend(1200_00),shares:[{person:'ann',amount:600_00}]}})
  for(const {id} of parts)await restore(c,id)
  const q=(await c.ledger.document<Claim>('fix:corrected'))!;assert.deepEqual([q.refunded,q.cashback,q.shares[0].settled],[100_00,20_00,120_00]);await c.restorable()
})
test('deleting a renewal moves only its own due date, and any order of restoring brings the schedule back',async()=>{
  for(const status of ['active','paused']){
    const b=await subscribed(status),schedule=async()=>[(await sub(b)).next,(await sub(b)).lastPaid],start=await schedule();assert.deepEqual(start,['2027-01-05','2026-12-15'])
    // October and November were paid on the same day, so the day alone cannot tell them apart.
    await unchanged(b,'oct');await unchanged(b,'dec');assert.deepEqual(await schedule(),start)
    const before=figures(b);await remove(b,'restore-dec:restored','x');await remove(b,'nov','y');await remove(b,'restore-oct:restored','z');assert.equal((await sub(b)).next,'2026-10-05')
    await restore(b,'restore-dec:restored','dec2');await restore(b,'nov','nov2');assert.equal((await sub(b)).next,'2026-10-05');await restore(b,'restore-oct:restored','oct2')
    assert.deepEqual(figures(b),before);await b.restorable()
  }
  const b=await subscribed();await remove(b,'dec');await remove(b,'nov');await restore(b,'dec')
  await b.run({id:'again',...spend(500_00),day:'2026-12-18',category:'tools',subscription:'sub',subscriptionDue:'2026-11-05'});assert.equal((await sub(b)).next,'2027-01-05','December is already paid')
  // Correcting the latest renewal keeps it paid on a paused subscription too.
  const c=await subscribed('paused');await c.run({id:'fix',type:'correct',day:DAY,entry:'dec',replacement:{id:'fix:corrected',day:'2026-12-15',label:'Assistant',...spend(400_00),category:'tools',subscription:'sub',subscriptionDue:'2026-12-05',pastRenewal:true}})
  assert.equal((await sub(c)).next,'2027-01-05');await c.restorable()
})
test('a renewal that paid no due date leaves the schedule alone when it is deleted and restored',async()=>{
  const b=await subscribed();await b.run({id:'extra',...spend(100_00),day:'2026-12-15',category:'tools',subscription:'sub',pastRenewal:true})
  assert.equal((await b.ledger.entry('extra'))!.occurrence,undefined)
  await remove(b,'extra');assert.equal((await sub(b)).next,'2027-01-05');await restore(b,'extra');assert.equal((await sub(b)).next,'2027-01-05');await b.restorable()
})
test('points and categories come back as they were spent, after a new rate or an archived category',async()=>{
  const b=await cardBook(),program=(value:number)=>({type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Points',checkout:{points:4,value}}})
  await b.run(program(100));await b.run({type:'reward',card:'card',points:1000,kind:'earn'})
  await b.run({id:'phone',...spend(500_00),category:'travel',checkout:600_00,redemption:{card:'card',points:400}})
  const categories=(await b.ledger.document<Extract<import('../../src/domain/core/model').Document,{type:'catalog'}>>('catalog'))!.categories
  await b.run(program(200));await b.run({type:'catalog',categories:categories.map(c=>c.id==='travel'?{...c,archived:true}:c)})
  await unchanged(b,'phone');await assert.rejects(b.run({...spend(1_00),category:'travel'}),/active category/)
})
test('a charge moved to the next bill, and an EMI quote cancelled before the delete, do not get in the way',async()=>{
  const b=await cardBook();await b.run({id:'phone',...spend(6000_00),day:'2026-12-10'});await b.run(bill(1000_00));await b.run(link('phone',{nextCycle:['card']}))
  await b.run(emi('p','phone',6000_00,2,'2026-12-10'));await b.run({type:'plan-cancel',day:DAY,plan:'p'});await unchanged(b,'phone');assert.equal((await b.bill()).deferred,-6000_00)
  await b.run(link('restore-phone:restored',{nextCycle:[]}));await unchanged(b,'restore-phone:restored');assert.equal((await b.bill()).deferred,undefined)
})
test('taking a payment off a bill it never counted towards changes nothing',async()=>{
  const b=await cardBook();await b.run(spend(200_00));await b.run({id:'paid',...pay(50_00,'2026-12-10')});await b.run(bill(150_00))
  await b.run(link('paid'));assert.equal(await due(b),150_00);await b.restorable()
  assert.equal(await b.ledger.document<Deletion>('deletion:paid'),undefined)
})

test('restore uses the recorded action day: day 31 makes no changes, and day 30 survives archive verification',async()=>{
  const book=await cardBook()
  await book.run({id:'expiring-purchase',...spend(9553),day:'2026-10-30'})
  const before=figures(book)
  assert.equal(await book.balance('card'),-9553)
  await book.run({type:'delete',entry:'expiring-purchase',day:'2026-10-31'})
  const deleted=figures(book),revision=await book.adapter.revision()
  assert.equal(await book.balance('card'),0)
  await assert.rejects(book.run({id:'late-restore',type:'restore',entry:'expiring-purchase',day:'2026-12-01'}),/30 days to restore/)
  assert.equal(await book.adapter.revision(),revision)
  assert.equal(await book.ledger.entry('late-restore:restored'),undefined)
  assert.deepEqual(figures(book),deleted)
  await book.run({id:'last-day-restore',type:'restore',entry:'expiring-purchase',day:'2026-11-30'})
  assert.equal(await book.balance('card'),-9553)
  assert.deepEqual(figures(book),before)
  await book.restorable()
})

test('a backup is refused when a deleted purchase still has a repayment plan',async()=>{
  const b=await cardBook();await b.run({id:'phone',...spend(6000_00),day:'2026-11-05'});await b.run(emi('p','phone',6000_00,2))
  await b.run({type:'plan-cancel',day:DAY,plan:'p'});await remove(b,'phone');await b.restorable()
  const docs=b.adapter.records.get('documents')!
  delete (docs.get('p') as Plan).cancelled;(docs.get('phone') as Claim).plans=['p']
  await assert.rejects(b.restorable(),/reversal cannot erase a dependent purchase/)
})
test('a backup is refused when a bill’s rounding adds up to more than one rupee',async()=>{
  const b=await cardBook();await b.run(spend(100_00));await b.run(bill(100_90,{rounding:true}));await b.restorable()
  const docs=b.adapter.records.get('documents')!,saved=()=>docs.get('bill') as Statement
  // Hide the first adjustment from the app, so that it posts a second one on top.
  const current=await b.bill();delete current.roundingDelta;delete current.roundingEntry
  await b.adapter.compareAndWrite(await b.adapter.revision(),[{store:'documents',id:'bill',value:current,bucket:'statement',order:'bill'}])
  await b.run(bill(101_80,{rounding:true}));assert.equal(saved().roundingDelta,90)
  saved().roundingDelta=180
  await assert.rejects(b.restorable(),/Issuer rounding does not agree/)
})
