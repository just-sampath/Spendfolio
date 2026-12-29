import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bill,cardBook,emi,pay,posting,spend} from './support/book'
import type {Entry,Plan} from '../src/domain/model'
import {statementImportId} from '../src/domain/statement-import'
import type {StatementImport} from '../src/domain/statement-import'
import type {ReviewAction} from '../src/domain/statement-reconciliation'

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
  assert.equal((await b.restorable()).entries.length,0)
})

test('restoring a previously accepted vault repairs known stale withdrawn pointers without changing audit or money',async()=>{
  const b=await placed()
  const stalePlan=await b.plan('plan'),staleEntries=[await b.ledger.entry('first'),await b.ledger.entry('close')]
  await b.run({type:'statement-withdraw',day,statement:'bill'})
  // Reproduce only the earlier implementation's residual projection: its
  // authenticated withdrawal and all original journal/issuer operations remain.
  b.adapter.records.get('documents')!.set('plan',stalePlan)
  for(const e of staleEntries)b.adapter.records.get('entries')!.set(e!.id,e!)
  const restored=await b.restorable()
  const repairedPlan=restored.documents.find(d=>d.id==='plan') as Plan
  assert.ok(repairedPlan)
  assert.equal(repairedPlan.installments[0].actual!.statement,undefined)
  assert.equal(repairedPlan.closeBill!.statement,undefined)
  for(const stale of staleEntries){
    const revised=restored.entries.find(e=>e.id===stale!.id) as Entry
    assert.ok(revised)
    const expected={...stale!};delete expected.statement
    assert.deepEqual(revised,expected)
  }
  b.adapter.records.get('documents')!.set(repairedPlan.id,repairedPlan)
  for(const e of restored.entries)b.adapter.records.get('entries')!.set(e.id,e)
  const again=await b.restorable()
  assert.ok(!again.documents.some(d=>d.id==='plan'));assert.ok(!again.entries.some(e=>['first','close'].includes(e.id)))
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
  // A pre-repair vault may still have both live pointers despite the same
  // authenticated withdrawn bill. Restore must first validate that evidence.
  b.adapter.records.get('documents')!.set(oldPlan.id,oldPlan)
  b.adapter.records.get('entries')!.set(entry,oldEntry!)
  const result=await b.restorable()
  assert.equal(result.entries.find(x=>x.id===entry)?.statement,undefined)
  assert.ok(result.entries.some(x=>x.id===entry))
  assert.ok(result.documents.some(x=>x.id===oldPlan.id))
})
