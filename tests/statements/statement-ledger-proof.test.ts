import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remainingBill } from '../../src/domain/core/math'
import type { Statement } from '../../src/domain/core/model'
import { blockingAbsoluteCheckpoints } from '../../src/domain/ledger/checkpoints'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { ReviewCycle, StatementReconciliation } from '../../src/domain/statements/statement-reconciliation'
import { reviewId } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardMovementSelection } from '../../src/data/cards/card-activity'
import { queryEvents } from '../../src/data/core/queries'
import { readCardAnalytics } from '../../src/data/cards/card-analytics'
import { ownAccounts } from '../../src/ui/shared/core/arrange'
import { Book, cardBook, emi, pay, posting, spend } from '../support/book'
import { atClock } from '../support/clock'
const day='2026-12-24',nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'},dec:ReviewCycle={start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'}
let serial=67400
const row=(amount:number,day:string,description:string,extra:Partial<StatementImportRow>={}):Omit<StatementImportRow,'id'>=>({amount,day,description,direction:'charge',kind:'purchase',bucket:'transactions',page:1,...extra})
function source(rows:ReturnType<typeof row>[],period=nov,previousBalance=0):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0'),debit=rows.filter(x=>x.direction==='charge').reduce((n,x)=>n+x.amount,0),credit=rows.filter(x=>x.direction==='credit').reduce((n,x)=>n+x.amount,0)
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},
    data:{version:1,issuer:'hdfc',currency:'INR',period:{...period,statementDate:period.close},issues:[],pages:['text'],
      rows:rows.map((r,i)=>({...r,id:'row:'+(i+1)})),printed:{previousBalance,totalDebits:debit,totalCredits:credit,totalDue:previousBalance+debit-credit,minimumDue:0,financeCharges:0}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',day,staged:s})
const action=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-session',day,importId:s.id,expectedRevision,action:a}))
const add=(b:Book,s:StatementImport,...names:string[])=>action(b,s,{type:'add',includeMatches:true,rows:names.map((name,i)=>({row:'row:'+(i+1),name,time:'00:30',timeFilled:true,category:'other'}))})
const closed=(b:Book,id:string,cycle:ReviewCycle,total:number)=>b.run({type:'statement',day,statement:{id,name:id,card:'card',total,minimum:0,rounding:false,...cycle}})
const recorded=(b:Book,s:StatementImport)=>action(b,s,{type:'review',action:{type:'record-bill'}})
const sourceBill=async(b:Book,s:StatementImport)=>b.bill((await b.ledger.document<StatementReconciliation>(reviewId(s.id)))!.bill!.id)
const exact=(amount:number,at='2026-11-08',name='Pine Cafe')=>row(amount,at,name,{time:'10:00'})
const checked=(b:Book,account:string,at='2026-12-23')=>b.balance(account).then(reported=>b.run({type:'reconcile',day:at,account,reported,label:'Verified '+account+' checkpoint'}))
const rejectedUnchanged=async(b:Book,operation:()=>Promise<unknown>,pattern:RegExp)=>{
  const rev=await b.adapter.revision(),balances=(await b.ledger.accounts()).map(a=>[a.id,a.balance])
  await assert.rejects(operation(),pattern);assert.equal(await b.adapter.revision(),rev);assert.deepEqual((await b.ledger.accounts()).map(a=>[a.id,a.balance]),balances)
}
test('absolute checkpoint blocks both bulk additions, explicit posting and amount correction with zero delta',async()=>{
  const b=await cardBook(),entry=await b.run(spend(45000,{day:'2026-11-08',time:'10:00',label:'Existing cafe'}))
  await checked(b,'card')
  const s=source([exact(54000,'2026-11-08','Existing cafe'),exact(32000,'2026-11-09','New shop')]);await stage(b,s)
  await rejectedUnchanged(b,()=>action(b,s,{type:'add',includeMatches:false,rows:[{row:'row:2',name:'New shop',time:'10:00',category:'other'}]}),/balance checkpoint|no longer safe/)
  await rejectedUnchanged(b,()=>action(b,s,{type:'correct',row:'row:1',entry}),/balance checkpoint|uncoupled/)
  await rejectedUnchanged(b,()=>action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:2'}],posting:{kind:'purchase',category:'other',day:'2026-11-09',time:'10:00',label:'New shop'}}}),/balance checkpoint/)
  await b.restorable()
})
test('absolute checkpoint on funding side blocks historical payment posting and later Undo independently',async()=>{
  for(const checkFirst of [true,false]){
    const b=await cardBook();await b.run(spend(300000,{day:'2026-11-08',label:'Old card purchase'}));await closed(b,'nov',nov,300000)
    if(checkFirst)await checked(b,'bank')
    const s=source([row(100000,'2026-12-04','PAYMENT RECEIVED',{kind:'payment',direction:'credit',time:'10:00'})],dec,300000);await stage(b,s)
    const post=()=>action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{kind:'payment',day:'2026-12-04',time:'10:00',label:'Cash repayment',funding:[{account:'bank',amount:100000}]}}})
    if(checkFirst)await rejectedUnchanged(b,post,/bank.*balance checkpoint/i)
    else{
      await post();await checked(b,'bank')
      assert.ok((await b.ledger.statementUndo(s.id)).blocked.some(x=>/bank.*balance checkpoint/i.test(x)))
      await rejectedUnchanged(b,()=>action(b,s,{type:'undo'}),/bank.*balance checkpoint/i)
    }
    await b.restorable()
  }
})
test('Undo sees a later payment on its bill even when the device clock is behind that payment',async()=>{
  const b=await cardBook(),s=source([row(50000,'2026-11-08','Pine Cafe')]);await stage(b,s);await add(b,s,'Pine Cafe');await recorded(b,s)
  const statement=(await sourceBill(b,s)).id
  await b.run(pay(20000,'2026-12-25',{statement,label:'Card repayment'}))
  const undo=()=>rejectedUnchanged(b,()=>action(b,s,{type:'undo'}),/used by Card repayment/)
  await undo();await atClock('2026-12-24T12:00:00',undo)
  assert.equal(remainingBill(await b.bill(statement)),30000);await b.restorable()
})
test('a row is not added below a later opening balance, even when the device clock is behind that balance',async()=>{
  const b=new Book();await b.account('bank','bank',100_000_00)
  await b.run({type:'account',day:'2026-12-25',account:{type:'account',id:'card',name:'card',kind:'card',balance:0,limit:500_000_00},opening:-50000})
  const s=source([row(50000,'2026-11-08','Pine Cafe')]);await stage(b,s)
  const post=()=>rejectedUnchanged(b,()=>add(b,s,'Pine Cafe'),/no longer safe/)
  await post();await atClock('2026-12-24T12:00:00',post)
  assert.equal(await b.balance('card'),-50000);await b.restorable()
})
test('relative adjustment and link-only operations do not count as absolute balance changes',async()=>{
  const b=await cardBook(),first=await b.run(spend(3000,{day:'2026-11-02',time:'10:00',label:'Existing shop'}))
  await b.run({type:'adjustment',day:'2026-12-22',account:'card',amount:-1,label:'Relative correction'})
  const s=source([row(5000,'2026-11-05','New shop')]);await stage(b,s);await add(b,s,'New shop')
  await action(b,s,{type:'undo'});assert.equal(await b.balance('card'),-3001)
  await b.run({type:'statement-import-discard',day,importId:s.id})
  // A link to an existing entry can still be confirmed/cleared after a check.
  await checked(b,'card');const s2=source([exact(3000,'2026-11-02','Existing shop')]);await stage(b,s2)
  await action(b,s2,{type:'review',action:{type:'link',entry:first,as:'purchase',rows:[{row:'row:1'}]}})
  await action(b,s2,{type:'review',action:{type:'clear',row:'row:1'}});assert.equal(await b.balance('card'),-3001)
  assert.deepEqual(await blockingAbsoluteCheckpoints(b.ledger,[{day:'2026-11-05',legs:[{account:'card',delta:400}]},{day:'2026-11-06',legs:[{account:'card',delta:-400}]}]),[])
  await b.restorable()
})
test('external refund and linked cashback prevent taking back a source-created purchase',async()=>{
  for(const type of ['refund','cashback'] as const){
    const b=await cardBook(),s=source([row(30000,'2026-11-08','Purchase')]);await stage(b,s);await add(b,s,'Purchase')
    const id=(await b.ledger.movements('card',nov.start,nov.close)).find(e=>e.kind==='purchase')!.id
    await b.run({type,day:'2026-12-04',account:'bank',amount:5000,purchase:id,label:'Later '+type})
    await rejectedUnchanged(b,()=>action(b,s,{type:'undo'}),/refund|cashback|depends/i)
    await b.restorable()
  }
})
test('two plan postings recorded out of date order restore the exact pre-import schedule in operation order',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(300000,{day:'2026-10-04',label:'Synthetic booked purchase'}))
  await b.run(emi('manual-plan',purchase,300000,3,'2026-10-04'));await b.run({type:'emi-convert',plan:'manual-plan',day:'2026-10-05'})
  const before=await b.plan('manual-plan')
  const s=source([row(100000,'2026-11-07','EMI PRIN NBR 70100 1/3',{kind:'emi',time:'00:00'}),row(100000,'2026-11-20','EMI PRIN NBR 70100 2/3',{kind:'emi',time:'00:00'})])
  await stage(b,s)
  for(const [index,at] of [[2,'2026-11-20'],[1,'2026-11-07']] as const)await action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:'+index,component:'principal'}],posting:{
    kind:'emi',day:at,time:'00:00',plan:'manual-plan',installment:'manual-plan:'+(index-1),label:'Verified loan installment',
  }}})
  await b.restorable();await action(b,s,{type:'undo'});assert.deepEqual(await b.plan('manual-plan'),before)
  assert.equal(await b.balance('card'),0);await b.restorable()
})
test('Undo of an issuer conversion restores the complete preexisting quote, not a cancelled quote',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(1200000,{day:'2026-11-03',label:'Nova Electronics'}))
  await b.run(emi('manual-quote',purchase,1200000,3,'2026-11-03'));const quote=await b.plan('manual-quote')
  const s=source([row(1200000,'2026-11-05','EMI CONVERSION NBR 90113',{kind:'refund',direction:'credit'}),row(400000,'2026-11-25','EMI PRIN NBR 90113 1/3',{kind:'emi',time:'00:00'})],nov,1200000)
  await stage(b,s);await action(b,s,{type:'convert',purchase,row:'row:1',time:'00:30',timeFilled:true,
    terms:{name:'Nova',booked:1200000,months:3,first:1,rateBps:0,fee:0,taxBps:1800},posting:{rows:[{row:'row:2',component:'principal'}],time:'00:00'}})
  await b.restorable();await action(b,s,{type:'undo'});assert.deepEqual(await b.plan('manual-quote'),quote)
  assert.equal(await b.balance('card'),-1200000);await b.restorable()
  // The empty account of the undone conversion stays, for the next conversion only.
  const left='emi:manual-quote',accounts=await b.ledger.accounts();assert.equal(await b.balance(left),0)
  assert.deepEqual(ownAccounts({accounts}).map(a=>a.id).sort(),['bank','card'])
  const later={day:'2026-12-01'}
  for(const change of [{type:'adjustment',account:left,amount:-5_00},{type:'reconcile',account:left,reported:-5_00},{type:'loan-draw',loan:left,account:'bank',amount:5_00}])
    await rejectedUnchanged(b,()=>b.run({...later,...change}),/only that plan’s issuer postings/)
  const empty=accounts.find(a=>a.id===left)!
  await b.run({...later,type:'account',opening:0,account:{...empty,name:'My phone loan',institution:'Some bank'}})
  await b.run({...later,type:'emi-convert',plan:'manual-quote'});assert.equal(await b.balance(left),-1200000);await b.restorable()
})
test('a source-created entry moved manually in Activity is reversed exactly once by Undo after Clear',async()=>{
  const b=await cardBook(),s=source([row(50000,nov.close,'Moved source purchase')]);await stage(b,s);await add(b,s,'Moved source purchase')
  const id=(await b.ledger.movements('card',nov.start,nov.close)).find(e=>e.kind==='purchase')!.id
  await action(b,s,{type:'review',action:{type:'clear',row:'row:1'}})
  await b.run({type:'bill-link',day,entry:id,nextCycle:['card']})
  await action(b,s,{type:'undo'});assert.equal(await b.balance('card'),0)
  const e=(await b.ledger.movements('card',nov.start,nov.close)).filter(x=>x.kind==='reversal'&&x.linked===id)
  assert.equal(e.length,1);await b.restorable()
})
test('a recorded bill protects its exact constituent rows even when Undo produces zero net change',async()=>{
  const b=await cardBook(),p=await b.run(spend(100000,{day:'2026-10-05',label:'Existing card liability'}))
  assert.ok(p)
  const s=source([row(30000,'2026-11-08','New purchase'),row(30000,'2026-11-09','BANK CASHBACK',{kind:'cashback',direction:'credit'})],nov,100000)
  await stage(b,s);await add(b,s,'New purchase')
  await action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:2'}],posting:{kind:'cashback',day:'2026-11-09',time:'00:30',timeFilled:true,label:'Bank cashback'}}})
  await closed(b,'manual-nov',nov,100000)
  const proof=await statementBillProof(b.ledger,await b.bill('manual-nov'));assert.equal(proof.closing,-100000)
  await rejectedUnchanged(b,()=>action(b,s,{type:'undo'}),/confirmed printed membership|recorded bill/i)
  assert.deepEqual(await statementBillProof(b.ledger,await b.bill('manual-nov')),proof)
  await b.restorable()
})
test('line placed by a newer source appears in every billing view while retaining its accounting month',async()=>{
  const b=await cardBook(),old=source([row(33000,'2026-11-06','Paper shop')]);await stage(b,old);await add(b,old,'Paper shop');await recorded(b,old)
  const oldBill=await sourceBill(b,old)
  const late=await b.run(spend(7500,{day:'2026-11-29',time:'10:00',label:'Late shop'}))
  const newer=source([exact(7500,'2026-11-29','Late shop')],dec,33000);await stage(b,newer)
  await add(b,newer);await recorded(b,newer)
  const newBill=await sourceBill(b,newer),bills=[oldBill,newBill]
  const movement=async(s:Statement)=>queryEvents(b.ledger,cardMovementSelection('card',bills,s.id,s.close.slice(0,7),day).filters).then(x=>x.items)
  assert.ok(!(await movement(oldBill)).some(e=>e.id===late));assert.ok((await movement(newBill)).some(e=>e.id===late))
  const analytics=(month:string,mode:'billing'|'calendar')=>readCardAnalytics(b.ledger,{month,mode,today:day,card:'card'})
  assert.ok(!(await analytics('2026-11','billing')).current.movement.some(e=>e.id===late))
  assert.ok((await analytics('2026-12','billing')).current.movement.some(e=>e.id===late))
  assert.ok((await analytics('2026-11','calendar')).current.movement.some(e=>e.id===late))
  assert.equal((await statementBillProof(b.ledger,oldBill)).closing,-33000)
  assert.equal((await statementBillProof(b.ledger,newBill)).closing,-40500)
  await b.restorable()
})
test('staging and toggling a rule do not modify an old close or existing analytics; a manual backdated EMI uses that frozen close',async()=>{
  const b=await cardBook();await b.run({type:'card-closing-preference',card:'card',nextBill:true})
  const original=await b.run(spend(150000,{day:'2026-11-04',label:'Manual card EMI purchase'}))
  await b.run(emi('manual',original,150000,3,'2026-11-04'));await b.run({type:'emi-convert',plan:'manual',day:'2026-11-05'})
  await b.run(spend(5000,{day:nov.close,label:'Deferred manual purchase'}));await closed(b,'nov',nov,0)
  const analytics=()=>readCardAnalytics(b.ledger,{mode:'billing',month:'2026-11',today:day,card:'card'})
  const before=await analytics(),oldBill=await b.bill('nov'),balance=await b.balance('card')
  await b.run({type:'card-closing-preference',card:'card',nextBill:false})
  await stage(b,source([row(5000,nov.close,'Deferred manual purchase')],dec,0))
  const after=await analytics();assert.deepEqual(after.current,before.current);assert.deepEqual(after.positions,before.positions)
  assert.deepEqual(await b.bill('nov'),oldBill);assert.equal(await b.balance('card'),balance)
  const actual=await b.run({type:'emi-bill',day:nov.close,time:'00:00',manual:true,plan:'manual',installment:'manual:0',actual:posting(nov.close,50000)})
  assert.equal((await b.ledger.entry(actual))?.day,'2026-11-29')
  assert.equal((await b.ledger.entry(actual))?.issuerDay,nov.close)
  await b.restorable()
})
for(const repeated of [false,true])test((repeated?'2×2 coherent':'1 of 2 ambiguous')+' midnight repayments only settle on a proven assignment',async()=>{
  const b=await cardBook();await b.run({type:'card-closing-preference',card:'card',nextBill:true})
  await b.run(spend(500000,{day:'2026-11-03',label:'Card balance'}));await closed(b,'nov',nov,500000)
  const earlier=await b.run(pay(100000,nov.close,{label:'PAYMENT RECEIVED',time:'23:58',beforeClose:true}))
  await b.run(pay(100000,dec.start,{label:'PAYMENT RECEIVED',time:'00:06'}))
  const r=row(100000,dec.start,'PAYMENT RECEIVED',{kind:'payment',direction:'credit',time:'00:02'}),s=source(repeated?[r,r]:[r],dec,500000)
  await stage(b,s)
  const items=(await b.ledger.statementReview(s.id)).validation!.items.filter(x=>x.row)
  if(repeated){
    assert.ok(items.every(x=>x.status==='matched'));await add(b,s)
    assert.equal((await b.bill('nov')).paid,200000);assert.ok((await b.ledger.entry(earlier))?.statementAllocations?.some(x=>x.id==='nov'))
    await recorded(b,s);assert.equal((await b.ledger.statementReview(s.id)).report.status,'reconciled')
    await b.restorable();await action(b,s,{type:'undo'});assert.equal((await b.bill('nov')).paid,100000)
  }else{
    assert.equal(items[0].status,'needs-you');assert.equal(items[0].settlement,undefined)
    await rejectedUnchanged(b,()=>add(b,s),/No new entries or exact matches/)
    assert.notEqual((await b.ledger.statementReview(s.id)).report.status,'reconciled');assert.equal((await b.bill('nov')).paid,100000)
  }
  await b.restorable()
})

test('Clear and Undo cannot remove a source placement after another recorded bill depends on that exact row',async()=>{
  const b=await cardBook(),old=source([row(33000,'2026-11-06','Paper shop')]);await stage(b,old);await add(b,old,'Paper shop');await recorded(b,old)
  const oldBill=await sourceBill(b,old)
  const late=await b.run(spend(7500,{day:'2026-11-29',time:'10:00',label:'Late shop'}))
  const newer=source([exact(7500,'2026-11-29','Late shop')],dec,33000);await stage(b,newer);await add(b,newer)
  await closed(b,'manual-dec',dec,40500)
  assert.ok((await statementBillProof(b.ledger,await b.bill('manual-dec'))).rows.some(e=>e.entry===late))
  const previous=await statementBillProof(b.ledger,oldBill),current=await statementBillProof(b.ledger,await b.bill('manual-dec'))
  await rejectedUnchanged(b,()=>action(b,newer,{type:'review',action:{type:'clear',row:'row:1'}}),/confirmed printed membership|recorded bill/)
  await rejectedUnchanged(b,()=>action(b,newer,{type:'undo'}),/confirmed printed membership|recorded bill/)
  assert.deepEqual(await statementBillProof(b.ledger,oldBill),previous);assert.deepEqual(await statementBillProof(b.ledger,await b.bill('manual-dec')),current)
  await b.restorable()
})

for(const owned of [true,false])test('a shared purchase and its friend-funded card payment '+(owned?'from the same import undo together':'from outside the import block Undo'),async()=>{
  const b=await cardBook();await b.account('friend','person')
  const s=source([row(10000,'2026-11-08','Shared purchase',{time:'10:00'}),row(3000,'2026-11-20','PAYMENT RECEIVED',{kind:'payment',direction:'credit',time:'11:00'})]);await stage(b,s)
  await action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{kind:'purchase',category:'other',day:'2026-11-08',time:'10:00',label:'Shared purchase',shares:[{person:'friend',amount:3000}]}}})
  const purchase=(await b.ledger.movements('card',nov.start,nov.close)).find(e=>e.kind==='purchase')!
  if(owned)await action(b,s,{type:'review',action:{type:'post',rows:[{row:'row:2'}],posting:{kind:'payment',day:'2026-11-20',time:'11:00',label:'Friend paid card',funding:[{account:'friend',amount:3000}],purchase:purchase.id}}})
  else await b.run({type:'card-payment',day:'2026-11-20',time:'11:00',label:'Later independently recorded repayment',card:'card',funding:[{account:'friend',amount:3000}],purchase:purchase.id})
  assert.equal(await b.balance('card'),-7000);assert.equal(await b.balance('friend'),0)
  await b.restorable()
  if(owned){await action(b,s,{type:'undo'});assert.equal(await b.balance('card'),0);assert.equal(await b.balance('friend'),0)}
  else await rejectedUnchanged(b,()=>action(b,s,{type:'undo'}),/reimbursement/i)
  await b.restorable()
})
