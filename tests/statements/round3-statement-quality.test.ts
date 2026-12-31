import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCardAnalytics } from '../../src/data/cards/card-analytics'
import type { Operation } from '../../src/data/core/repository'
import { parseStatementPages } from '../../src/data/statements/statement-pdf/layout'
import type { StatementPage } from '../../src/data/statements/statement-pdf/layout'
import { summarizeCardActivity } from '../../src/domain/cards/card-analytics'
import type { CardPeriodMode } from '../../src/domain/cards/card-analytics'
import { balanceAt } from '../../src/domain/ledger/rollup'
import type { Statement } from '../../src/domain/core/model'
import { movedIssuerCharges, placedClosingLedger } from '../../src/domain/statements/statement-attribution'
import { assessStatementImport, statementImportId, unsupportedStatementType } from '../../src/domain/statements/statement-import'
import type { ParsedStatement, StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { inlineKinds, possibleEmiRow, reviewId } from '../../src/domain/statements/statement-reconciliation'
import type { ReviewAction, ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import { cardBook, emi, pay, posting, spend } from '../support/book'
import type { Book } from '../support/book'

const day='2026-12-22'
const oct={start:'2026-10-01',close:'2026-10-31',due:'2026-11-19'}
const nov={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec={start:'2026-12-01',close:'2026-12-10',due:'2026-12-29'}
const analytics=(b:Book,month:string,mode:CardPeriodMode)=>readCardAnalytics(b.ledger,{month,mode,today:day,card:'card'})
const current=async(b:Book,month:string,mode:CardPeriodMode,reconciledOnly=false)=>
  summarizeCardActivity((await analytics(b,month,mode)).current,{reconciledOnly},7)
let serial=42
const source=(rows:StatementImportRow[],total:number,options:Partial<ParsedStatement>={},card='card'):StatementImport=>{
  const hash=(++serial).toString(16).padStart(64,'0')
  const totals=Object.fromEntries(['charge','credit'].map(direction=>[direction,rows.filter(r=>r.direction===direction).reduce((n,r)=>n+r.amount,0)]))
  return {type:'statement-import',id:statementImportId(hash),card,sourceHash:hash,stagedOn:day,reviewed:{},
    data:{version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:nov,rows,issues:[],
      printed:{previousBalance:0,totalDebits:totals.charge,totalCredits:totals.credit,totalDue:total,minimumDue:0,financeCharges:0},...options}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',day,staged:s})
const review=async(b:Book,s:StatementImport,action:ReviewAction)=>
  b.run({type:'statement-review',day,importId:s.id,expectedRevision:await b.adapter.revision(),action})
const close=(b:Book,id:string,period:ReviewCycle,total:number)=>b.run({type:'statement',day,statement:{id,name:id,card:'card',...period,total,minimum:0,rounding:false}})
const row=(n:number,description:string,amount:number,kind:StatementImportRow['kind']='purchase',movementDay='2026-11-05'):StatementImportRow=>({
  id:'row:'+n,description,amount,kind,day:movementDay,time:'12:00',direction:['payment','cashback','refund','other-credit'].includes(kind)?'credit':'charge',bucket:'transactions',page:1,
})
const words=(rows:[string,number][][]):StatementPage=>({width:600,height:842,method:'text',
  words:rows.flatMap((r,i)=>r.flatMap(([s,x])=>[...s.matchAll(/\S+/g)].map(m=>({t:m[0],x0:x+m.index*4,x1:x+(m.index+m[0].length)*4,y:18+i*15,h:10}))))})
const hdfc=(rows:[string,string][])=>words([
  [['HDFC Bank fictional',20]],[['Statement period: 01/11/2026 to 30/11/2026',20]],[['Payment due date: 19/12/2026',20]],
  [['Domestic Transactions',32]],[['DATE & TIME',32],['TRANSACTION DESCRIPTION',154],['REWARDS',380],['AMOUNT',465],['PI',574]],
  ...rows.map(([description,amount],i):[string,number][]=>[[`0${i+1}/11/2026 12:00`,32],[description,154],[amount,455]]),
])
const scapia=(minimum?:'inline'|'below',reversal=false)=>{
  const panel:[string,number][][]=[
    [['Scapia Federal Bank',25]],[['Account summary',250]],
    [['Statement period: 01/11/2026 to 30/11/2026',25]],[['Payment due date: 19/12/2026',25]],
    [['Previous balance INR 0.00',250]],[['Payments and refunds INR 300.00',250]],
    [[`Transactions INR ${reversal?'1,100':'800'}.00`,250]],[['Cash withdrawal INR 0.00',250]],
    [['Fees and interest INR 0.00',250]],[[`New balance INR ${reversal?'800':'500'}.00`,250]],
    ...(minimum==='inline'?[[['Minimum amount due INR 50.00',25]] as [string,number][]]:
      minimum==='below'?[[['Minimum amount due',25],['Other figures',250]],[['INR 50.00',25],['INR 9.00',360]]] as [string,number][][]:
      [[['Unlabelled INR 50.00',25]] as [string,number][]]),
  ]
  const movements:[string,number][][]=[
    [['Your Transactions',25]],
    [['05/11/2026 12:00',65],['FICTIONAL PHONE SHOP',180],['INR 800.00 DR',435]],
    [['08/11/2026 12:00',65],['BILL PAYMENT',180],['Payment',370],['INR 300.00 CR',435]],
  ]
  if(reversal)movements.push([['09/11/2026 12:00',65],['BILL PAYMENT REVERSAL',180],['Payment',370],['INR 300.00 DR',435]])
  return parseStatementPages([words(panel),words(movements)])
}

test('issuer counter-movements are unclassified with the exact sign; merchant UPI payment refunds are not affected',()=>{
  const adjustments:[string,string][]=[
    ['PAYMENT RETURNED','INR 300.00 DR'],['RETURN OF CARD PAYMENT','- INR 301.00'],
    ['PYMT-BOUNCED','INR 15.17 DR'],['CASHBACK REVERSAL','INR 100.00 DR'],
    ['REVERSAL OF REWARD REDEMPTION','INR 200.00 DR'],['EMI CASHBACK CLAWBACK','INR 90.00 DR'],
    ['UPI PAYMENT REFUND','INR 12.05 CR'],['PAYMENT RECEIVED','INR 14.00 CR'],
  ]
  const parsed=parseStatementPages([hdfc(adjustments)])
  assert.deepEqual(parsed.rows.map(row=>[row.description,row.kind,row.direction,row.amount]),adjustments.map(([text],i)=>[
    text,i===6?'refund':i===7?'payment':'other-charge',i<6?'charge':'credit',[30000,30100,1517,10000,20000,9000,1205,1400][i],
  ]))
  assert.deepEqual(parsed.issues,[])
  const x=scapia('inline',true)
  assert.equal(assessStatementImport(x).status,'figures-match')
  assert.deepEqual(x.rows.map(r=>[r.kind,r.direction,r.amount]),[['purchase','charge',800_00],['payment','credit',300_00],['other-charge','charge',300_00]])
  assert.deepEqual(x.issues,[])
})

test('flat and stacked native Scapia minimum due is extracted; without its label it remains unknown',async()=>{
  for(const variant of ['inline','below',undefined] as const){
    const data=scapia(variant),b=await cardBook()
    const s=source(data.rows,500_00,data),purchase=await b.run(spend(800_00,{day:'2026-11-05'}))
    const paid=await b.run(pay(300_00,'2026-11-08'))
    assert.equal(data.printed.minimumDue,variant?50_00:undefined)
    assert.equal(assessStatementImport(data).status,'figures-match')
    await stage(b,s);await review(b,s,{type:'cycle',cycle:nov})
    await review(b,s,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:purchase})
    await review(b,s,{type:'link',rows:[{row:'row:2'}],as:'payment',entry:paid})
    if(!variant){
      const v=await b.ledger.statementReview(s.id)
      assert.equal(v.billOption?.state,'blocked')
      assert.ok(v.report.flags.includes('source-unverified'))
      await assert.rejects(review(b,s,{type:'record-bill'}),/complete.*minimum/)
    }else{
      await review(b,s,{type:'record-bill'})
      const v=await b.ledger.statementReview(s.id)
      assert.equal(v.report.status,'reconciled')
      assert.equal(v.report.bill?.printedTotal,500_00)
      assert.equal(v.report.bill?.printedMinimum,50_00)
    }
    await b.restorable()
  }
})

test('existing staged issuer reversals cannot post, link or become V4 proof despite a prior suggested type',async()=>{
  const reversals=[row(3,'PAYMENT RETURNED',300_00),row(4,'CASHBACK REVERSAL',100_00),
    row(5,'REWARD REDEMPTION REVERSAL',200_00),row(6,'EMI CASHBACK CLAWBACK',90_00,'emi')]
  const b=await cardBook(),paymentDay='2026-11-08',purchase=await b.run(spend(800_00,{day:'2026-11-05'}))
  const payment=await b.run(pay(300_00,paymentDay))
  const s=source([row(1,'FICTIONAL PHONE SHOP',800_00),row(2,'BILL PAYMENT',300_00,'payment',paymentDay),...reversals],1190_00)
  await stage(b,s);await review(b,s,{type:'cycle',cycle:nov})
  await review(b,s,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:purchase})
  await review(b,s,{type:'link',rows:[{row:'row:2'}],as:'payment',entry:payment})
  const prev=await b.ledger.document('bank'),book=await b.month('2026-11'),revision=await b.adapter.revision()
  for(const r of reversals){
    const refs=[{row:r.id}]
    assert.ok(unsupportedStatementType(r))
    assert.deepEqual(inlineKinds(r),[])
    assert.equal(possibleEmiRow(r),false)
    assert.deepEqual((await b.ledger.statementCandidates(s.id,revision,refs)).items,[])
    await assert.rejects(review(b,s,{type:'link',rows:refs,as:'purchase',entry:purchase}),/reversed card payment|benefit reversal/)
    await assert.rejects(review(b,s,{type:'post',rows:refs,posting:{kind:'purchase',day:r.day,time:'12:00',label:r.description,category:'food'}}),
      /reversed card payment|benefit reversal/)
  }
  const v=await b.ledger.statementReview(s.id)
  assert.equal(v.report.matched.rows,2)
  assert.equal(v.report.status,'needs-attention')
  assert.ok(v.report.flags.includes('unresolved-rows'))
  assert.equal(await b.adapter.revision(),revision)
  assert.deepEqual(await b.ledger.document('bank'),prev)
  assert.deepEqual(await b.month('2026-11'),book)
  assert.equal(book.spend,800_00)
  assert.equal((await current(b,'2026-11','calendar',true)).totals.ownSpend,0)
  await b.restorable()
})

async function installment(b:Book,amount=150_00,fee=0){
  const purchase=await b.run(spend(300_00,{day:'2026-10-10'}))
  await b.run(emi('fall-plan',purchase,300_00,2,'2026-10-10'))
  await b.run({type:'emi-convert',day:'2026-10-11',plan:'fall-plan'})
  return b.run({type:'emi-bill',day:'2026-10-28',plan:'fall-plan',installment:'fall-plan:0',actual:posting('2026-10-28',amount,{fee})})
}
async function pin(b:Book,entry:string,bill:string){
  await b.run({type:'bill-link',day,entry,nextCycle:['card']})
  await b.run({type:'bill-link',day,entry,statement:bill})
}

test('November bill backfill excludes an October EMI already pinned to December; only explicit paise rounding affects the account',async()=>{
  for(const rounding of [0,13]){
    const b=await cardBook()
    await b.run(spend(25_00,{day:'2026-10-03'}))
    // October initially holds ₹25, then the October installment is explicitly
    // moved into December while there is no November bill.
    await close(b,'oct',oct,25_00)
    const e=await installment(b),charge=await b.run(spend(35_00,{day:'2026-11-05'}))
    await close(b,'dec',dec,210_00)
    await pin(b,e,'dec')
    const total=60_00+rounding
    const s=source([row(1,'FICTIONAL NOVEMBER CHARGE',35_00)],total,{printed:{
      totalDebits:35_00,totalCredits:0,financeCharges:0,previousBalance:25_00,minimumDue:0,totalDue:total,
    }})
    await stage(b,s);await review(b,s,{type:'cycle',cycle:nov})
    await review(b,s,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:charge})
    const v=await b.ledger.statementReview(s.id),before=await b.balance('card')
    assert.equal(before,-210_00)
    assert.equal(v.report.ledger?.previousSigned,-25_00)
    assert.equal(v.report.ledger?.closingSigned,-60_00)
    assert.equal(v.billOption?.state,'record')
    assert.equal(v.billOption?.rounding,rounding||undefined)
    await review(b,s,{type:'record-bill',...(rounding?{rounding}:{})})
    const after=await b.ledger.statementReview(s.id),bill=await b.bill(after.report.bill?.id)
    assert.equal(after.report.status,'reconciled')
    assert.equal(after.report.ledger?.closingSigned,-total)
    assert.equal(bill.ledger,-total)
    assert.equal(bill.roundingDelta,rounding||undefined)
    if(rounding)assert.equal((await b.ledger.entry(bill.roundingEntry!))?.kind,'statement-rounding')
    assert.equal(await b.balance('card'),before-rounding)
    assert.equal((await b.ledger.entry(e))?.statement,'dec')
    const raw=await balanceAt(b.ledger,(await b.ledger.book()).months,bill.card,bill.close)
    const bills=new Map((await b.ledger.related<Statement>('statement','card',bill.card)).map(s=>[s.id,s]))
    const moved=await movedIssuerCharges(b.ledger,bill.card,bills,bill.close,bill.close)
    const atClose=placedClosingLedger(raw,bill,bill,moved,bills,new Map())
    assert.equal(atClose,-total)
    assert.equal((await current(b,'2026-11','billing')).totals.emiActual,0)
    await b.restorable()
  }
})

test('calendar proof follows an earlier journal date and stays verified after an unrelated later bill',async()=>{
  for(const octoberBill of [false,true]){
    const b=await cardBook()
    if(octoberBill)await close(b,'oct',oct,0)
    const e=await installment(b,150_00,2_00)
    await close(b,'nov',nov,152_00)
    await pin(b,e,'nov')
    const s=source([row(1,'EMI PRIN NBR 88221 1/2',150_00,'emi','2026-11-01'),row(2,'EMI PROCESSING FEE NBR 88221 1/2',2_00,'fees','2026-11-01')],152_00)
    await stage(b,s);await review(b,s,{type:'cycle',cycle:nov})
    await review(b,s,{type:'link',rows:[{row:'row:1',component:'principal'},{row:'row:2',component:'fee'}],as:'emi',entry:e})
    await review(b,s,{type:'attach-bill',bill:'nov'})
    assert.equal((await b.ledger.statementReview(s.id)).report.status,'reconciled')
    const assertProof=async()=>{
      const interest=await analytics(b,'2026-10','calendar')
      assert.equal(interest.current.movement.find(x=>x.id===e)?.evidence,'reconciled')
      assert.equal(summarizeCardActivity(interest.current,{reconciledOnly:true},7).totals.emiActual,152_00)
      const november=await current(b,'2026-11','billing',true)
      assert.equal(november.totals.emiActual,152_00)
      assert.equal(november.counts.reconciled,1)
    }
    await assertProof()
    await close(b,'dec',dec,152_00)
    await assertProof()
    await b.restorable()
  }
})

test('a legacy direct EMI matches only its exact card credit; the separate finance cost stays ledger-only',async()=>{
  for(const credit of [600_00,500_00]){
    const b=await cardBook()
    await b.account('mira','person')
    const purchase=await b.run(spend(1000_00,{day:'2026-11-05',shares:[{person:'mira',amount:800_00}]}))
    await b.run({type:'plan',day:'2026-11-05',plan:{type:'plan',id:'direct',name:'Fictional direct repayment',debt:'card',purchase,
      certainty:'exact',noCost:false,subsidy:0,installments:[{id:'repay',due:'2026-11-10',principal:500_00,interest:80_00,fee:20_00,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
    const e=await b.run({type:'emi-payment',day:'2026-11-10',plan:'direct',installment:'repay',
      funding:[{account:'bank',amount:300_00},{account:'mira',amount:300_00}]})
    const s=source([row(1,'FICTIONAL PHONE SHOP',1000_00),row(2,'BILL PAYMENT',credit,'payment','2026-11-10')],1000_00-credit)
    await stage(b,s);await review(b,s,{type:'cycle',cycle:nov})
    await review(b,s,{type:'link',rows:[{row:'row:1'}],as:'purchase',entry:purchase})
    const before=[await b.balance('card'),await b.balance('bank'),await b.balance('mira')]
    const rev=await b.adapter.revision(),refs=[{row:'row:2'}],link:ReviewAction={type:'link',rows:refs,as:'payment',entry:e}
    const post:ReviewAction={type:'post',rows:refs,posting:{kind:'payment',day:'2026-11-10',time:'12:00',label:'Fictional duplicate',funding:[{account:'bank',amount:credit}]}}
    const candidate=await b.ledger.statementCandidates(s.id,rev,refs)
    assert.deepEqual(candidate.items.map(x=>[x.entry.id,x.as]),credit===500_00?[[e,'payment']]:[])
    await assert.rejects(review(b,s,post),/existing card movement|same-day EMI repayment/)
    if(credit===600_00){
      await assert.rejects(review(b,s,link),/Choose an active movement/)
      assert.equal(await b.adapter.revision(),rev)
    }else{
      await review(b,s,link)
      await review(b,s,{type:'record-bill'})
      const v=await b.ledger.statementReview(s.id)
      assert.equal(v.report.status,'reconciled')
      assert.equal(v.report.rows[1].movement?.delta,500_00)
      const a=await analytics(b,'2026-11','billing')
      assert.equal(a.current.movement.find(x=>x.id===e)?.evidence,'reconciled')
      assert.equal(a.current.movement.find(x=>x.id===e+':finance')?.evidence,'ledger')
      const unrestricted=summarizeCardActivity(a.current,{},7).totals,result=summarizeCardActivity(a.current,{reconciledOnly:true},7).totals
      assert.deepEqual([unrestricted.payments,unrestricted.friendPayments,unrestricted.friendPaymentsUnallocated,unrestricted.legacyFinance,unrestricted.ownSpend],
        [500_00,200_00,100_00,100_00,300_00])
      assert.deepEqual([result.payments,result.legacyFinance,result.financeSpend,result.ownSpend],[500_00,0,0,200_00])
    }
    assert.deepEqual([await b.balance('card'),await b.balance('bank'),await b.balance('mira')],before)
    await b.restorable()
  }
})

const retire=(b:Book,s:StatementImport)=>b.run({type:'statement-import-discard',day,importId:s.id})
const revive=(b:Book,s:StatementImport,card:string,id?:string)=>b.run({type:'statement-import-reactivate',day,previous:s.id,card,...(id?{id}:{})})

test('one explicit handoff can reuse the exact source on the correct card, keeping retired dates and no financial impact',async()=>{
  const b=await cardBook()
  await b.account('other','card');await b.account('third','card')
  const x=source([row(1,'FICTIONAL MISFILED PURCHASE',60_00)],60_00)
  await stage(b,x)
  await review(b,x,{type:'cycle',cycle:nov})
  await assert.rejects(revive(b,x,'other'),/latest discarded/)
  await retire(b,x)
  const overlap=source([row(1,'FICTIONAL CONFLICT',20_00)],20_00,{},'other')
  await stage(b,overlap)
  await assert.rejects(revive(b,x,'other'),/closing date already exists/)
  await retire(b,overlap)
  const before=[await b.balance('card'),await b.balance('other'),await b.balance('third'),await b.balance('bank')]
  const attempts=await Promise.allSettled([revive(b,x,'other','a-reuse'),revive(b,x,'third','b-reuse')])
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(attempts.filter(x=>x.status==='rejected').length,1)
  const reclaimed=(await b.ledger.statementPlacement(x.sourceHash))!
  assert.notEqual(reclaimed.id,x.id)
  assert.deepEqual(reclaimed.data,x.data)
  assert.equal(reclaimed.reactivated?.previous,x.id)
  assert.ok(['other','third'].includes(reclaimed.card))
  assert.equal((await b.ledger.statementReview(reclaimed.id)).report.status,'staged')
  assert.deepEqual((await b.ledger.document<StatementImport>(x.id))?.discarded?.reusedBy,reclaimed.id)
  const audit=await b.ledger.document(reviewId(x.id))
  assert.equal(audit?.type,'statement-reconciliation')
  if(audit?.type==='statement-reconciliation')assert.deepEqual(audit.cycle,nov)
  await assert.rejects(stage(b,{...x,card:reclaimed.card}),/already been saved/)
  await assert.rejects(revive(b,x,reclaimed.card),/latest discarded/)
  await assert.rejects(b.ledger.statementReview(x.id),/discarded/)
  await review(b,reclaimed,{type:'cycle',cycle:nov})
  await retire(b,reclaimed)
  const second=await revive(b,reclaimed,reclaimed.card)
  const active=(await b.ledger.statementPlacement(x.sourceHash))!
  assert.equal(active.id,statementImportId(x.sourceHash,second))
  assert.equal(active.reactivated?.previous,reclaimed.id)
  assert.equal((await b.ledger.statementReview(active.id)).report.status,'staged')
  assert.equal((await b.ledger.list<StatementImport>('statement-import')).filter(s=>s.sourceHash===x.sourceHash&&!s.discarded).length,1)
  assert.deepEqual([await b.balance('card'),await b.balance('other'),await b.balance('third'),await b.balance('bank')],before)
  assert.equal(await b.ledger.month('2026-11'),undefined)
  await b.restorable()

  const docs=b.adapter.records.get('documents')!,ops=b.adapter.records.get('operations')!,old=docs.get(x.id) as StatementImport
  docs.set(x.id,{...old,discarded:{...old.discarded!,reusedBy:undefined}})
  await assert.rejects(b.restorable(),/Reactivated statement evidence|missing a later reactivation/)
  docs.set(x.id,old)
  const op=ops.get(second) as Operation,reused=docs.get(reclaimed.id) as StatementImport,discard=ops.get(reused.discarded!.operation) as Operation
  ops.set(second,{...op,revision:discard.revision})
  await assert.rejects(b.restorable(),/later reactivation/)
  ops.set(second,op)
  await b.restorable()
})

test('clearing all deferred and skipped decisions permits a no-impact same-byte handoff without reconfirming known dates',async()=>{
  const b=await cardBook()
  await b.account('other','card')
  const x=source([row(1,'FICTIONAL PURCHASE ONE',60_00),row(2,'FICTIONAL PURCHASE TWO',20_00)],80_00)
  await stage(b,x)
  const confirmed=await review(b,x,{type:'cycle',cycle:nov})
  const deferred=await review(b,x,{type:'dismiss',row:'row:1',mode:'defer',reason:'Verify which card'})
  const skipped=await review(b,x,{type:'dismiss',row:'row:2',mode:'skip',reason:'Verify source'})
  await assert.rejects(retire(b,x),/confirmed review/)
  const clearOne=await review(b,x,{type:'clear',row:'row:1'})
  await assert.rejects(retire(b,x),/confirmed review/)
  const clearTwo=await review(b,x,{type:'clear',row:'row:2'})
  const retired=await retire(b,x)
  const reactivated=await revive(b,x,'other')
  const next=(await b.ledger.statementPlacement(x.sourceHash))!
  assert.equal(next.id,statementImportId(x.sourceHash,reactivated))
  assert.equal(next.card,'other')
  assert.deepEqual(next.data,x.data)
  assert.equal((await b.ledger.statementReview(next.id)).report.status,'staged')
  assert.equal((await b.ledger.list<StatementImport>('statement-import')).filter(i=>i.sourceHash===x.sourceHash&&!i.discarded).length,1)
  const oldReview=await b.ledger.document<import('../../src/domain/statements/statement-reconciliation').StatementReconciliation>(reviewId(x.id))
  assert.deepEqual(oldReview?.decisions,[])
  assert.deepEqual(oldReview?.origins,[])
  assert.deepEqual(oldReview?.cycle,nov)
  assert.equal(oldReview?.operation,clearTwo)
  assert.deepEqual([await b.balance('card'),await b.balance('other'),await b.balance('bank')],[0,0,100_000_00])
  assert.equal(await b.ledger.month('2026-11'),undefined)
  const ops=b.adapter.records.get('operations')!
  const revisions=[confirmed,deferred,skipped,clearOne,clearTwo,retired,reactivated].map(id=>(ops.get(id) as Operation).revision!)
  assert.ok(revisions.every((r,i)=>!i||r>revisions[i-1]))
  assert.deepEqual((await b.ledger.recorded(deferred)),(ops.get(deferred) as Operation).command)
  assert.deepEqual((await b.ledger.recorded(skipped)),(ops.get(skipped) as Operation).command)
  await b.restorable()
  const clearOp=ops.get(clearTwo) as Operation,discardOp=ops.get(retired) as Operation
  // A discard cannot run before the decision was cleared in the audit.
  ops.set(retired,{...discardOp,revision:clearOp.revision})
  await assert.rejects(b.restorable(),/no active source at its audit revision/)
  ops.set(retired,discardOp)
  await b.restorable()
})
