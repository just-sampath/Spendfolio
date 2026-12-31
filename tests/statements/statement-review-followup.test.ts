import assert from 'node:assert/strict'
import {beforeEach,test} from 'node:test'
import {IDBFactory} from 'fake-indexeddb'
import {canonical} from '../../src/domain/core/math'
import 'fake-indexeddb/auto'
import type {Account,Command,Plan,Statement} from '../../src/domain/core/model'
import type {StatementImport,StatementImportRow} from '../../src/domain/statements/statement-import'
import {statementImportId} from '../../src/domain/statements/statement-import'
import {canDiscardStatementReview,isReviewLink,reviewId} from '../../src/domain/statements/statement-reconciliation'
import type {ReviewAction,ReviewCycle,StatementReconciliation} from '../../src/domain/statements/statement-reconciliation'
import {statementBillProof} from '../../src/domain/statements/statement-reconciliation-work'
import type {StatementSessionAction} from '../../src/domain/statements/statement-session'
import {conversionCandidates,installmentEvidence,readConversionCandidates} from '../../src/domain/statements/statement-emi'
import {autoPostingKind,defaultStatementPreferences} from '../../src/domain/statements/statement-validation'
import {Ledger} from '../../src/data/core/repository'
import {createVault,restoreVault} from '../../src/data/core/vault'
import {cardBook,emi,pay,posting,spend} from '../support/book'

beforeEach(()=>Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true}))

const day='2026-12-24',nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec:ReviewCycle={start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'}
let n=384327
const line=(amount:number,at:string,description:string,more:Partial<StatementImportRow>={}):Omit<StatementImportRow,'id'>=>({
  day:at,amount,description,kind:'purchase',direction:'charge',bucket:'transactions',page:1,time:'11:02',...more,
})
function source(rows:ReturnType<typeof line>[],cycle=nov,previousBalance=0,issuer:StatementImport['data']['issuer']='hdfc'):StatementImport{
  const sourceHash=(++n).toString(16).padStart(64,'0')
  const debit=rows.filter(x=>x.direction==='charge').reduce((total,x)=>total+x.amount,0),credit=rows.filter(x=>x.direction==='credit').reduce((total,x)=>total+x.amount,0)
  return {type:'statement-import',card:'card',id:statementImportId(sourceHash),sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer,currency:'INR',period:{...cycle,statementDate:issuer==='hdfc'?cycle.close:cycle.due},pages:['text'],issues:[],
    rows:rows.map((x,i)=>({...x,id:'row:'+(i+1)})),printed:{previousBalance,totalDebits:debit,totalCredits:credit,totalDue:previousBalance+debit-credit,minimumDue:0,financeCharges:0},
  }}
}
const run=(l:Ledger,cmd:Record<string,unknown>)=>l.command({id:'followup-'+ ++n,day,label:'Synthetic statement review regression',...cmd} as Command)
const stage=(l:Ledger,s:StatementImport)=>run(l,{type:'statement-import',staged:s})
const change=async(l:Ledger,s:StatementImport,action:StatementSessionAction)=>run(l,{type:'statement-session',importId:s.id,expectedRevision:await l.adapter.revision(),action})
const review=(l:Ledger,s:StatementImport,action:ReviewAction)=>change(l,s,{type:'review',action})
const link=(l:Ledger,s:StatementImport,id:string,as:'payment'|'purchase')=>review(l,s,{type:'link',entry:id,as,rows:[{row:'row:1'}]})
const bulk=(l:Ledger,s:StatementImport)=>change(l,s,{type:'add',includeMatches:true,rows:[]})
const bill=(l:Ledger,id:string,closingDayNextBill:boolean,total=1000_00)=>run(l,{type:'statement',statement:{...nov,id,name:id,card:'card',total,minimum:0,rounding:false,closingDayNextBill}})
const withBalance=(l:Ledger,id:string)=>(l.document<Account>(id)).then(x=>x!.balance)
const post=(l:Ledger,amount:number,at:string,label:string,more:Record<string,unknown>={})=>run(l,spend(amount,{day:at,label,time:'11:02',...more}))
const oldShop=line(1000_00,'2026-11-10','Fictional original merchant')
const lateShop=line(250_00,'2026-11-29','Fictional late merchant',{postedDay:'2026-12-01'})
const repayment=(amount=500_00,at=nov.close,time='23:55')=>line(amount,at,'PAYMENT RECEIVED',{kind:'payment',direction:'credit',time,postedDay:dec.start})

for(const action of ['clear','direct-clear','undo','undo-recorded'] as const)test('confirmed omission: '+action+' safely releases only a later source’s late-purchase placement',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  await post(l,oldShop.amount,oldShop.day,oldShop.description)
  const earlier=source([oldShop]);await stage(l,earlier);await bulk(l,earlier);await review(l,earlier,{type:'record-bill'})
  const oldId=(await l.document<StatementReconciliation>(reviewId(earlier.id)))!.bill!.id
  const late=await post(l,lateShop.amount,lateShop.day,lateShop.description)
  const old=await b.bill(oldId),before=await statementBillProof(l,old)
  assert.equal(before.closing,-1250_00);assert.ok(before.rows.some(e=>e.entry===late))
  const later=source([lateShop],dec,1000_00);await stage(l,later);await link(l,later,late,'purchase')
  assert.equal((await statementBillProof(l,old)).closing,-1000_00)
  if(action==='undo-recorded')await review(l,later,{type:'record-bill'})
  await b.restorable()
  if(action==='direct-clear')await l.confirmStatement({type:'statement-review',id:'direct-clear-'+ ++n,day,label:'Clear synthetic late link',importId:later.id,expectedRevision:await l.adapter.revision(),action:{type:'clear',row:'row:1'}})
  else if(action==='clear')await review(l,later,{type:'clear',row:'row:1'})
  else await change(l,later,{type:'undo'})
  assert.deepEqual(await statementBillProof(l,await b.bill(oldId)),before)
  assert.equal((await b.bill(oldId)).total,1000_00);assert.equal(await b.balance('card'),-1250_00)
  assert.equal((await l.entry(late))?.voided,undefined);await b.restorable()
})

test('close-day settlement on a current-format Scapia vault can Clear and Undo, then export and restore',async()=>{
  const phrase='fictional book for the current format only',a=await createVault(phrase)
  let opened=a
  try{
    const l=new Ledger(a)
    for(const [id,kind,opening] of [['bank','bank',2000_00],['card','card',0]] as const)
      await run(l,{type:'account',day:'2026-01-01',account:{type:'account',id,name:id,kind,balance:0,...(kind==='card'?{limit:5000_00}:{} )},opening})
    await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
    await post(l,oldShop.amount,oldShop.day,oldShop.description)
    await bill(l,'nov-scapia',false)
    const payment=await run(l,pay(500_00,nov.close,{beforeClose:true,time:'23:55',label:'PAYMENT RECEIVED'}))
    const old=(await l.document<Statement>('nov-scapia'))!,preProof=await statementBillProof(l,old),preEntry=await l.entry(payment)
    assert.equal(old.paid,0)
    const later=source([repayment()],dec,1000_00,'scapia')
    await stage(l,later);await link(l,later,payment,'payment')
    assert.equal((await l.document<Statement>(old.id))?.paid,500_00)
    await review(l,later,{type:'clear',row:'row:1'})
    // Clear removes only the row association; whole Undo restores settlement.
    assert.equal((await l.document<Statement>(old.id))?.paid,500_00)
    opened=await restoreVault(await a.backup(),phrase,true)
    const fresh=new Ledger(opened)
    await change(fresh,later,{type:'undo'})
    assert.deepEqual(await fresh.document<Statement>(old.id),old)
    assert.deepEqual(await fresh.entry(payment),preEntry)
    assert.deepEqual(await statementBillProof(fresh,old),preProof)
    assert.equal(await withBalance(fresh,'card'),-500_00);assert.equal(await withBalance(fresh,'bank'),1500_00)
    const checked=await restoreVault(await opened.backup(),phrase,true)
    assert.equal((await new Ledger(checked).document<Statement>(old.id))?.paid,0)
    checked.lock(false)
  }finally{opened.lock(false);a.lock(false)}
})

test('move and unmove an inferred HDFC closing-day charge without subtracting it twice',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:true})
  await post(l,oldShop.amount,oldShop.day,oldShop.description)
  const late=await post(l,250_00,nov.close,'Fictional closing-day charge')
  await bill(l,'nov-hdfc',true)
  const check=async()=>{const s=await b.bill('nov-hdfc');assert.equal(s.ledger,-1000_00);assert.equal((await statementBillProof(l,s)).closing,s.ledger)}
  await check()
  await run(l,{type:'bill-link',entry:late,nextCycle:['card']})
  await check()
  await run(l,{type:'bill-link',entry:late,nextCycle:[]})
  await check();await b.restorable()
})

test('a missing prior HDFC bill uses the same closing rule for carry-in and the visible next-cycle entry',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:true})
  await post(l,oldShop.amount,oldShop.day,oldShop.description)
  const lineAtClose={...lateShop,day:nov.close}
  const late=await post(l,lineAtClose.amount,lineAtClose.day,lineAtClose.description)
  const s=source([lineAtClose],dec,1000_00);await stage(l,s)
  const read=await l.statementReview(s.id)
  assert.equal(read.report.ledger?.previousSigned,-1000_00)
  assert.equal(read.report.ledger?.previousDifference,0)
  assert.ok(read.report.ledger?.unmatched.some(e=>e.entry===late))
  assert.equal(read.validation?.items.find(x=>x.row==='row:1')?.entry?.id,late)
  await bulk(l,s);await review(l,s,{type:'record-bill'});await b.restorable()
})

for(const action of ['adopt','convert'] as const)test(action+' accepts a full 100-character EMI plan name with a bounded installment label',async()=>{
  const b=await cardBook(),l=b.ledger,name='Fixture with full plan name '.padEnd(100,'X'),at='2026-11-25'
  const installment=line(4000_00,at,'EMI PRIN NBR 90113 '+(action==='adopt'?'2/3':'1/3'),{kind:'emi',time:'00:00'})
  const terms={name,booked:action==='adopt'?8000_00:12000_00,first:action==='adopt'?2:1,months:3,rateBps:0,fee:0,taxBps:1800}
  if(action==='adopt'){
    const s=source([installment]);await stage(l,s)
    await change(l,s,{type:'adopt',openingChecked:true,terms,posting:{rows:[{row:'row:1',component:'principal'}],time:'00:00'}})
  }else{
    const purchase=await post(l,12000_00,'2026-11-03','Fictional device')
    const s=source([line(12000_00,'2026-11-05','EMI CONVERSION NBR 90113',{direction:'credit',kind:'refund'}),installment]);await stage(l,s)
    await change(l,s,{type:'convert',purchase,row:'row:1',terms,time:'11:02',posting:{rows:[{row:'row:2',component:'principal'}],time:'00:00'}})
  }
  const [plan]=await l.list<Plan>('plan')
  assert.equal(plan.name,name);assert.equal(await b.balance('card'),-4000_00)
  const movement=(await l.movements('card',at,at)).find(e=>e.kind==='emi-bill')!
  assert.ok(movement.label.length<=100);assert.match(movement.label,new RegExp(' installment '+terms.first+'$'))
  await b.restorable()
})

test('cumulative settlement preview caps two matched closing-day payments in commit order',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  await post(l,500_00,oldShop.day,oldShop.description);await bill(l,'prior-preview',false,500_00)
  const times=['23:42','23:55']
  for(const time of times)await run(l,pay(500_00,nov.close,{beforeClose:true,time,label:'PAYMENT RECEIVED'}))
  const later=source([...times.map(time=>repayment(500_00,nov.close,time)),line(700_00,'2026-12-07','Fictional utility')],dec,500_00,'scapia')
  await stage(l,later)
  const validation=(await l.statementReview(later.id)).validation!,payItems=validation.items.filter(x=>x.row==='row:1'||x.row==='row:2')
  assert.ok(payItems.every(x=>x.status==='matched'))
  assert.deepEqual(payItems.map(x=>x.settlement?.amount),[500_00,500_00],'an individual confirmation may still use the remaining balance')
  assert.deepEqual(validation.bulkSettlements?.map(x=>[x.entry,x.amount]),[[payItems[0].entry?.id,500_00]])
  await bulk(l,later);assert.equal((await b.bill('prior-preview')).paid,500_00);await b.restorable()
})

test('both classifiers treat alternate purchase eligibility labels as ordinary, not actual installments',()=>{
  for(const narration of ['EMI IS ELIGIBLE','EMI ELIGIBILITY','EMI AVAILABLE','EMI OPTION','CONVERTIBLE TO EMI','CONVERT INTO EMI']){
    for(const issuer of ['hdfc','scapia','slice'] as const){
      const s=source([line(4100_00,'2026-11-15','FICTIONAL SHOP · '+narration,{bucket:'emi'})],nov,0,issuer),r=s.data.rows[0]
      assert.equal(installmentEvidence(s,r),undefined,narration)
      assert.equal(autoPostingKind(r,s),'purchase',narration)
    }
  }
})

test('candidate eligibility does not suggest a shared, points-funded, refunded, or cashback purchase with exact source conversion evidence',async()=>{
  const b=await cardBook(),l=b.ledger,original=await post(l,12000_00,'2026-11-03','Fictional device')
  const p=(await l.entry(original))!,s=source([line(12000_00,'2026-11-05','EMI CONVERSION NBR 90113',{direction:'credit',kind:'refund'}),
    line(4000_00,'2026-11-25','EMI PRIN NBR 90113 1/3',{kind:'emi',time:'00:00'})])
  assert.deepEqual(conversionCandidates(s,s.data.rows[0],[p],[]).map(x=>x.id),[original])
  assert.deepEqual(conversionCandidates(s,s.data.rows[0],[{...p,shares:[{person:'friend',amount:100_00}]},{...p,rewardUse:{card:'card',points:1,rate:{points:1,value:1},value:1}}],[]),[])
  assert.deepEqual((await readConversionCandidates(l,s,s.data.rows[0],[p],[])).map(x=>x.id),[original])
  await run(l,{type:'cashback',day:'2026-11-04',label:'Synthetic linked cashback',account:'bank',purchase:original,amount:100_00})
  assert.deepEqual(await readConversionCandidates(l,s,s.data.rows[0],[p],[]),[])
  const refunded=await post(l,12000_00,'2026-11-03','Fictional second device')
  await run(l,{type:'refund',day:'2026-11-04',label:'Synthetic linked refund',account:'bank',purchase:refunded,amount:100_00})
  assert.deepEqual(await readConversionCandidates(l,s,s.data.rows[0],[(await l.entry(refunded))!],[]),[])
})

test('the current domain permits discarding only after an import with prior origins was undone',async()=>{
  const b=await cardBook(),l=b.ledger,s=source([oldShop]);await stage(l,s)
  await change(l,s,{type:'add',includeMatches:false,rows:[{row:'row:1',name:oldShop.description,time:'11:02',category:'other'}]})
  await change(l,s,{type:'undo'})
  const saved=(await l.document<StatementReconciliation>(reviewId(s.id)))!
  assert.ok(saved.undone);assert.equal(saved.origins.length,1)
  assert.equal(canDiscardStatementReview(saved,await l.recorded(saved.operation)),true)
  await run(l,{type:'statement-import-discard',importId:s.id});await b.restorable()
})

const oldCycles:ReviewCycle[]=[
  {start:'2026-09-01',close:'2026-09-30',due:'2026-10-19'},
  {start:'2026-10-01',close:'2026-10-31',due:'2026-11-19'},
  nov,
]
type UndoMode='clear'|'direct-clear'|'undo'
async function release(l:Ledger,s:StatementImport,mode:UndoMode,row='row:1'){
  if(mode==='direct-clear')await l.confirmStatement({type:'statement-review',id:'direct-clear-'+ ++n,day,label:'Clear synthetic late link',importId:s.id,expectedRevision:await l.adapter.revision(),action:{type:'clear',row}})
  else if(mode==='clear')await review(l,s,{type:'clear',row})
  else await change(l,s,{type:'undo'})
}
for(const [kind,gaps,mode] of [
  ['purchase',1,'undo'],['purchase',2,'direct-clear'],['purchase',2,'undo'],
  ['refund',0,'clear'],['refund',1,'undo'],['refund',2,'direct-clear'],
  ['cashback',0,'undo'],['cashback',1,'direct-clear'],['cashback',2,'clear'],
  ['fees',0,'direct-clear'],['fees',1,'clear'],['fees',2,'undo'],
] as const)test('exact source inverse: '+kind+', '+gaps+' intervening bills, '+mode,async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  const prior=oldCycles.slice(2-gaps),ids:string[]=[]
  let firstPurchase='',carry=0
  for(const [i,cycle] of prior.entries()){
    const purchase=line(1000_00,cycle.start.slice(0,8)+'10','Fictional original shop '+i)
    const id=await post(l,purchase.amount,purchase.day,purchase.description)
    if(!i)firstPurchase=id
    const s=source([purchase],cycle,carry)
    await stage(l,s);await bulk(l,s);await review(l,s,{type:'record-bill'})
    ids.push((await l.document<StatementReconciliation>(reviewId(s.id)))!.bill!.id)
    carry+=purchase.amount
  }
  const at=prior[0].close.slice(0,8)+'29',name=kind==='fees'?'Annual membership fee':'Fictional omitted '+kind
  const row=line(250_00,at,name,{kind,direction:kind==='refund'||kind==='cashback'?'credit':'charge',postedDay:dec.start})
  const id=kind==='refund'||kind==='cashback'?
    await run(l,{type:kind,purchase:firstPurchase,account:'card',amount:row.amount,day:at,time:'11:02',label:name}):
    await post(l,row.amount,at,name,{category:kind==='fees'?'fees':'food'})
  const proofs=await Promise.all(ids.map(async id=>statementBillProof(l,await b.bill(id)))),entry=await l.entry(id),balance=await b.balance('card')
  const s=source([row],dec,carry);await stage(l,s)
  await review(l,s,{type:'link',entry:id,as:kind,rows:[{row:'row:1'}]})
  const linked=await Promise.all(ids.map(async id=>statementBillProof(l,await b.bill(id))))
  assert.notDeepEqual(linked[0],proofs[0]);assert.ok(proofs[0].rows.some(x=>x.entry===id))
  for(let i=1;i<ids.length;i++){
    assert.deepEqual(linked[i].rows,proofs[i].rows)
    assert.notEqual(linked[i].opening,proofs[i].opening);assert.notEqual(linked[i].closing,proofs[i].closing)
  }
  await release(l,s,mode)
  assert.deepEqual(await Promise.all(ids.map(async id=>statementBillProof(l,await b.bill(id)))),proofs)
  assert.deepEqual(await l.entry(id),entry);assert.equal(await b.balance('card'),balance)
  for(let i=0;i<ids.length;i++)assert.equal((await b.bill(ids[i])).total,(i+1)*1000_00)
  await b.restorable()
})

for(const mode of ['clear','direct-clear','undo'] as const)test('closing-day payments: unallocated second capped repayment supports '+mode,async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  await post(l,500_00,oldShop.day,oldShop.description);await bill(l,'nov-capped',false,500_00)
  const times=['23:42','23:55'],ids:string[]=[]
  for(const time of times)ids.push(await run(l,pay(500_00,nov.close,{beforeClose:true,time,label:'PAYMENT RECEIVED'})))
  const original=await b.bill('nov-capped'),proof=await statementBillProof(l,original),entries=await Promise.all(ids.map(id=>l.entry(id)))
  const s=source([...times.map(t=>repayment(500_00,nov.close,t)),line(700_00,'2026-12-07','Fictional utility')],dec,500_00,'scapia')
  await stage(l,s);await bulk(l,s)
  assert.equal((await b.bill(original.id)).paid,500_00)
  assert.equal((await l.entry(ids[1]))?.statementAllocations,undefined)
  await release(l,s,mode,'row:2')
  if(mode!=='undo'){
    assert.ok((await statementBillProof(l,await b.bill(original.id))).rows.some(x=>x.entry===ids[1]))
    assert.equal((await b.bill(original.id)).paid,500_00)
    await release(l,s,'undo')
  }
  assert.deepEqual(await b.bill(original.id),original)
  assert.deepEqual(await statementBillProof(l,original),proof)
  assert.equal(canonical(await Promise.all(ids.map(id=>l.entry(id)))),canonical(entries))
  assert.equal(await b.balance('card'),500_00);await b.restorable()
})

test('an already-paid prior manual bill allows a later printed midnight repayment to return to the actual close',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  await post(l,500_00,oldShop.day,oldShop.description);await bill(l,'nov-already-paid',false,500_00)
  await run(l,pay(500_00,'2026-12-02',{time:'10:00'}))
  const payment=await run(l,pay(500_00,nov.close,{beforeClose:true,time:'23:58',label:'PAYMENT RECEIVED'}))
  const original=await b.bill('nov-already-paid'),proof=await statementBillProof(l,original)
  const s=source([repayment(500_00,dec.start,'00:01'),line(700_00,'2026-12-07','Fictional utility')],dec,500_00,'scapia')
  await stage(l,s);await review(l,s,{type:'link',entry:payment,as:'payment',rows:[{row:'row:1'}]})
  assert.equal((await b.bill(original.id)).paid,500_00)
  assert.equal((await l.entry(payment))?.statementAllocations,undefined)
  await run(l,{type:'statement-preferences',preferences:{...defaultStatementPreferences,tolerance:1}})
  await release(l,s,'undo')
  assert.deepEqual(await b.bill(original.id),original);assert.deepEqual(await statementBillProof(l,original),proof);await b.restorable()
})

test('unallocated prior-close repayment cannot be released if that manually recorded prior bill was confirmed after linking it',async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  await post(l,500_00,oldShop.day,oldShop.description)
  const payment=await run(l,pay(500_00,nov.close,{beforeClose:true,time:'23:58',label:'PAYMENT RECEIVED'}))
  const s=source([repayment(500_00,dec.start,'00:01'),line(700_00,'2026-12-07','Fictional utility')],dec,500_00,'scapia')
  await stage(l,s);await review(l,s,{type:'link',entry:payment,as:'payment',rows:[{row:'row:1'}]})
  await bill(l,'nov-after-link',false,500_00)
  const original=await b.bill('nov-after-link'),proof=await statementBillProof(l,original),revision=await l.adapter.revision()
  for(const mode of ['clear','direct-clear','undo'] as const)await assert.rejects(release(l,s,mode),/recorded bill first/)
  assert.equal(await l.adapter.revision(),revision)
  assert.deepEqual(await b.bill(original.id),original);assert.deepEqual(await statementBillProof(l,original),proof);await b.restorable()
})

for(const kind of ['reward-credit','emi','emi-conversion'] as const)test('source inverse is independent of financial role: '+kind,async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  const paid=line(1200_00,oldShop.day,'Fictional original purchase'),original=await post(l,paid.amount,paid.day,paid.description)
  const earlier=source([paid]);await stage(l,earlier);await bulk(l,earlier);await review(l,earlier,{type:'record-bill'})
  const oldId=(await l.document<StatementReconciliation>(reviewId(earlier.id)))!.bill!.id,at='2026-11-29'
  let id:string,row:ReturnType<typeof line>
  if(kind==='reward-credit'){
    await run(l,{type:'reward-program',program:{type:'reward-program',id:'reward-program:card',card:'card',name:'Fictional cashpoints',statement:{points:1,value:100,minimumPoints:1}}})
    await run(l,{type:'reward',card:'card',day:'2026-11-20',points:250,kind:'earn'})
    row=line(250_00,at,'REWARD POINTS REDEEMED',{kind:'other-credit',direction:'credit'})
    id=await run(l,{type:'reward-credit',day:at,time:'11:02',card:'card',points:250,amount:row.amount})
  }else{
    await run(l,emi('late-plan',original,paid.amount,3,paid.day))
    const conversion=await run(l,{type:'emi-convert',day:'2026-11-11',plan:'late-plan'})
    if(kind==='emi'){
      row=line(400_00,at,'EMI PRIN NBR 90113 1/3',{kind:'emi',time:'00:00'})
      id=await run(l,{type:'emi-bill',plan:'late-plan',installment:'late-plan:0',day:at,time:'00:00',actual:posting(at,row.amount)})
    }else{
      row=line(paid.amount,'2026-11-11','EMI CONVERSION NBR 90113',{kind:'refund',direction:'credit'})
      id=conversion
    }
  }
  const old=await b.bill(oldId),before=await statementBillProof(l,old),entry=await l.entry(id),balance=await b.balance('card')
  const s=source([row],dec,paid.amount);await stage(l,s)
  await review(l,s,{type:'link',entry:id,as:kind,rows:[{row:'row:1',...(kind==='emi'?{component:'principal' as const}:{})}]})
  await release(l,s,'undo')
  assert.deepEqual(await statementBillProof(l,old),before)
  assert.deepEqual(await l.entry(id),entry);assert.equal(await b.balance('card'),balance);assert.equal((await b.bill(oldId)).total,paid.amount)
  await b.restorable()
})

test('manual prior bill recording provenance is checked against the authenticated latest statement operation',async()=>{
  const b=await cardBook(),l=b.ledger
  await post(l,oldShop.amount,oldShop.day,oldShop.description)
  await bill(l,'prior-provenance',false)
  const first=await b.bill('prior-provenance')
  await bill(l,'prior-provenance',false,1200_00)
  const last=await b.bill(first.id)
  assert.notEqual(first.recordedBy,last.recordedBy)
  await b.restorable()
  b.adapter.records.get('documents')!.set(first.id,{...last,recordedBy:first.recordedBy})
  await assert.rejects(b.restorable(),/bill recording identity/)
})

test('current encrypted archive restores a capped repayment pair and can release the unallocated row then undo before another export',async()=>{
  const phrase='fictional capped repayment archive',a=await createVault(phrase)
  let opened=a
  try{
    const l=new Ledger(a)
    for(const [id,kind,opening] of [['bank','bank',2000_00],['card','card',0]] as const)
      await run(l,{type:'account',day:'2026-01-01',account:{type:'account',id,name:id,kind,balance:0,...(kind==='card'?{limit:5000_00}:{})},opening})
    await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
    await post(l,500_00,oldShop.day,oldShop.description);await bill(l,'capped-archive',false,500_00)
    const times=['23:42','23:55']
    for(const time of times)await run(l,pay(500_00,nov.close,{beforeClose:true,time,label:'PAYMENT RECEIVED'}))
    const old=(await l.document<Statement>('capped-archive'))!,pre=await statementBillProof(l,old)
    const s=source([...times.map(t=>repayment(500_00,nov.close,t)),line(700_00,'2026-12-07','Fictional utility')],dec,500_00,'scapia')
    await stage(l,s);await bulk(l,s)
    opened=await restoreVault(await a.backup(),phrase,true)
    const restored=new Ledger(opened)
    assert.equal((await restored.document<Statement>(old.id))?.recordedBy,old.recordedBy)
    await release(restored,s,'clear','row:2');await release(restored,s,'undo')
    assert.deepEqual(await statementBillProof(restored,old),pre)
    const checked=await restoreVault(await opened.backup(),phrase,true)
    const final=new Ledger(checked)
    assert.deepEqual(await final.document<Statement>(old.id),old)
    assert.equal(await withBalance(final,'card'),500_00);assert.equal(await withBalance(final,'bank'),1000_00)
    checked.lock(false)
  }finally{opened.lock(false);a.lock(false)}
})

for(const tolerance of [5,8])test('widening tolerance after a distinct late link preserves the original audited policy '+tolerance,async()=>{
  const b=await cardBook(),l=b.ledger
  await run(l,{type:'card-closing-preference',card:'card',nextBill:false})
  if(tolerance!==5)await run(l,{type:'statement-preferences',preferences:{...defaultStatementPreferences,tolerance}})
  const at='2026-11-29',name='Fictional same shop separate visits'
  await post(l,250_00,at,name,{time:'10:00'})
  const prior=source([line(250_00,at,name,{time:'10:00'})]);await stage(l,prior);await bulk(l,prior);await review(l,prior,{type:'record-bill'})
  const priorId=(await l.document<StatementReconciliation>(reviewId(prior.id)))!.bill!.id
  const entry=await post(l,250_00,at,name,{time:'10:10'}),before=await statementBillProof(l,await b.bill(priorId))
  const later=source([line(250_00,at,name,{time:'10:10'})],dec,250_00);await stage(l,later)
  if(tolerance===5)await l.confirmStatement({type:'statement-review',id:'direct-link-'+ ++n,day,label:'Link a separate visit',importId:later.id,expectedRevision:await l.adapter.revision(),action:{type:'cycle',cycle:dec}}).then(async()=>l.confirmStatement({type:'statement-review',id:'direct-link-'+ ++n,day,label:'Link a separate visit',importId:later.id,expectedRevision:await l.adapter.revision(),action:{type:'link',entry,as:'purchase',rows:[{row:'row:1'}]}}))
  else await bulk(l,later)
  const saved=(await l.document<StatementReconciliation>(reviewId(later.id)))!,d=saved.decisions[0]
  assert.ok(isReviewLink(d));assert.equal(d.matchTolerance??defaultStatementPreferences.tolerance,tolerance)
  await run(l,{type:'statement-preferences',preferences:{...defaultStatementPreferences,tolerance:15}})
  await b.restorable()
  if(tolerance===8){
    const docs=b.adapter.records.get('documents')!
    docs.set(saved.id,{...saved,decisions:[{...d,matchTolerance:15}]})
    await assert.rejects(b.restorable(),/differs from its audited state|statement effect/i)
    docs.set(saved.id,saved)
  }
  await release(l,later,tolerance===5?'direct-clear':'undo')
  assert.deepEqual(await statementBillProof(l,await b.bill(priorId)),before)
  await b.restorable()
})
