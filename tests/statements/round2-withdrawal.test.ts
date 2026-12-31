import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bill,cardBook,emi,pay,posting,spend} from '../support/book'
import {atClock} from '../support/clock'
import {statementImportId} from '../../src/domain/statements/statement-import'
import type {StatementImport} from '../../src/domain/statements/statement-import'
import type {ReviewAction} from '../../src/domain/statements/statement-reconciliation'

const day='2026-12-20'
async function placed(){
  const b=await cardBook()
  await b.account('other','card')
  await b.run({id:'purchase',...spend(410_00,{day:'2026-10-05'})})
  await b.run(emi('plan','purchase',410_00,2,'2026-10-05'))
  await b.run({type:'emi-convert',day:'2026-10-06',plan:'plan'})
  await b.run({id:'first',type:'emi-bill',day:'2026-10-20',plan:'plan',installment:'plan:0',actual:posting('2026-10-20',205_00,{fee:50})})
  await b.run({id:'close',type:'emi-close',day:'2026-11-20',plan:'plan',actual:posting('2026-11-20',205_00)})
  await b.run(bill(410_50,{start:'2026-12-01'}))
  for(const entry of ['first','close']){
    await b.run({type:'bill-link',entry,day,nextCycle:['card']})
    await b.run({type:'bill-link',entry,day,statement:'bill'})
  }
  await b.run({id:'unrelated',...spend(20_00,{day:'2026-10-20'})})
  await b.run(spend(100_00,{day:'2026-12-03',funding:[{account:'other',amount:100_00}]}))
  await b.run(bill(100_00,{id:'other-bill',card:'other',start:'2026-12-01'}))
  await b.run({id:'other-pay',...pay(10_00,'2026-12-12',{card:'other',statement:'other-bill'})})
  return b
}

test('withdraw clears explicitly moved earlier issuer installment and closure, retaining postings, placement and audit',async()=>{
  const b=await placed()
  const before=await b.plan('plan'),first=await b.ledger.entry('first'),closure=await b.ledger.entry('close')
  assert.equal(first!.statement,'bill');assert.equal(closure!.statement,'bill')
  assert.equal(before.installments[0].actual!.statement,'bill');assert.equal(before.closeBill!.statement,'bill')
  const other=await b.ledger.entry('other-pay'),gap=await b.ledger.entry('unrelated')
  const balances=await Promise.all(['card','bank','other',before.emiAccount!].map(id=>b.balance(id)))
  const rev=await b.adapter.revision()
  await b.run({type:'statement-withdraw',day,statement:'bill'})
  assert.equal(await b.adapter.revision(),rev+1)
  assert.equal((await b.bill()).withdrawn,day)
  const plan=await b.plan('plan')
  delete before.installments[0].actual!.statement;delete before.closeBill!.statement
  delete first!.statement;delete closure!.statement
  assert.deepEqual(plan,before)
  assert.deepEqual(await b.ledger.entry('first'),first)
  assert.deepEqual(await b.ledger.entry('close'),closure)
  assert.deepEqual(await b.ledger.entry('other-pay'),other)
  assert.deepEqual(await b.ledger.entry('unrelated'),gap)
  assert.deepEqual(await Promise.all(['card','bank','other',plan.emiAccount!].map(id=>b.balance(id))),balances)
  await b.restorable()
})

test('withdrawing a bill on a device whose clock is behind still frees a payment dated after that clock',async()=>{
  const b=await cardBook()
  await b.run(spend(500_00))
  await b.run(bill(500_00))
  await b.run({id:'paid',...pay(200_00,'2026-12-15',{statement:'bill'})})
  await atClock('2026-12-14T12:00:00',()=>b.run({type:'statement-withdraw',day:'2026-12-14',statement:'bill'}))
  const paid=await b.ledger.entry('paid')
  assert.deepEqual([paid?.statement,paid?.statementAllocations],[undefined,undefined])
  assert.deepEqual([await b.balance('card'),await b.balance('bank')],[-300_00,99_800_00])
  await b.restorable()
  // The same bill recorded again counts the payment once.
  await b.run(bill(500_00,{id:'again'}));assert.equal((await b.bill('again')).paid,200_00)
  await b.restorable()
})

test('a book whose charges still point to a withdrawn bill is refused, never repaired',async()=>{
  const b=await placed()
  const stalePlan=await b.plan('plan'),staleEntries=[await b.ledger.entry('first'),await b.ledger.entry('close')]
  await b.run({type:'statement-withdraw',day,statement:'bill'})
  await b.restorable()
  // The plan and both charges agree with each other, but not with the withdrawal.
  b.adapter.records.get('documents')!.set('plan',stalePlan)
  for(const e of staleEntries)b.adapter.records.get('entries')!.set(e!.id,e!)
  await assert.rejects(b.restorable(),/statement posting differs from its audited state/)
})


test('withdrawing a bill attached to a reconciled PDF preserves its original source and review audit during restore',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(300_00,{day:'2026-10-05'}))
  await b.run(emi('linked-plan',purchase,300_00,2,'2026-10-05'))
  await b.run({type:'emi-convert',day:'2026-10-06',plan:'linked-plan'})
  const entry=await b.run({type:'emi-bill',plan:'linked-plan',installment:'linked-plan:0',day:'2026-10-28',actual:posting('2026-10-28',150_00)})
  const cycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
  await b.run(bill(150_00,cycle))
  await b.run({type:'bill-link',day,entry,nextCycle:['card']})
  await b.run({type:'bill-link',day,entry,statement:'bill'})
  const sourceHash='a'.repeat(64)
  const source:StatementImport={type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{},
    data:{version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:cycle,issues:[],
      rows:[{id:'row:1',day:'2026-11-01',kind:'emi',amount:150_00,description:'EMI PRIN NBR 18300 1/2',direction:'charge',page:1,bucket:'transactions'}],
      printed:{previousBalance:0,totalDebits:150_00,totalCredits:0,financeCharges:0,totalDue:150_00,minimumDue:0}}}
  await b.run({type:'statement-import',day,staged:source})
  const review=async(action:ReviewAction)=>b.run({type:'statement-review',day,importId:source.id,expectedRevision:await b.adapter.revision(),action})
  await review({type:'cycle',cycle})
  await review({type:'link',rows:[{row:'row:1',component:'principal'}],entry,as:'emi'})
  await review({type:'attach-bill',bill:'bill'})
  const attached=await b.ledger.statementReview(source.id)
  assert.equal(attached.report.status,'reconciled')
  const oldPlan=await b.plan('linked-plan'),oldEntry=await b.ledger.entry(entry)
  await b.run({type:'statement-withdraw',day,statement:'bill'})
  const withdrawn=await b.ledger.statementReview(source.id)
  assert.equal(withdrawn.report.bill?.status,'withdrawn')
  assert.deepEqual(withdrawn.review,attached.review)
  assert.deepEqual(await b.ledger.document(source.id),source)
  assert.equal(await b.balance('card'),-150_00)
  await b.restorable()
  b.adapter.records.get('documents')!.set(oldPlan.id,oldPlan)
  b.adapter.records.get('entries')!.set(entry,oldEntry!)
  await assert.rejects(b.restorable(),/statement posting differs from its audited state/)
})
