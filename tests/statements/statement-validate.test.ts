import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Account,Command,Plan,Statement} from '../../src/domain/core/model'
import type {ParsedStatement,StatementImport,StatementImportRow} from '../../src/domain/statements/statement-import'
import {statementImportId} from '../../src/domain/statements/statement-import'
import {reviewId} from '../../src/domain/statements/statement-reconciliation'
import type {ReviewAction,ReviewCycle,StatementReconciliation} from '../../src/domain/statements/statement-reconciliation'
import type {StatementSessionAction,StatementSessionCommand} from '../../src/domain/statements/statement-session'
import {defaultStatementPreferences,sourceIdentityOverlap} from '../../src/domain/statements/statement-validation'
import {conversionFirstOptions,installmentChoices} from '../../src/domain/statements/statement-emi'
import {readStatementTaxChoices,statementBillProof} from '../../src/domain/statements/statement-reconciliation-work'
import {Book,cardBook,spend,pay,emi} from '../support/book'
const day='2026-12-24',cycle:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'},dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
let nth=0
const txn=(d:string,n:number,desc:string,more:Partial<StatementImportRow>={}):Omit<StatementImportRow,'id'>=>({day:d,description:desc,amount:n,direction:'charge',kind:'purchase',bucket:'transactions',page:1,...more})
function statement(rows:ReturnType<typeof txn>[],more:Partial<ParsedStatement>={},cycleArg=cycle):StatementImport{
  const sourceHash=(++nth).toString(16).padStart(64,'0'),debit=rows.filter(r=>r.direction==='charge').reduce((a,b)=>a+b.amount,0),credit=rows.filter(r=>r.direction==='credit').reduce((a,b)=>a+b.amount,0)
  const data:ParsedStatement={version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:cycleArg,issues:[],...more,rows:rows.map((r,i)=>({...r,id:'row:'+(i+1)})),
    printed:{previousBalance:0,totalDue:debit-credit,totalDebits:debit,totalCredits:credit,financeCharges:0,minimumDue:0,...more.printed}}
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const view=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const entry=(b:Book,amount:number,d:string,label:string,time?:string,extra:Partial<Extract<Command,{type:'purchase'}>>={})=>b.run(spend(amount,{day:d,label,time,...extra}))
const draft=(row:number,name:string,time='00:30')=>({row:'row:'+row,name,time,...(time==='00:30'?{timeFilled:true as const}:{}),category:'other'})
async function save(b:Book,s:StatementImport,a:StatementSessionAction,id='session-'+ ++nth,revision?:number){const expectedRevision=revision??await b.adapter.revision();return b.ledger.command({type:'statement-session',id,day,label:'Synthetic statement session',importId:s.id,expectedRevision,action:a})}
const act=(b:Book,s:StatementImport,action:ReviewAction)=>save(b,s,{type:'review',action})
const items=async(b:Book,s:StatementImport)=>(await view(b,s)).validation!.items.filter(x=>x.row)
const results=async(b:Book,s:StatementImport)=>(await items(b,s)).map(x=>x.status)
test('Validate is read-only; exact matching crosses midnight and uses the selected card leg',async()=>{
  const b=await cardBook(),p=await entry(b,450_00,'2026-11-06','May Cafe','00:02')
  const mixed=await entry(b,1000_00,'2026-11-09','Fishless Kitchen','13:13',{funding:[{account:'card',amount:600_00},{account:'bank',amount:400_00}]})
  await entry(b,400_00,'2026-11-08','Wrong time','21:00')
  const source=statement([txn('2026-11-05',450_00,'MAY CAFE',{time:'23:58'}),txn('2026-11-08',400_00,'WRONG TIME',{time:'13:10'}),txn('2026-11-09',600_00,'FISHLESS KITCHEN',{time:'13:10'}),txn('2026-11-09',600_00,'FISHLESS KITCHEN REFUND',{kind:'refund',direction:'credit',time:'13:10'})])
  await stage(b,source);const before=await b.adapter.revision(),balance=await b.balance('card'),rows=await items(b,source)
  assert.deepEqual(rows.map(x=>x.status),['matched','possible','matched','needs-you']);assert.equal(rows[0].entry?.id,p);assert.equal(rows[2].entry?.id,mixed);assert.equal(rows[2].amount,-600_00)
  assert.equal(await b.adapter.revision(),before);assert.equal(await b.balance('card'),balance);assert.equal(await b.ledger.document(reviewId(source.id)),undefined)
})
test('same-day repeated count uses each entry once, holds unclear names, and globally preserves the strong named match',async()=>{
  const b=await cardBook();await entry(b,500_00,'2026-11-06','Brush Books');await entry(b,200_00,'2026-11-07','Kettle Cafe')
  const cedar=await entry(b,600_00,'2026-11-08','Cedar','10:01'),lunch=await entry(b,600_00,'2026-11-08','Lunch','10:05')
  const s=statement([txn('2026-11-06',500_00,'North'),txn('2026-11-06',500_00,'South'),txn('2026-11-07',200_00,'Kettle Cafe'),txn('2026-11-07',200_00,'Kettle Cafe'),
    txn('2026-11-08',600_00,'Cedar',{time:'10:00'}),txn('2026-11-08',600_00,'Birch',{time:'10:02'})])
  await stage(b,s);assert.deepEqual(await results(b,s),['needs-you','needs-you','matched','missing','matched','matched'])
  const rows=await items(b,s);assert.equal(rows[4].entry?.id,cedar);assert.equal(rows[5].entry?.id,lunch)
  await save(b,s,{type:'add',includeMatches:true,rows:[draft(4,'Kettle Cafe')]})
  assert.deepEqual(await results(b,s),['needs-you','needs-you','matched','matched','matched','matched'])
  await b.restorable()
})
test('atomic reviewed batch rejects stale revisions, keeps filled-in source time, and reverses all posted rows on undo',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-05',130_00,'Pine Cafe'),txn('2026-11-08',145_00,'Rail kiosk',{time:'00:00'})])
  await stage(b,s);await b.run({type:'statement-preferences',day,preferences:{...defaultStatementPreferences,missingTime:'00:45',tolerance:8}})
  const before=await b.adapter.revision(),op={type:'statement-session',id:'recovered-atomic-once',day,label:'Test add',importId:s.id,expectedRevision:before,action:{type:'add',includeMatches:false,rows:[draft(1,'Store A'),draft(2,'Train kiosk','09:02')]}} satisfies StatementSessionCommand
  await b.ledger.command(op);await b.ledger.command(op)
  assert.equal(await b.balance('card'),-275_00)
  await assert.rejects(save(b,s,{type:'add',rows:[draft(1,'Unrelated retry')],includeMatches:false},'stale-review',before),/ledger changed/i)
  assert.deepEqual((await items(b,s)).map(x=>[x.entry?.time,x.entry?.timeFilled]),[['00:30',true],['09:02',undefined]])
  await b.restorable();await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),0);await b.restorable()
})
test('one unsafe selection aborts every otherwise valid missing posting',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-05',130_00,'Store A'),txn('2026-11-08',145_00,'Payment',{direction:'credit',kind:'payment'})])
  await stage(b,s);const rev=await b.adapter.revision()
  await assert.rejects(save(b,s,{type:'add',rows:[draft(1,'Store A'),draft(2,'Payment')],includeMatches:false}),/no longer safe/i)
  assert.equal(await b.balance('card'),0);assert.equal(await b.adapter.revision(),rev)
})
test('purchase amount correction is explicit and whole-import undo restores old amount even after clear',async()=>{
  const b=await cardBook(),original=await entry(b,450_00,'2026-11-08','Blue Kettle Cafe','13:12')
  const s=statement([txn('2026-11-08',540_00,'Blue Kettle Cafe',{time:'13:10'})]);await stage(b,s)
  assert.deepEqual(await results(b,s),['possible']);await save(b,s,{type:'correct',row:'row:1',entry:original});assert.equal(await b.balance('card'),-540_00)
  await act(b,s,{type:'clear',row:'row:1'})
  assert.equal((await b.ledger.statementUndo(s.id)).hasChanges,true)
  await assert.rejects(b.run({type:'statement-import-discard',day,importId:s.id}),/confirmed review/)
  await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),-450_00);await b.restorable()
  await b.run({type:'statement-import-discard',day,importId:s.id});await b.restorable()
})
test('opening move and subsequent import restore the original liability after undo',async()=>{
  const b=new Book();await b.account('bank','bank',100_000_00)
  await b.run({type:'account',day:'2026-12-21',account:{type:'account',id:'card',name:'Fictional card',kind:'card',balance:0,limit:50_000_00},opening:-500_00})
  const s=statement([txn('2026-11-12',500_00,'Book shop')]);await stage(b,s)
  assert.equal((await view(b,s)).report.opening?.days.length,1)
  await save(b,s,{type:'move-opening'})
  await save(b,s,{type:'add',rows:[draft(1,'Book shop')],includeMatches:false})
  assert.equal(await b.balance('card'),-500_00)
  await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),-500_00);await b.restorable()
})
test('older attached unlinked PDF reserves repeated source rows even when the journal has no entry',async()=>{
  const b=await cardBook(),old=statement([txn('2026-11-06',330_00,'Original shop')])
  await b.run({type:'statement',day,statement:{id:'older-attached',name:'November',card:'card',total:330_00,minimum:0,rounding:false,...cycle}})
  await stage(b,old);await act(b,old,{type:'attach-bill',bill:'older-attached'})
  const later=statement([txn('2026-11-06',330_00,'Original shop')],{printed:{previousBalance:330_00,totalDue:660_00}},dec)
  await stage(b,later);assert.deepEqual(await results(b,later),['needs-you'])
  await assert.rejects(save(b,later,{type:'add',rows:[draft(1,'Original shop')],includeMatches:false}),/safe/i)
  await assert.rejects(act(b,later,{type:'post',rows:[{row:'row:1'}],posting:{kind:'purchase',category:'other',day:'2026-11-06',time:'00:30',timeFilled:true,label:'Original shop'}}),/earlier statement/i)
  assert.equal(await b.balance('card'),0);assert.equal((await b.ledger.document<Statement>('older-attached'))?.total,330_00)
})
test('new PDF owns genuinely distinct late purchase; old source totals never change',async()=>{
  const b=await cardBook(),old=statement([txn('2026-11-06',330_00,'Original shop')])
  await stage(b,old);await save(b,old,{type:'add',rows:[draft(1,'Original shop')],includeMatches:false});await act(b,old,{type:'record-bill'})
  const bill=(await b.ledger.document<StatementReconciliation>(reviewId(old.id)))!.bill!.id
  const late=await entry(b,75_00,'2026-11-29','Late book shop','17:04'),next=statement([txn('2026-11-29',75_00,'Late book shop',{time:'17:00'})],{printed:{previousBalance:330_00,totalDue:405_00}},dec)
  await stage(b,next);assert.deepEqual(await results(b,next),['matched'])
  await save(b,next,{type:'add',rows:[],includeMatches:true});await act(b,next,{type:'record-bill'})
  assert.equal((await b.ledger.document<Statement>(bill))?.total,330_00);assert.equal((await view(b,next)).report.rows[0].movement?.entry,late);assert.equal((await view(b,next)).report.ledger?.previousSigned,-330_00);await b.restorable()
})
test('new HDFC eligible badge is ordinary purchase; legitimate EMI cannot be posted as purchase',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-05',150_00,'DENIM SHOP EMI ELIGIBLE'),txn('2026-11-06',1000_00,'EMI PRIN NBR 10001 2/3',{kind:'emi',time:'00:00'})])
  await stage(b,s);assert.deepEqual(await results(b,s),['missing','needs-you'])
  await assert.rejects(act(b,s,{type:'post',rows:[{row:'row:2'}],posting:{kind:'purchase',category:'other',day:'2026-11-06',time:'00:00',label:'Invalid purchase'}}),/classif|issuer|actual/i)
  await save(b,s,{type:'add',rows:[draft(1,'New clothes')],includeMatches:false});assert.equal(await b.balance('card'),-150_00)
})
test('confirmed HDFC source installment is dated exactly as printed and creates only remaining debt',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-13',4024_02,'EMI PRIN NBR 10001 4/6',{kind:'emi',time:'00:00'}),txn('2026-11-13',152_79,'EML INT NBR 10001 4/6',{kind:'fees',time:'00:00'})])
  await stage(b,s)
  await save(b,s,{type:'adopt',openingChecked:true,terms:{name:'Synthetic installment',booked:12223_58,months:6,first:4,rateBps:1500,fee:0,taxBps:1800},posting:{rows:[{row:'row:1',component:'principal'},{row:'row:2',component:'interest'}],time:'00:00'}})
  const p=(await b.ledger.list<Plan>('plan'))[0]
  assert.equal(await b.balance('card'),-4176_81);assert.equal((await b.ledger.document<Account>(p.emiAccount!))?.balance,-8199_56)
  assert.equal((await b.month('2026-11')).spend,152_79);assert.deepEqual(await results(b,s),['matched','matched']);await b.restorable()
  await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),0);assert.equal((await b.ledger.document<Account>(p.emiAccount!))?.balance,0);await b.restorable()
})
test('a new PDF can settle the earlier closing-day repayment even when it prints on the next morning; undo restores only settlement',async()=>{
  const b=await cardBook(),card=(await b.ledger.document<Account>('card'))!
  await b.run({type:'account',day:'2026-11-01',account:{...card,institution:'HDFC Bank',closingDayNextBill:true},opening:0})
  await entry(b,8000_00,'2026-11-06','Synthetic purchase','10:30')
  const repayment=await b.run(pay(8000_00,'2026-11-30',{label:'Manual repayment',time:'23:58'}))
  await b.run({type:'statement',day,statement:{id:'prior-bill',name:'November',card:'card',total:8000_00,minimum:0,rounding:false,...cycle}})
  const before=await b.bill('prior-bill')
  assert.equal(before.paid,0)
  const s=statement([txn('2026-12-01',8000_00,'PAYMENT RECEIVED',{direction:'credit',kind:'payment',time:'00:02'})],{printed:{previousBalance:8000_00,totalDue:0}},dec)
  await stage(b,s)
  const v=await items(b,s)
  assert.equal(v[0].entry?.id,repayment);assert.equal(v[0].status,'matched');assert.equal(v[0].settlement?.bill,'prior-bill')
  await save(b,s,{type:'add',rows:[],includeMatches:true})
  assert.equal((await b.bill('prior-bill')).paid,8000_00);assert.equal((await b.bill('prior-bill')).total,8000_00);assert.equal(await b.balance('card'),0)
  await save(b,s,{type:'undo'});assert.equal((await b.bill('prior-bill')).paid,0);assert.equal(await b.balance('card'),0);assert.equal(await b.ledger.entry(repayment).then(e=>e?.kind),'card-payment');await b.restorable()
})
test('a genuine explicit cashback is distinct from the older printed refund, even when the amount and timestamp coincide',async()=>{
  const b=await cardBook(),purchase=await entry(b,500_00,'2026-11-05','Original order','10:00')
  const refund=await b.run({type:'refund',day:'2026-11-06',time:'13:12',label:'Original order refund',purchase,account:'card',amount:80_00})
  const old=statement([txn('2026-11-05',500_00,'Original order',{time:'10:00'}),txn('2026-11-06',80_00,'Original order refund',{kind:'refund',direction:'credit',time:'13:12'})]);await stage(b,old)
  await save(b,old,{type:'add',rows:[],includeMatches:true});await act(b,old,{type:'record-bill'})
  const credit=await b.run({type:'cashback',day:'2026-11-06',time:'13:12',label:'Cashback',account:'card',amount:80_00})
  const n=statement([txn('2026-11-06',80_00,'Cashback',{kind:'cashback',direction:'credit',time:'13:12'})],{printed:{previousBalance:420_00,totalDue:340_00}},dec)
  await stage(b,n);assert.equal((await items(b,n))[0].entry?.id,credit)
  await assert.rejects(act(b,n,{type:'link',rows:[{row:'row:1'}],as:'refund',entry:refund}),/classification|issuer|used/i)
  await act(b,n,{type:'link',rows:[{row:'row:1'}],as:'cashback',entry:credit});assert.equal(await b.balance('card'),-340_00);await b.restorable()
})
test('printed HDFC ordinal cannot be redirected to another same-price installment',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-11-02','Fictional device','10:00')
  await b.run(emi('recorded-plan',purchase,12000_00,3,'2026-11-02'));await b.run({type:'emi-convert',day:'2026-11-04',plan:'recorded-plan'})
  const s=statement([txn('2026-11-20',4000_00,'EMI PRIN NBR 10011 2/3',{kind:'emi',time:'00:00'})]);await stage(b,s)
  const rev=await b.adapter.revision();await assert.rejects(act(b,s,{type:'post',rows:[{row:'row:1',component:'principal'}],posting:{kind:'emi',day:'2026-11-20',time:'00:00',label:'Wrong ordinal',plan:'recorded-plan',installment:'recorded-plan:2'}}),/number|total|identity/i)
  assert.equal(await b.adapter.revision(),rev);assert.equal(await b.balance('card'),0);assert.equal((await b.ledger.document<Plan>('recorded-plan'))!.installments.filter(x=>x.actual).length,0)
})
test('HDFC on first day: imported actual retains printed date rather than manual provisional prior-day convention',async()=>{
  const b=await cardBook(),card=(await b.ledger.document<Account>('card'))!
  await b.run({type:'account',day:'2026-11-01',account:{...card,institution:'HDFC Bank',cycleDay:1},opening:0})
  const purchase=await entry(b,12000_00,'2026-11-02','Fictional phone','10:00')
  await b.run(emi('first-day-plan',purchase,12000_00,1,'2026-11-02'));await b.run({type:'emi-convert',day:'2026-11-04',plan:'first-day-plan'})
  const first={start:'2026-11-02',close:'2026-12-01',due:'2026-12-19'},s=statement([txn('2026-12-01',12000_00,'EMI PRIN NBR 77888 1/1',{kind:'emi',time:'00:00'}),txn('2026-12-01',120_00,'EMI INT NBR 77888 1/1',{kind:'fees',time:'00:00'})],{period:{...first,statementDate:'2026-12-01'}},first)
  await stage(b,s)
  await act(b,s,{type:'post',rows:[{row:'row:1',component:'principal'},{row:'row:2',component:'interest'}],posting:{kind:'emi',day:'2026-12-01',time:'00:00',label:'Imported first day',plan:'first-day-plan',installment:'first-day-plan:0'}})
  const row=(await items(b,s))[0].entry
  assert.equal(row?.day,'2026-12-01');assert.equal((await b.month('2026-11'))?.spend,12000_00);assert.equal((await b.month('2026-12'))?.spend,120_00);await b.restorable()
})

test('the printed cycle end controls the provisional closing-day rule and the recorded snapshot freezes it',async()=>{
  const b=await cardBook(),dayOnClose='2026-11-30';await entry(b,333_00,dayOnClose,'Close day shop','12:45')
  const s=statement([txn(dayOnClose,333_00,'Close day shop',{time:'12:45'})],{period:{...cycle,statementDate:'2026-12-01'}})
  await stage(b,s);assert.deepEqual(await results(b,s),['matched']);await save(b,s,{type:'add',rows:[],includeMatches:true});await act(b,s,{type:'record-bill'})
  const review=(await b.ledger.document<StatementReconciliation>(reviewId(s.id)))!,bill=(await b.ledger.document<Statement>(review.bill!.id))!
  assert.equal(bill.closingDayNextBill,false);assert.equal(bill.total,333_00);assert.equal((await view(b,s)).report.status,'reconciled');await b.restorable()
})


test('unresolved candidate entries are not book-only and cannot be moved before the comparison is resolved',async()=>{
  const b=await cardBook(),near=await entry(b,540_00,'2026-11-08','Same shop','20:00'),other=await entry(b,75_00,'2026-11-09','Different shop','18:00')
  const s=statement([txn('2026-11-08',540_00,'Same shop',{time:'10:00'})]);await stage(b,s)
  const v=await view(b,s);assert.equal(v.validation?.items.find(x=>x.row==='row:1')?.status,'possible');assert.equal(v.validation?.items.find(x=>x.row==='row:1')?.entry?.id,near)
  assert.deepEqual(v.validation?.items.filter(x=>x.status==='book-only').map(x=>x.entry?.id),[other]);const revision=await b.adapter.revision(),balance=await b.balance('card'),closing=v.report.ledger?.closingSigned
  await assert.rejects(save(b,s,{type:'move-next',entry:near}),/unresolved statement-row candidate/)
  assert.equal(await b.adapter.revision(),revision);assert.equal(await b.balance('card'),balance);assert.equal((await view(b,s)).report.ledger?.closingSigned,closing)
  await act(b,s,{type:'link',rows:[{row:'row:1'}],entry:near,as:'purchase'});assert.equal((await items(b,s))[0].status,'matched');await b.restorable()
})

test('cash advances stay in manual review while ordinary missing rows can be saved atomically',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-07',1000_00,'CASH ADVANCE ATM'),txn('2026-11-08',550_00,'Actual grocer')]);await stage(b,s)
  assert.deepEqual(await results(b,s),['needs-you','missing']);assert.equal((await items(b,s))[0].autoKind,undefined)
  const rev=await b.adapter.revision();await assert.rejects(save(b,s,{type:'add',includeMatches:false,rows:[draft(1,'ATM')]}),/no longer safe/)
  await assert.rejects(act(b,s,{type:'post',rows:[{row:'row:1'}],posting:{kind:'purchase',day:'2026-11-07',time:'00:30',label:'ATM',category:'other'}}),/classification/)
  assert.equal(await b.adapter.revision(),rev);assert.equal(await b.balance('card'),0)
  await save(b,s,{type:'add',includeMatches:false,rows:[draft(2,'Actual grocer')]});assert.equal(await b.balance('card'),-550_00);assert.deepEqual(await results(b,s),['needs-you','matched']);await b.restorable()
})


test('a verified conversion credit cannot choose another loan’s first installment',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-11-03','Nova Electronics','11:30')
  const s=statement([txn('2026-11-05',12000_00,'EMI CONVERSION NBR 90113',{direction:'credit',kind:'refund'}),
    txn('2026-11-25',4000_00,'EMI PRIN NBR 90113 1/3',{kind:'emi',time:'00:00'}),txn('2026-11-25',4000_00,'EMI PRIN NBR 90114 1/3',{kind:'emi',time:'00:00'})]);await stage(b,s)
  const original=(await b.ledger.entry(purchase))!
  assert.deepEqual(conversionFirstOptions(s,s.data.rows[0],original).map(x=>x.row.id),['row:2'])
  const terms={name:'Nova loan',booked:12000_00,months:3,first:1,rateBps:0,fee:0,taxBps:1800},rev=await b.adapter.revision()
  await assert.rejects(save(b,s,{type:'convert',row:'row:1',purchase,terms,time:'00:30',timeFilled:true,posting:{rows:[{row:'row:3',component:'principal'}],time:'00:00'}}),/selected first installment/)
  assert.equal(await b.adapter.revision(),rev);assert.equal(await b.balance('card'),-12000_00);assert.equal((await b.ledger.list<Plan>('plan')).length,0)
  await save(b,s,{type:'convert',row:'row:1',purchase,terms,time:'00:30',timeFilled:true,posting:{rows:[{row:'row:2',component:'principal'}],time:'00:00'}})
  assert.equal((await b.ledger.list<Plan>('plan'))[0].issuerLoan,'90113');assert.equal(await b.balance('card'),-4000_00);await b.restorable()
})

test('a unique Slice no-count first installment remains bound after convert-only and cannot be adopted twice',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-11-03','Nova Electronics','11:30')
  const s=statement([txn('2026-11-03',12000_00,'Nova Electronics',{bucket:'spends'}),txn('2026-11-05',12000_00,'REFUND NOVA ELECTRONICS',{direction:'credit',kind:'other-credit',bucket:'combinedCredits'}),txn('2026-11-25',4000_00,'EMI: NOVA ELECTRONICS',{kind:'emi',bucket:'emi',time:'00:00'})],{issuer:'slice',printed:{spends:12000_00,combinedCredits:12000_00,cashback:0,emi:4000_00,interest:0,surcharge:0,totalDue:4000_00}})
  await stage(b,s);await save(b,s,{type:'add',rows:[],includeMatches:true})
  const options=conversionFirstOptions(s,s.data.rows[1],(await b.ledger.entry(purchase))!);assert.deepEqual(options.map(x=>x.row.id),['row:3'])
  const terms={name:'Nova loan',booked:12000_00,months:3,first:1,rateBps:0,fee:0,taxBps:1800}
  await save(b,s,{type:'convert',row:'row:2',purchase,terms,time:'00:30',timeFilled:true})
  const plan=(await b.ledger.list<Plan>('plan'))[0];assert.equal(plan.installments[0].due,'2026-11-25');assert.equal(plan.issuerLoan,'NOVA ELECTRONICS')
  assert.equal(installmentChoices(s,s.data.rows[2],[plan])[0].plan.id,plan.id)
  const rev=await b.adapter.revision();await assert.rejects(save(b,s,{type:'adopt',openingChecked:true,terms,posting:{rows:[{row:'row:3'}],time:'00:00',components:{principal:4000_00,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0}}}),/matching issuer plan/)
  assert.equal(await b.adapter.revision(),rev);assert.equal((await b.ledger.list<Plan>('plan')).length,1)
  await act(b,s,{type:'post',rows:[{row:'row:3'}],posting:{kind:'emi',day:'2026-11-25',time:'00:00',label:'Nova installment',plan:plan.id,installment:plan.installments[0].id,components:{principal:4000_00,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0}}})
  assert.equal(await b.balance('card'),-4000_00);assert.equal((await b.ledger.document<Account>(plan.emiAccount!))?.balance,-8000_00);await b.restorable()
})

test('an incomplete prior PDF does not prove a transaction’s omission or permit a later bill to move it',async()=>{
  const b=await cardBook(),existing=await entry(b,120_00,'2026-11-05','Known shop','10:00'),hidden=await entry(b,500_00,'2026-11-06','Another shop','12:00')
  await b.run({type:'statement',day,statement:{id:'incomplete-nov',name:'Incomplete November',card:'card',total:620_00,minimum:0,rounding:false,...cycle}})
  const old=statement([txn('2026-11-05',120_00,'Known shop',{time:'10:00'})],{pages:['text','unreadable'],issues:[{code:'unreadable-page',page:2}],printed:{totalDebits:620_00,totalDue:620_00}})
  await stage(b,old);await act(b,old,{type:'link',rows:[{row:'row:1'}],entry:existing,as:'purchase'});await act(b,old,{type:'attach-bill',bill:'incomplete-nov'})
  const bill=(await b.ledger.document<Statement>('incomplete-nov'))!,proof=await statementBillProof(b.ledger,bill),next=statement([txn('2026-11-06',500_00,'Another shop',{time:'12:00'})],{printed:{previousBalance:620_00,totalDue:1120_00}},dec)
  await stage(b,next);assert.deepEqual(await results(b,next),['needs-you']);const before=await b.adapter.revision()
  await assert.rejects(act(b,next,{type:'link',rows:[{row:'row:1'}],entry:hidden,as:'purchase'}),/older statement PDF has incomplete/)
  assert.equal(await b.adapter.revision(),before);assert.deepEqual(await statementBillProof(b.ledger,bill),proof);assert.equal((await b.ledger.document<Statement>(bill.id))?.total,620_00);await b.restorable()
})

test('a delayed November HDFC GST line cannot be bound to an October interest charge by amount alone',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-10-01','Device','11:30')
  await b.run(emi('old-installment',purchase,12000_00,3,'2026-10-01'));await b.run({type:'emi-convert',day:'2026-10-05',plan:'old-installment'})
  await b.run({type:'emi-bill',day:'2026-10-30',plan:'old-installment',installment:'old-installment:0',actual:{day:'2026-10-30',principal:4000_00,interest:202_47,interestGst:0,fee:0,feeGst:0,adjustment:0}})
  const late=statement([txn('2026-11-30',36_44,'GST ON EMI INTEREST',{kind:'fees',time:'00:00',postedDay:'2026-12-01'})],{},dec);await stage(b,late)
  assert.deepEqual((await readStatementTaxChoices(b.ledger,late,late.data.rows[0])).choices,[]);const rev=await b.adapter.revision()
  await assert.rejects(act(b,late,{type:'post',rows:[{row:'row:1'}],posting:{kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'November interest tax',plan:'old-installment',installment:'old-installment:0'}}),/does not prove this earlier interest/)
  assert.equal(await b.adapter.revision(),rev);assert.equal((await b.ledger.document<Plan>('old-installment'))?.installments[0].actual?.laterTax,undefined);await b.restorable()
})


// Retained pre-loss matrix: these use the current session API and synthetic
// evidence. None relies on the old unavailable implementation or output logs.
test('two indistinguishable source rows and two eligible same-shop entries pair one-to-one without missing rows',async()=>{
  const b=await cardBook(),a=await entry(b,125_00,'2026-11-11','Cedar shop','10:00'),c=await entry(b,125_00,'2026-11-11','Cedar shop','20:00')
  const s=statement([txn('2026-11-11',125_00,'Cedar shop'),txn('2026-11-11',125_00,'Cedar shop')]);await stage(b,s)
  assert.deepEqual(await results(b,s),['matched','matched']);assert.deepEqual(new Set((await items(b,s)).map(x=>x.entry?.id)),new Set([a,c]))
  await save(b,s,{type:'add',rows:[],includeMatches:true});assert.equal((await view(b,s)).report.matched.movements,2);assert.equal(await b.balance('card'),-250_00);await b.restorable()
})

test('a prior staged source or cleared link reserves source identity independently of the journal alias and recorded bill',async()=>{
  for(const clear of [false,true]){
    const b=await cardBook(),id=await entry(b,420_00,'2026-11-09','My private category label','12:00'),old=statement([txn('2026-11-09',420_00,'SAMPLESHOP',{time:'12:00'})]);await stage(b,old)
    if(clear){await act(b,old,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:id});await act(b,old,{type:'clear',row:'row:1'})}
    const later=statement([txn('2026-11-09',420_00,'SAMPLESHOP',{time:'12:00'})],{},dec);await stage(b,later)
    assert.deepEqual(await results(b,later),['needs-you']);const revision=await b.adapter.revision()
    await assert.rejects(act(b,later,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:id}),/earlier statement/)
    await assert.rejects(save(b,later,{type:'add',rows:[draft(1,'Sample shop','12:00')],includeMatches:false}),/safe/)
    assert.equal(await b.balance('card'),-420_00);assert.equal(await b.adapter.revision(),revision);await b.restorable()
  }
})

test('one OCR glyph difference is not new identity in an older unlinked PDF, and every write path stays protected',async()=>{
  const b=await cardBook(),id=await entry(b,500_00,'2026-11-06','My alias','10:00'),old=statement([txn('2026-11-06',500_00,'SAMPLESHOP',{time:'10:00'})],{pages:['ocr']});await stage(b,old)
  await b.run({type:'statement',day,statement:{id:'old-ocr',name:'OCR November',card:'card',total:500_00,minimum:0,rounding:false,...cycle}});await act(b,old,{type:'attach-bill',bill:'old-ocr'})
  const later=statement([txn('2026-11-06',500_00,'SAMPLESH0P',{time:'10:00'})],{},dec);await stage(b,later);assert.deepEqual(await results(b,later),['needs-you'])
  await assert.rejects(act(b,later,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:id}),/earlier statement/)
  await assert.rejects(act(b,later,{type:'post',rows:[{row:'row:1'}],posting:{kind:'purchase',day:'2026-11-06',time:'10:00',category:'other',label:'Same shop OCR'}}),/earlier statement/)
  assert.equal(await b.balance('card'),-500_00);await b.restorable()
})

test('trusted distinctly named same-day prior purchase does not reserve a different equal-price ledger entry',async()=>{
  const b=await cardBook(),cedar=await entry(b,500_00,'2026-11-10','Cedar Books'),old=statement([txn('2026-11-10',500_00,'Cedar Books')]);await stage(b,old)
  await act(b,old,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:cedar});await act(b,old,{type:'record-bill'})
  const bill=(await b.ledger.document<Statement>((await view(b,old)).review!.bill!.id))!,birch=await entry(b,500_00,'2026-11-10','Birch Hotel'),next=statement([txn('2026-11-10',500_00,'Birch Hotel')],{printed:{previousBalance:500_00,totalDue:1000_00}},dec);await stage(b,next)
  assert.deepEqual(await results(b,next),['matched']);assert.equal((await items(b,next))[0].entry?.id,birch);await save(b,next,{type:'add',rows:[],includeMatches:true});await act(b,next,{type:'record-bill'})
  assert.equal((await b.ledger.document<Statement>(bill.id))?.total,500_00);assert.equal((await statementBillProof(b.ledger,bill)).closing,-500_00);assert.equal(await b.balance('card'),-1000_00);await b.restorable()
})

test('a detached source-created bill retains user-confirmed missing dates and true printed provenance',async()=>{
  const b=await cardBook(),old=statement([txn('2026-11-06',330_00,'Original shop',{time:'11:10'})],{period:{start:cycle.start,close:cycle.close}});await stage(b,old)
  assert.equal((await view(b,old)).review,undefined);await act(b,old,{type:'cycle',cycle});await save(b,old,{type:'add',rows:[draft(1,'Original shop','11:10')],includeMatches:false});await act(b,old,{type:'record-bill'})
  const originalBill=(await b.ledger.document<Statement>((await view(b,old)).review!.bill!.id))!;await act(b,old,{type:'detach-bill'});assert.equal((await view(b,old)).review!.bill,undefined);assert.equal(originalBill.due,cycle.due);await b.restorable()
  const late=await entry(b,75_00,'2026-11-29','Late hotel','17:04'),next=statement([txn('2026-11-29',75_00,'Late hotel',{time:'17:00'})],{printed:{previousBalance:330_00,totalDue:405_00}},dec);await stage(b,next)
  assert.equal((await items(b,next))[0].entry?.id,late);await save(b,next,{type:'add',rows:[],includeMatches:true});await act(b,next,{type:'record-bill'})
  assert.equal((await view(b,next)).report.status,'reconciled');assert.equal((await b.ledger.document<Statement>(originalBill.id))?.total,330_00);assert.equal((await statementBillProof(b.ledger,originalBill)).closing,-330_00);await b.restorable()
})

test('amount correction blocks linked refund/cashback and native EMI rows even when merchant and amount are close',async()=>{
  for(const benefit of ['refund','cashback'] as const){
    const b=await cardBook(),purchase=await entry(b,450_00,'2026-11-08','Blue Kettle','13:12');await b.run({type:benefit,account:'card',purchase,amount:20_00,day:'2026-11-12',label:'Linked benefit'})
    const s=statement([txn('2026-11-08',540_00,'Blue Kettle',{time:'13:10'})]);await stage(b,s);const revision=await b.adapter.revision(),balance=await b.balance('card')
    await assert.rejects(save(b,s,{type:'correct',row:'row:1',entry:purchase}),/uncoupled card purchase/);assert.equal(await b.adapter.revision(),revision);assert.equal(await b.balance('card'),balance);await b.restorable()
  }
  const b=await cardBook(),purchase=await entry(b,3900_00,'2026-11-08','Nova Electronics','13:12'),s=statement([txn('2026-11-08',4000_00,'Nova Electronics 2/3',{kind:'emi',bucket:'emi'})],{issuer:'scapia'});await stage(b,s)
  await assert.rejects(save(b,s,{type:'correct',row:'row:1',entry:purchase}),/uncoupled card purchase/);await assert.rejects(act(b,s,{type:'link',rows:[{row:'row:1'}],entry:purchase,as:'purchase'}),/classification/);assert.equal(await b.balance('card'),-3900_00);await b.restorable()
})

test('same-type refund aliases and ambiguous credits overlap; definite different benefit/payment types do not',()=>{
  const x=statement([txn('2026-11-12',80_00,'Violet Books refund',{kind:'refund',direction:'credit',time:'14:22'})])
  for(const [kind,narration] of [['refund','Violet Books REFUNDED'],['other-credit','Other credit'],['other-credit','EMI conversion credit']] as const){const y=statement([txn('2026-11-12',80_00,narration,{kind,direction:'credit',time:'14:22'})]);assert.equal(sourceIdentityOverlap(x,x.data.rows[0],y,y.data.rows[0]),true);assert.equal(sourceIdentityOverlap(y,y.data.rows[0],x,x.data.rows[0]),true)}
  for(const [kind,narration] of [['cashback','Promotional cashback'],['payment','UPI payment received'],['other-credit','Reward points redemption']] as const){const y=statement([txn('2026-11-12',80_00,narration,{kind,direction:'credit',time:'14:22'})]);assert.equal(sourceIdentityOverlap(x,x.data.rows[0],y,y.data.rows[0]),false);assert.equal(sourceIdentityOverlap(y,y.data.rows[0],x,x.data.rows[0]),false)}
})


const combined4000={principal:4000_00,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0}
const native=(d:string,description:string,period=cycle,pages:ParsedStatement['pages']=['text'])=>statement([txn(d,4000_00,description,{kind:'emi',bucket:'emi',time:'00:00'})],{issuer:'scapia',pages,printed:{cashWithdrawal:0,feesAndInterest:0}},period)
const termsAt=(first:number,booked:number,name='User selected label')=>({name,booked,months:3,first,rateBps:0,fee:0,taxBps:1800})
const adoptNative=(b:Book,s:StatementImport,first:number,booked:number,name?:string)=>save(b,s,{type:'adopt',openingChecked:true,terms:termsAt(first,booked,name),posting:{rows:[{row:'row:1'}],time:'00:00',components:combined4000}})

test('Scapia ordinal-independent loan identity blocks readoption and older already booked principal backfill',async()=>{
  const b=await cardBook(),first=native('2026-11-12','Nova Electronics 2/3');await stage(b,first);await adoptNative(b,first,2,8000_00)
  const p=(await b.ledger.list<Plan>('plan'))[0];assert.equal(p.adopted?.first,2);assert.equal((await b.ledger.document<Account>(p.emiAccount!))?.balance,-4000_00)
  const later=native('2026-12-12','Nova Electronics 3/3',dec);await stage(b,later);const rev=await b.adapter.revision();await assert.rejects(adoptNative(b,later,3,4000_00,'Different user label'),/matching issuer plan/);assert.equal(await b.adapter.revision(),rev)
  await act(b,later,{type:'post',rows:[{row:'row:1'}],posting:{kind:'emi',day:'2026-12-12',time:'00:00',label:'Last installment',plan:p.id,installment:p.installments[1].id,components:combined4000}})
  assert.equal((await b.ledger.list<Plan>('plan')).length,1);assert.equal((await b.ledger.document<Account>(p.emiAccount!))?.balance,0);await b.restorable()
  const reverse=await cardBook(),last=native('2026-12-12','New loan 3/3',dec);await stage(reverse,last);await adoptNative(reverse,last,3,4000_00)
  const prior=native('2026-11-12','New loan 2/3');await stage(reverse,prior);await assert.rejects(adoptNative(reverse,prior,2,8000_00,'Older source edited name'),/matching issuer plan/);assert.equal((await reverse.ledger.list<Plan>('plan')).length,1);await reverse.restorable()
})

test('previous manual issuer link retains its verified loan identity after Clear; an OCR name variation cannot reopen debt',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-10-05','Purchase'),plan='manual-plan'
  await b.run(emi(plan,purchase,12000_00,3,'2026-10-05'));await b.run({type:'emi-convert',plan,day:'2026-10-06'});const actual=await b.run({type:'emi-bill',plan,installment:plan+':0',day:'2026-11-12',actual:{day:'2026-11-12',...combined4000}})
  const first=native('2026-11-12','Nova Electronics 1/3');await stage(b,first);await act(b,first,{type:'link',rows:[{row:'row:1'}],as:'emi',entry:actual});await act(b,first,{type:'clear',row:'row:1'})
  const late=native('2026-12-12','N0va Electronics 2/3',dec,['ocr']);await stage(b,late);await assert.rejects(adoptNative(b,late,2,8000_00,'Totally different label'),/matching issuer plan/)
  assert.equal((await b.ledger.list<Plan>('plan')).length,1);assert.equal((await b.ledger.document<Plan>(plan))?.issuerLoan,undefined,'binding evidence does not rewrite the manual plan name or metadata');await b.restorable()
})

test('independent explicit HDFC loan references are distinct even for equal installments',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-12',5000_00,'EMI PRIN NBR 10001 1/2',{kind:'emi',time:'00:00'}),txn('2026-11-12',5000_00,'EMI PRIN NBR 10002 1/2',{kind:'emi',time:'00:00'})]);await stage(b,s)
  for(const n of [1,2])await save(b,s,{type:'adopt',openingChecked:true,terms:{name:'Same merchant',booked:10000_00,months:2,first:1,rateBps:0,fee:0,taxBps:1800},posting:{rows:[{row:'row:'+n,component:'principal'}],time:'00:00'}})
  assert.deepEqual(new Set((await b.ledger.list<Plan>('plan')).map(p=>p.issuerLoan)),new Set(['10001','10002']));assert.equal(await b.balance('card'),-10000_00);await b.restorable()
})

test('an invented reference or label cannot create a second unknown-name Slice loan',async()=>{
  const b=await cardBook(),slice=(d:string,period=cycle)=>statement([txn(d,4000_00,'EMI',{kind:'emi',bucket:'emi',time:'00:00'})],{issuer:'slice',printed:{spends:0,combinedCredits:0,cashback:0,emi:4000_00,interest:0,surcharge:0,totalDue:4000_00}},period)
  const first=slice('2026-11-12');await stage(b,first);await assert.rejects(save(b,first,{type:'adopt',openingChecked:true,terms:{...termsAt(2,8000_00),reference:'Invented 0123'},posting:{rows:[{row:'row:1'}],time:'00:00',components:combined4000}}),/printed issuer identity/)
  await adoptNative(b,first,2,8000_00,'Unnumbered loan');const next=slice('2026-12-12',dec);await stage(b,next);await assert.rejects(adoptNative(b,next,3,4000_00,'Another name'),/matching issuer plan/);assert.equal((await b.ledger.list<Plan>('plan')).length,1);await b.restorable()
})


test('bulk never duplicates an existing EMI fee, but a proven separate annual fee can still be added',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-11-01','Device');await b.run(emi('fee-plan',purchase,12000_00,3,'2026-11-01'));await b.run({type:'emi-convert',plan:'fee-plan',day:'2026-11-02'})
  await b.run({type:'emi-bill',plan:'fee-plan',installment:'fee-plan:0',day:'2026-11-12',actual:{day:'2026-11-12',...combined4000,fee:120_00}})
  const s=statement([txn('2026-11-12',120_00,'PROCESSING FEE',{kind:'fees'}),txn('2026-11-12',120_00,'ANNUAL CARD FEE',{kind:'fees'})]);await stage(b,s)
  assert.deepEqual(await results(b,s),['needs-you','missing']);await assert.rejects(save(b,s,{type:'add',rows:[draft(1,'Process fee')],includeMatches:false}),/safe/)
  await assert.rejects(act(b,s,{type:'post',rows:[{row:'row:1'}],posting:{kind:'fees',day:'2026-11-12',time:'00:30',label:'Process fee'}}),/EMI may already include/)
  await save(b,s,{type:'add',rows:[draft(2,'Annual card fee')],includeMatches:false});assert.equal(await b.balance('card'),-4240_00);await b.restorable()
})

test('delayed GST unlinked fallback never duplicates included interest tax, but genuine pre-book tax is an expense once',async()=>{
  const b=await cardBook(),purchase=await entry(b,12000_00,'2026-11-01','Device');await b.run(emi('tax-plan',purchase,12000_00,3,'2026-11-01'));await b.run({type:'emi-convert',plan:'tax-plan',day:'2026-11-02'})
  await b.run({type:'emi-bill',plan:'tax-plan',installment:'tax-plan:0',day:'2026-11-30',actual:{day:'2026-11-30',...combined4000,interest:202_47,interestGst:36_44}})
  const tax=()=>statement([txn('2026-11-30',36_44,'IGST - VR1234 - RATE 18.0',{kind:'fees',time:'00:00',postedDay:'2026-12-01'})],{},dec)
  const s=tax();await stage(b,s);const checked=await readStatementTaxChoices(b.ledger,s,s.data.rows[0]);assert.equal(checked.duplicate,true);const rev=await b.adapter.revision()
  await assert.rejects(act(b,s,{type:'post',rows:[{row:'row:1'}],posting:{kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'Tax only'}}),/already (?:be )?included/);assert.equal(await b.adapter.revision(),rev);await b.restorable()
  const fresh=await cardBook(),prior=tax();await stage(fresh,prior);assert.equal((await readStatementTaxChoices(fresh.ledger,prior,prior.data.rows[0])).duplicate,false)
  await act(fresh,prior,{type:'post',rows:[{row:'row:1'}],posting:{kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'Prior-book interest tax'}});await act(fresh,prior,{type:'record-bill'})
  assert.equal((await fresh.month('2026-11')).spend,36_44);assert.equal((await fresh.month('2026-12'))?.spend??0,0);assert.equal(await fresh.balance('card'),-36_44);await fresh.restorable()
})


test('post an issuer actual, Clear, relink the same actual, and whole Undo retains valid historical proof after the plan is removed',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-12',4000_00,'EMI PRIN NBR 58721 2/3',{kind:'emi',time:'00:00'})]);await stage(b,s)
  const refs=[{row:'row:1',component:'principal' as const}];await save(b,s,{type:'adopt',openingChecked:true,terms:termsAt(2,8000_00),posting:{rows:refs,time:'00:00'}})
  const actual=(await view(b,s)).report.rows[0].movement!.entry;await act(b,s,{type:'clear',row:'row:1'});await act(b,s,{type:'link',rows:refs,entry:actual,as:'emi'});await b.restorable()
  await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),0);assert.ok((await b.ledger.entry(actual))?.voided);await b.restorable()
})

test('Undo warns about a tags-only edit without counting the unchanged sibling entry as edited',async()=>{
  const b=await cardBook(),s=statement([txn('2026-11-05',500_00,'Fictional jacket'),txn('2026-11-06',90_00,'Fictional notebook')]);await stage(b,s);await save(b,s,{type:'add',rows:[draft(1,'Fictional jacket'),draft(2,'Fictional notebook')],includeMatches:false})
  const [jacket,notebook]=(await view(b,s)).report.rows.map(r=>r.movement!.entry);assert.equal((await b.ledger.statementUndo(s.id)).edited,0)
  await b.run({type:'amend',entry:notebook,day,label:'Fictional notebook',merchant:'Fictional notebook',time:'00:30',timeFilled:true,tags:[]});assert.equal((await b.ledger.statementUndo(s.id)).edited,0)
  await b.run({type:'amend',entry:jacket,day,label:'Fictional jacket',merchant:'Fictional jacket',time:'00:30',timeFilled:true,tags:['winter-wardrobe']});const v=await b.ledger.statementUndo(s.id)
  assert.equal(v.edited,1);assert.equal(v.entries.length,2);assert.deepEqual(v.blocked,[]);await b.restorable();await save(b,s,{type:'undo'});assert.equal(await b.balance('card'),0);await b.restorable()
})


test('deleting an absolute adjustment preserves audit but retires the check; an exact restore reactivates it and a zero-delta check stays active',async()=>{
  const b=await cardBook(),check=await b.run({type:'reconcile',day:'2026-12-20',account:'card',reported:-120_00,label:'Verified balance'}),s=statement([txn('2026-11-09',50_00,'Earlier shop')]);await stage(b,s)
  assert.deepEqual(await results(b,s),['needs-you']);await b.run({type:'delete',day,entry:check});assert.deepEqual(await results(b,s),['missing'])
  const restored=await b.run({type:'restore',day,entry:check});assert.deepEqual(await results(b,s),['needs-you']);await assert.rejects(save(b,s,{type:'add',rows:[draft(1,'Earlier shop')],includeMatches:false}),/safe/)
  await b.run({type:'delete',day,entry:restored+':restored'});assert.deepEqual(await results(b,s),['missing']);await save(b,s,{type:'add',rows:[draft(1,'Earlier shop')],includeMatches:false});assert.equal(await b.balance('card'),-50_00);await b.restorable()
  const fresh=await cardBook(),zero=statement([txn('2026-11-09',50_00,'Earlier shop')]);await fresh.run({type:'reconcile',day:'2026-12-20',account:'card',reported:0,label:'Zero-delta verification'});await stage(fresh,zero)
  assert.deepEqual(await results(fresh,zero),['needs-you']);await assert.rejects(save(fresh,zero,{type:'add',rows:[draft(1,'Earlier shop')],includeMatches:false}),/safe/);assert.equal(await fresh.balance('card'),0);await fresh.restorable()
})
