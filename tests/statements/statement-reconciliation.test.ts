import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Account, Statement } from '../../src/domain/core/model'
import { Ledger } from '../../src/data/core/repository'
import { readCardAnalytics } from '../../src/data/cards/card-analytics'
import { summarizeCardActivity } from '../../src/domain/cards/card-analytics'
import { digest } from '../../src/data/core/repository'
import { canonical } from '../../src/domain/core/math'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { ParsedStatement, StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { reviewId } from '../../src/domain/statements/statement-reconciliation'
import { openingMove } from '../../src/domain/statements/statement-reconciliation-work'
import type { ReviewAction, ReviewCycle, StatementReconciliation, StatementReviewCommand } from '../../src/domain/statements/statement-reconciliation'
import type { Operation, Write } from '../../src/data/core/repository'
import { Book, RecordedAdapter, cardBook, emi, pay, posting, spend } from '../support/book'
import { random } from '../support/random'

const cycle:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const on='2026-12-22'
const fees=(amount:number,day='2026-11-06')=>base('fees',amount,day,'ISSUER ANNUAL FEE')
const base=(kind:StatementImportRow['kind'],amount:number,day:string,description:string,more:Partial<StatementImportRow>={}):Omit<StatementImportRow,'id'>=>({
  day,amount,description,kind,direction:['cashback','refund','payment','other-credit'].includes(kind)?'credit':'charge',page:1,bucket:'transactions',...more,
})
const charge=(amount:number,day='2026-11-05',description='FICTIONAL GROCER',extra:Partial<StatementImportRow>={})=>base('purchase',amount,day,description,extra)
const credit=(amount:number,day='2026-11-30',kind:StatementImportRow['kind']='payment')=>base(kind,amount,day,kind==='payment'?'PAYMENT RECEIVED':'SYNTHETIC CREDIT')
let serial=0
function source(rows:Omit<StatementImportRow,'id'>[],input:Partial<ParsedStatement>={},card='card',rounding?:number):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const charges=rows.reduce((a,r)=>a+(r.direction==='charge'?r.amount:0),0),credits=rows.reduce((a,r)=>a+(r.direction==='credit'?r.amount:0),0)
  const {printed,...rest}=input
  const data:ParsedStatement={version:1,issuer:'hdfc',currency:'INR',pages:['text'],period:cycle,issues:[],...rest,
    rows:rows.map((r,i)=>({...r,id:'row:'+(i+1)})),printed:{previousBalance:0,totalDebits:charges,totalCredits:credits,financeCharges:0,totalDue:charges-credits,minimumDue:0,...printed}}
  return {type:'statement-import',id:statementImportId(sourceHash),card,sourceHash,stagedOn:on,data,reviewed:rounding===undefined?{}:{issuerRounding:rounding}}
}
/** Slice prints no previous balance, but its section totals prove the bill. */
function sliceSource(amounts:[number,string][],spends=amounts.reduce((n,[x])=>n+x,0)){
  const s=source(amounts.map(([n,day])=>charge(n,day,'FICTIONAL GROCER',{bucket:'spends'})),{issuer:'slice',printed:{spends,combinedCredits:0,cashback:0,emi:0,interest:0,surcharge:0,totalDue:spends}})
  delete s.data.printed.previousBalance;return s
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',day:s.stagedOn,staged:s})
const build=(b:Book,s:StatementImport,action:ReviewAction,expectedRevision?:number,id='review-'+ ++serial):Promise<StatementReviewCommand>=>
  Promise.resolve(expectedRevision??b.adapter.revision()).then(revision=>({type:'statement-review',id,day:on,label:'Synthetic review',importId:s.id,expectedRevision:revision,action}))
async function act(b:Book,s:StatementImport,a:ReviewAction){return b.ledger.confirmStatement(await build(b,s,a))}
async function check(b:Book,s:StatementImport){return (await b.ledger.statementReview(s.id)).report}
const cover=(b:Book,s:StatementImport,extra=cycle)=>act(b,s,{type:'cycle',cycle:extra})
const link=(b:Book,s:StatementImport,row:number,entry:string,as:'purchase'|'fees'|'payment'|'refund'|'cashback'|'reward-credit'|'emi'='purchase')=>
  act(b,s,{type:'link',rows:[{row:'row:'+row}],entry,as})
const post=(b:Book,s:StatementImport,row:number,posting:Extract<ReviewAction,{type:'post'}>['posting'])=>
  act(b,s,{type:'post',rows:[{row:'row:'+row}],posting})
const expense=(day='2026-11-05',time='10:12')=>({kind:'purchase' as const,category:'groceries',day,time,label:'Synthetic grocery'})
const item=(day:string,label='Fictional posting')=>({day,time:'11:45',label})

test('staging and explicit linking leave balances alone, match exact card leg including split entries and leave equal candidates uncertain',async()=>{
  const b=await cardBook();await b.account('other','card')
  const idA=await b.run(spend(160_00,{day:'2026-11-05',time:'10:22',label:'Fictional grocer',funding:[{account:'card',amount:100_00},{account:'bank',amount:60_00}]}))
  const idB=await b.run(spend(100_00,{day:'2026-11-05',time:'10:23',label:'Fictional grocer'}))
  await b.run(spend(100_00,{day:'2026-11-05',funding:[{account:'other',amount:100_00}]}))
  await b.run(pay(100_00,'2026-11-05')) // same magnitude, wrong sign
  await b.run(spend(100_01,{day:'2026-11-05'}))
  await b.run(spend(100_00,{day:'2026-11-22'})) // too far
  const rows=[charge(100_00,'2026-11-05','Fictional grocer',{time:'10:22'}),charge(100_00,'2026-11-05','Fictional grocer',{time:'10:22'})]
  const s=source(rows),before=await b.balance('card'),months=structuredClone(await b.month('2026-11'))
  await stage(b,s);assert.equal(await b.balance('card'),before);await cover(b,s)
  const v=await b.ledger.statementReview(s.id)
  const c=await b.ledger.statementCandidates(s.id,v.revision,[{row:'row:1'}])
  assert.equal(c.status,'uncertain');assert.equal(c.repeats,2)
  assert.deepEqual(c.items.map(x=>[x.entry.id,x.exactTime]),[[idA,true],[idB,false]])
  await link(b,s,1,idA)
  await assert.rejects(link(b,s,2,idA),/already used/)
  await assert.rejects(post(b,s,2,expense()),/could be this row/)
  await link(b,s,2,idB)
  const r=await check(b,s)
  assert.deepEqual(r.matched,{rows:2,movements:2,charges:200_00,credits:0});assert.equal(r.rows[0].movement?.delta,-100_00)
  assert.equal(r.ledger?.unmatched.length,3)
  assert.deepEqual(await b.month('2026-11'),months);assert.equal(await b.balance('card'),before)
  assert.deepEqual(await b.ledger.document(s.id),s)
  await b.restorable()
})

test('revision CAS rejects a stale tab, one confirmed command retries without reposting, distinct repeat rows remain distinct',async()=>{
  const b=await cardBook(),s=source([charge(100_25),charge(100_25)])
  await stage(b,s);await cover(b,s)
  const expected=await b.adapter.revision()
  const first=await build(b,s,{type:'post',rows:[{row:'row:1'}],posting:expense()},expected)
  const other=await build(b,s,{type:'dismiss',mode:'skip',row:'row:2',reason:'Not checked'},expected)
  const [x,y]=await Promise.allSettled([b.ledger.confirmStatement(first),new Ledger(b.adapter).confirmStatement(other)])
  assert.equal([x,y].filter(a=>a.status==='fulfilled').length,1)
  const lost=x.status==='rejected'?x:y as PromiseRejectedResult
  assert.match(String(lost.reason),/ledger changed/)
  const rev=await b.adapter.revision()
  if(x.status==='fulfilled'){
    assert.equal(await b.ledger.confirmStatement(first),first.id)
    assert.equal(await b.adapter.revision(),rev)
    await assert.rejects(b.ledger.confirmStatement({...first,action:{type:'clear',row:'row:1'}}),/identifier belongs/)
  }else await post(b,s,1,expense())
  await post(b,s,2,expense('2026-11-05','10:13'))
  const r=await check(b,s)
  assert.equal(r.matched.rows,2)
  assert.notEqual(r.rows[0].movement?.entry,r.rows[1].movement?.entry)
  assert.equal(await b.balance('card'),-200_50)
  assert.equal((await b.month('2026-11')).spend,200_50)
  assert.equal((await b.month('2026-11')).cashOut,0)
  await b.restorable()
})

test('a write failure cannot leave a review or posting half committed',async()=>{
  class FailOnce extends RecordedAdapter{
    rejectWrite=false
    override async compareAndWrite(revision:number,writes:Write[]){
      if(this.rejectWrite&&writes.some(x=>x.store==='documents'&&x.bucket==='statement-reconciliation')){
        assert.ok(writes.some(x=>x.store==='entries'&&x.id.endsWith(':posting')))
        assert.ok(writes.some(x=>x.store==='operations'&&x.id.endsWith(':posting')))
        this.rejectWrite=false;throw new DOMException('Simulated full storage','QuotaExceededError')
      }
      return super.compareAndWrite(revision,writes)
    }
  }
  const b=new Book(),adapter=new FailOnce(),ledger=new Ledger(adapter)
  const s=source([charge(50_10)])
  await ledger.command({type:'account',day:'2026-01-01',id:'a1',label:'Card',opening:0,account:{type:'account',id:'card',kind:'card',balance:0,limit:100000,name:'Card'}})
  await ledger.command({type:'statement-import',id:'s1',day:on,label:'Source',staged:s})
  const review={...await build(b,s,{type:'cycle',cycle}),expectedRevision:await adapter.revision()}
  await ledger.confirmStatement(review)
  const attempt={...await build(b,s,{type:'post',rows:[{row:'row:1'}],posting:expense()}),expectedRevision:await adapter.revision()}
  adapter.rejectWrite=true;await assert.rejects(ledger.confirmStatement(attempt),{name:'QuotaExceededError'})
  assert.equal(await ledger.entry(attempt.id+':posting'),undefined);assert.equal((await ledger.statementReview(s.id)).report.matched.rows,0)
  assert.equal((await ledger.document<Account>('card'))?.balance,0)
  assert.equal(await ledger.confirmStatement(attempt),attempt.id)
  assert.equal((await ledger.statementReview(s.id)).report.matched.rows,1)
})

test('known-missing times and close stay absent until the correct explicit user action',async()=>{
  const b=await cardBook(),s=source([charge(100_00)],{period:{statementDate:'2026-11-29',due:cycle.due}})
  await stage(b,s)
  await assert.rejects(post(b,s,1,expense()),/Confirm the billing cycle/)
  await assert.rejects(cover(b,s,{...cycle,close:''}),/valid date/)
  await cover(b,s)
  await assert.rejects(post(b,s,1,expense('2026-11-05','')),/local time/)
  await assert.rejects(post(b,s,1,expense('2026-11-06')),/printed transaction date/)
  await assert.rejects(post(b,s,1,{...expense(),kind:'fees'}),/classification/)
  const id=await post(b,s,1,expense())
  assert.equal((await b.ledger.entry(id+':posting'))?.time,'10:12')
  assert.equal((await b.ledger.statementReview(s.id)).source.data.rows[0].time,undefined)
  assert.equal((await b.ledger.statementReview(s.id)).source.data.period.close,undefined)
  assert.equal((await b.ledger.statementReview(s.id)).source.data.period.statementDate,'2026-11-29')
  await b.restorable()
})

test('closing-day printed payment is not also paid after close; prior and current snapshots keep their independent totals',async()=>{
  const b=await cardBook()
  await b.run(spend(200_00,{day:'2026-10-10'}))
  await b.run({type:'statement',id:'oct-op',day:on,statement:{id:'oct',name:'October',card:'card',start:'2026-10-01',close:'2026-10-31',due:'2026-11-13',total:200_00,minimum:0,rounding:false}})
  const s=source([charge(120_00),credit(60_00)],{printed:{previousBalance:200_00,totalDue:260_00,minimumDue:15_00}})
  await stage(b,s);await cover(b,s)
  await b.run({type:'statement',id:'nov-op',day:on,statement:{...cycle,id:'nov',card:'card',name:'November',minimum:15_00,total:260_00,rounding:false}})
  await act(b,s,{type:'attach-bill',bill:'nov'})
  await post(b,s,1,expense())
  const moved=await post(b,s,2,{...item(cycle.close),kind:'payment',funding:[{account:'bank',amount:60_00}]})
  const payment=await b.ledger.entry(moved+':posting')
  assert.equal(payment?.statement,'oct')
  assert.deepEqual(payment?.statementAllocations,[{id:'oct',amount:60_00}])
  assert.equal((await b.bill('nov')).sameDayPayment,undefined);assert.equal((await b.bill('nov')).paid,0)
  assert.equal((await b.bill('oct')).total,200_00);assert.equal((await b.bill('oct')).paid,60_00)
  assert.equal((await b.month('2026-11')).spend,120_00);assert.equal((await b.month('2026-11')).cashOut,60_00)
  let r=await check(b,s)
  assert.equal(r.status,'reconciled');assert.equal(r.ledger?.previousDifference,0)
  assert.equal(r.bill?.remaining,260_00)
  await b.run(pay(90_00,'2026-12-05',{statement:'nov'}))
  r=await check(b,s);assert.equal(r.bill?.paid,90_00);assert.equal(r.bill?.remaining,170_00)
  assert.equal(r.bill?.printedTotal,260_00);assert.equal(r.source.printed.previousBalance,200_00)
  await b.restorable()
})

test('printed purchase overrides a provisional next-cycle choice, but existing after-close settlements cannot count twice',async()=>{
  const b=await cardBook()
  await b.run(spend(100_00,{day:'2026-11-05'}))
  await b.run({type:'statement',id:'nov-op',day:on,statement:{...cycle,id:'nov',card:'card',name:'November',minimum:0,total:100_00,rounding:false}})
  const after=await b.run(pay(30_00,cycle.close,{statement:'nov'}))
  const cb=await b.run({type:'cashback',id:'credit-made',day:cycle.close,account:'card',amount:10_00,statementCredit:{id:'nov',amount:10_00}})
  const next=await b.run(spend(21_00,{day:cycle.close,nextCycle:['card']}))
  const s=source([charge(21_00,cycle.close),credit(30_00),credit(10_00,cycle.close,'cashback')],{printed:{previousBalance:100_00,totalDue:81_00}})
  await stage(b,s);await cover(b,s)
  await link(b,s,1,next)
  assert.equal((await check(b,s)).rows[0].movement?.entry,next)
  await assert.rejects(link(b,s,2,after,'payment'),/after-close allocation/)
  await assert.rejects(link(b,s,3,cb,'cashback'),/after-close allocation/)
  await assert.rejects(act(b,s,{type:'attach-bill',bill:'nov'}),/cannot be recorded or attached/)
  assert.equal((await b.bill('nov')).paid,30_00);assert.equal((await b.bill('nov')).creditApplied,10_00)
  await b.restorable()
})

test('an unclear credit with a matching entry is linked, not posted; existing refund, real cashback, standalone fee and exact reward redemption stay separate',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(120_00,{day:'2026-11-05'}))
  const refunded=await b.run({type:'refund',account:'card',purchase,amount:20_00,day:'2026-11-12'})
  const reward=base('other-credit',10_00,'2026-11-15','REWARD POINTS REDEEMED')
  const s=source([charge(120_00),credit(20_00,'2026-11-12','other-credit'),credit(5_00,'2026-11-13','cashback'),fees(3_00),reward])
  await stage(b,s);await cover(b,s)
  await link(b,s,1,purchase)
  await assert.rejects(post(b,s,2,{...item('2026-11-12'),kind:'payment',funding:[{account:'bank',amount:20_00}]}),/could be this row/)
  await assert.rejects(link(b,s,2,refunded,'payment'),/classification/)
  await link(b,s,2,refunded,'refund')
  await post(b,s,3,{...item('2026-11-13'),kind:'cashback'})
  await post(b,s,4,{...item('2026-11-06'),kind:'fees'})
  const program={type:'reward-program',id:'reward-program:card',card:'card',name:'Synthetic rewards',statement:{points:100,value:10_00,minimumPoints:100}}
  await b.run({type:'reward-program',day:'2026-11-01',program})
  await b.run({type:'reward',card:'card',day:'2026-11-02',points:200,kind:'earn'})
  await assert.rejects(post(b,s,5,{...item('2026-11-15'),kind:'reward-credit',points:200}),/conversion rate/)
  await post(b,s,5,{...item('2026-11-15'),kind:'reward-credit',points:100})
  const r=await check(b,s),roll=await b.month('2026-11')
  assert.equal(r.matched.rows,5)
  assert.equal(roll.spend,103_00);assert.equal(roll.cashback,5_00);assert.equal(roll.refund,20_00);assert.equal(roll.rewardCredits,10_00);assert.equal(roll.income,0)
  assert.equal(await b.balance('card'),-88_00);assert.equal(await b.balance('bank'),100_000_00)
  await b.restorable()
})

test('billed EMI components group exactly into one V1 posting, not another purchase; mismatched group is rejected',async()=>{
  const b=await cardBook(),p=await b.run(spend(300_00,{day:'2026-10-10'}))
  await b.run(emi('p',p,300_00,2,'2026-10-11'))
  await b.run({type:'emi-convert',plan:'p',day:'2026-10-11'})
  const d='2026-11-05',s=source([base('emi',150_00,d,'EMI,PRIN'),base('fees',30_00,d,'EMI INT NBR'),base('fees',5_40,d,'GST ON EMI INTEREST')])
  await stage(b,s);await cover(b,s)
  const posting={...item(d),kind:'emi' as const,plan:'p',installment:'p:0'}
  const refs=[{row:'row:1',component:'principal' as const},{row:'row:2',component:'interest' as const},{row:'row:3',component:'interestGst' as const}]
  const added=await act(b,s,{type:'post',rows:refs,posting})
  const e=await b.ledger.entry(added+':posting')
  assert.equal(e?.kind,'emi-bill');assert.equal(e?.spend,35_40);assert.equal(e?.amount,185_40)
  assert.equal(await b.balance('card'),-185_40);assert.equal(await b.balance('emi:p'),-150_00)
  assert.equal((await b.month('2026-11')).spend,35_40)
  assert.equal((await check(b,s)).matched.movements,1);assert.equal((await check(b,s)).matched.rows,3)
  await act(b,s,{type:'clear',row:'row:2'})
  assert.equal((await check(b,s)).matched.rows,0,'a partially cleared group must never claim the full posting')
  const wrong=[{...refs[0],component:'fee' as const},...refs.slice(1)]
  await assert.rejects(act(b,s,{type:'link',rows:wrong,entry:e!.id,as:'emi'}),/printed issuer component/i)
  await assert.rejects(act(b,s,{type:'post',rows:refs,posting}),/could be this row|still active/)
  await act(b,s,{type:'link',rows:refs,entry:e!.id,as:'emi'})
  await act(b,s,{type:'record-bill'})
  assert.equal((await check(b,s)).status,'reconciled')
  await b.restorable()
})

test('rounding is an explicit separate adjustment; a Scapia-style subtotal gap is not rounding',async()=>{
  for(const rounding of [-13,100]){
    const b=await cardBook(),s=source([charge(100_00)],{printed:{totalDue:100_00+rounding,minimumDue:8_00}},'card',rounding)
    await stage(b,s);await cover(b,s);await post(b,s,1,expense())
    await assert.rejects(act(b,s,{type:'record-bill'}),/exact issuer rounding/)
    await assert.rejects(act(b,s,{type:'record-bill',rounding:-rounding}),/exact issuer rounding/)
    const id=await act(b,s,{type:'record-bill',rounding})
    const bill=await b.bill(id+':bill')
    const e=await b.ledger.entry(id+':bill-post')
    assert.equal(bill.total,100_00+rounding);assert.equal(bill.roundingDelta,rounding)
    assert.equal(e?.kind,'statement-rounding');assert.equal(e?.day,cycle.close)
    assert.equal((await b.month('2026-11')).spend,100_00);assert.equal((await b.month('2026-11')).cashOut,0)
    assert.equal((await check(b,s)).status,'reconciled')
    await b.restorable()
  }
  const b=await cardBook(),s=source([charge(100_00)],{issuer:'scapia',printed:{cashWithdrawal:0,feesAndInterest:0,totalDebits:100_01,totalDue:100_01}})
  await stage(b,s);await cover(b,s);await post(b,s,1,expense())
  const r=await check(b,s)
  assert.deepEqual(r.flags,['source-difference','closing-difference','bill-unlinked'])
  await assert.rejects(act(b,s,{type:'record-bill',rounding:1}),/isolated difference/)
  assert.equal(await b.balance('card'),-100_00)
  await b.restorable()
})

test('two offsetting unlinked movements, a changed prior balance or skipped row do not get a false green status',async()=>{
  const b=await cardBook(),s=source([charge(100_00),charge(20_00,'2026-11-12')])
  await stage(b,s);await cover(b,s);await post(b,s,1,expense())
  await act(b,s,{type:'dismiss',row:'row:2',mode:'defer',reason:'Get receipt'})
  await act(b,s,{type:'dismiss',row:'row:2',mode:'skip',reason:'Original missing'})
  const extra=await b.run(spend(30_00,{day:'2026-11-11'}));await b.run(pay(10_00,'2026-11-17'))
  const r=await check(b,s)
  assert.equal(r.ledger?.closingDifference,0);assert.equal(r.ledger?.unmatched.length,2)
  assert.ok(r.flags.includes('unmatched-ledger'));assert.equal(r.rows[1].status,'skipped')
  await assert.rejects(act(b,s,{type:'record-bill'}),/cannot be recorded/)
  await b.run({type:'adjustment',day:'2026-10-28',account:'card',amount:-5_00,label:'Prior balance difference'})
  assert.equal((await check(b,s)).ledger?.previousDifference,-5_00)
  await b.run({type:'delete',entry:extra,day:on})
  assert.equal((await check(b,s)).ledger?.unmatched.length,1,'a same-day bookkeeping cancellation nets out of the unmatched list')
  await b.restorable()
})

test('a corrected or restored movement does not silently relink; association removal leaves the money alone',async()=>{
  const b=await cardBook(),s=source([charge(100_00)])
  await stage(b,s);await cover(b,s)
  const operation=await post(b,s,1,expense()),first=operation+':posting'
  const bill=await act(b,s,{type:'record-bill'})
  const billId=bill+':bill'
  await b.run({type:'delete',id:'deleting',entry:first,day:on})
  assert.equal((await check(b,s)).rows[0].changed,'cancelled')
  assert.notEqual((await check(b,s)).status,'reconciled')
  await b.run({type:'restore',id:'coming-back',entry:first,day:'2026-12-23'})
  assert.equal((await check(b,s)).rows[0].changed,'replaced')
  await act(b,s,{type:'clear',row:'row:1'})
  assert.equal(await b.balance('card'),-100_00)
  await assert.rejects(post(b,s,1,expense()),/could be this row|still active/)
  await link(b,s,1,'coming-back:restored')
  assert.equal((await check(b,s)).status,'reconciled')
  await act(b,s,{type:'detach-bill'})
  assert.equal((await b.ledger.document<Statement>(billId))?.total,100_00)
  await act(b,s,{type:'attach-bill',bill:billId})
  await b.run({type:'statement-withdraw',day:on,statement:billId})
  assert.equal((await check(b,s)).bill?.status,'withdrawn')
  assert.ok((await check(b,s)).flags.includes('bill-changed'))
  await b.restorable()
})

test('cross-source duplicates are blocked even with a manually selected close; a split card charge can match its separate legs',async()=>{
  const b=await cardBook();await b.account('other','card')
  const id=await b.run(spend(150_00,{day:'2026-11-05',funding:[{account:'card',amount:80_00},{account:'other',amount:70_00}]}))
  const s=source([charge(80_00)],{period:{statementDate:cycle.close}})
  const other=source([charge(70_00)],{period:{statementDate:cycle.close}},'other')
  const same=source([charge(80_00)],{period:{statementDate:cycle.close}})
  for(const x of [s,other,same])await stage(b,x)
  await cover(b,s);await link(b,s,1,id)
  await cover(b,other);await link(b,other,1,id)
  await assert.rejects(cover(b,same),/another import/i)
  await assert.rejects(stage(b,source([charge(80_00)])),/already covers/)
  assert.equal((await check(b,s)).matched.charges,80_00);assert.equal((await check(b,other)).matched.charges,70_00)
  assert.equal((await b.month('2026-11')).spend,150_00)
  await b.restorable()
})

test('restore rejects independently authenticated but edited decisions, missing atomic audit and invalid operation linkage',async()=>{
  const b=await cardBook(),s=source([charge(100_00)])
  await stage(b,s);await cover(b,s)
  const posted=await post(b,s,1,expense())
  await act(b,s,{type:'record-bill'})
  const doc=b.adapter.records.get('documents')!,ops=b.adapter.records.get('operations')!
  const key=reviewId(s.id),original=doc.get(key) as StatementReconciliation
  const bad=structuredClone(original);bad.decisions=[]
  doc.set(key,bad)
  await assert.rejects(b.restorable(),/differs from its confirmed decision history/)
  doc.set(key,original)
  const key2=posted+':posting',child=ops.get(key2) as Operation
  ops.set(key2,{...child,revision:child.revision!+1})
  await assert.rejects(b.restorable(),/exact atomic child/)
  ops.set(key2,child)
  const parent=ops.get(posted) as Operation,command=parent.command as StatementReviewCommand
  const fake={...command,expectedRevision:command.expectedRevision+1}
  ops.set(posted,{...parent,command:fake,fingerprint:await digest(new TextEncoder().encode(canonical({cmd:fake})))})
  await assert.rejects(b.restorable(),/review operation or revision/)
  ops.set(posted,parent)
  await b.restorable()
})

test('a matching card charge in the adjacent ledger cycle warns instead of permitting a duplicate',async()=>{
  const b=await cardBook()
  const existing=await b.run(spend(700_90,{day:'2026-10-29',label:'Fictional merchant'}))
  await b.run({type:'statement',id:'oct-op',day:on,statement:{id:'oct',name:'October',card:'card',start:'2026-10-01',close:'2026-10-31',due:'2026-11-13',total:700_90,minimum:0,rounding:false}})
  const s=source([charge(700_90,'2026-10-29','Fictional merchant',{postedDay:'2026-11-03'})])
  await stage(b,s);await cover(b,s)
  const v=await b.ledger.statementReview(s.id)
  const candidates=await b.ledger.statementCandidates(s.id,v.revision,[{row:'row:1'}])
  assert.equal(candidates.status,'uncertain');assert.equal(candidates.items[0].entry.id,existing);assert.equal(candidates.items[0].unavailable,'outside-cycle')
  await assert.rejects(post(b,s,1,expense('2026-11-03')),/printed transaction date/)
  await assert.rejects(post(b,s,1,expense('2026-10-29')),/older recorded bill/)
  await assert.rejects(link(b,s,1,existing),/older recorded bill/)
  await b.run({type:'bill-link',entry:existing,nextCycle:['card'],day:on})
  await assert.rejects(link(b,s,1,existing),/older recorded bill/,'an older bill without a PDF remains protected even if the entry was moved')
  assert.equal(await b.balance('card'),-700_90);assert.equal((await b.month('2026-10')).spend,700_90)
  await b.restorable()
})

test('a standalone interest line cannot be duplicated if an existing billed EMI could already contain it',async()=>{
  const b=await cardBook(),p=await b.run(spend(300_00,{day:'2026-10-10'}))
  await b.run(emi('p',p,300_00,2,'2026-10-11'))
  await b.run({type:'emi-convert',plan:'p',day:'2026-10-11'})
  const day='2026-11-05'
  const posted=await b.run({type:'emi-bill',day,plan:'p',installment:'p:0',actual:{day,principal:150_00,interest:15_00,interestGst:2_70,fee:0,feeGst:0,adjustment:0}})
  const s=source([base('emi',150_00,day,'EMI PRIN NBR 12345 1/2'),base('fees',15_00,day,'EMI INT NBR 12345 1/2'),base('fees',2_70,day,'GST ON EMI INTEREST')])
  await stage(b,s);await cover(b,s)
  await assert.rejects(post(b,s,2,{...item(day),kind:'fees'}),/classification|EMI may already include/)
  const rows=[{row:'row:1',component:'principal' as const},{row:'row:2',component:'interest' as const},{row:'row:3',component:'interestGst' as const}]
  const wrong=[refsSwap(rows[0],'interest' as const),refsSwap(rows[1],'principal' as const),rows[2]]
  const view=await b.ledger.statementReview(s.id)
  await assert.rejects(b.ledger.statementCandidates(s.id,view.revision,wrong,'emi'),/printed issuer component/)
  await act(b,s,{type:'link',rows,entry:posted,as:'emi'})
  assert.equal((await check(b,s)).matched.movements,1);assert.equal((await b.month('2026-11')).spend,17_70)
  await b.restorable()
})
const refsSwap=(x:{row:string},component:'principal'|'interest')=>({row:x.row,component})

test('an existing verified rounding posting is not recreated on attachment, and its provenance remains explicit',async()=>{
  const b=await cardBook(),s=source([charge(100_00)],{printed:{totalDue:99_87}},'card',-13)
  await stage(b,s);await cover(b,s);await post(b,s,1,expense())
  const args={...cycle,id:'nov',name:'November',card:'card',minimum:0,total:99_87,rounding:true}
  await b.run({id:'manual-rounding',type:'statement',day:on,statement:args})
  await act(b,s,{type:'attach-bill',bill:'nov'})
  let r=await check(b,s)
  assert.notEqual(r.status,'reconciled');assert.ok(r.flags.includes('bill-rounding-unconfirmed'))
  await act(b,s,{type:'detach-bill'})
  await act(b,s,{type:'attach-bill',bill:'nov',rounding:-13})
  r=await check(b,s);assert.equal(r.status,'reconciled')
  assert.equal((await b.ledger.movements('card',cycle.start,cycle.close)).filter(e=>e.kind==='statement-rounding').length,1)
  assert.equal((await b.bill('nov')).roundingEntry,'manual-rounding')
  await b.restorable()
})

test('seeded permutations leave exactly the same card debt, spend and cash flow across review order and equal source rows',async()=>{
  for(let seed=1;seed<=12;seed++){
    const rng=random(seed),b=await cardBook(),int=(max:number)=>Math.floor(rng()*max)
    const debit=65_000+int(999),creditAmt=24_000+int(99),before=130_000+int(99)
    await b.run(spend(before,{day:'2026-10-17'}))
    const rows=[charge(debit),charge(debit),credit(creditAmt,cycle.close),fees(25+int(775)),credit(19+int(490),'2026-11-27','cashback')]
    const total=before+rows.reduce((n,r)=>n+(r.direction==='charge'?r.amount:-r.amount),0)
    const rounding=[0,0,13,-13,100,-100][int(6)],minimum=100+int(200)
    const s=source(rows,{printed:{previousBalance:before,totalDue:total+rounding,minimumDue:minimum}})
    const old=await b.run(spend(debit,{day:rows[0].day,time:'10:12',label:rows[0].description}))
    await stage(b,s);await cover(b,s);await link(b,s,1,old)
    // An already-claimed equal purchase is not permission to collapse row 2.
    const order=[1,2,3,4].map(row=>({row,order:rng()})).sort((a,b)=>a.order-b.order).map(x=>x.row)
    for(const i of order){
      const row=rows[i]
      const meta=item(row.day,row.description)
      if(row.kind==='purchase')await post(b,s,i+1,{...meta,kind:'purchase',category:'food'})
      if(row.kind==='payment')await post(b,s,i+1,{...meta,kind:'payment',funding:[{account:'bank',amount:row.amount}]})
      if(row.kind==='fees')await post(b,s,i+1,{...meta,kind:'fees'})
      if(row.kind==='cashback')await post(b,s,i+1,{...meta,kind:'cashback'})
    }
    const id=await act(b,s,{type:'record-bill',...(rounding?{rounding}:{})})
    const paid=int(24_000)
    if(paid>0)await b.run(pay(paid,'2026-12-05',{statement:id+':bill'}))
    const r=await check(b,s),nov=await b.month('2026-11')
    assert.equal(r.status,'reconciled','Seed '+seed);assert.equal(r.bill?.remaining,total+rounding-paid)
    assert.equal(await b.balance('card'),paid-total-rounding);assert.equal(await b.balance('bank'),100_000_00-creditAmt-paid)
    assert.equal(nov.spend,debit*2+rows[3].amount);assert.equal(nov.cashback,rows[4].amount);assert.equal(nov.cashOut,creditAmt)
    await b.restorable()
  }
})

test('restoring the original PDF posting after it was explicitly replaced cannot double post the row',async()=>{
  const b=await cardBook(),s=source([charge(145_21)])
  await stage(b,s);await cover(b,s)
  const one=(await post(b,s,1,expense()))+':posting'
  await b.run({type:'delete',entry:one,day:on})
  await act(b,s,{type:'clear',row:'row:1'})
  const two=(await post(b,s,1,expense()))+':posting'
  await assert.rejects(b.run({type:'restore',entry:one,day:on}),/already replaced/)
  assert.equal(await b.balance('card'),-145_21)
  await b.restorable()
  await b.run({type:'delete',entry:two,day:on})
  const reactivated=await b.run({type:'restore',entry:one,day:on})
  assert.equal(await b.balance('card'),-145_21)
  await act(b,s,{type:'clear',row:'row:1'})
  await link(b,s,1,reactivated+':restored')
  assert.equal((await check(b,s)).matched.movements,1)
  await b.restorable()
})

test('a user-entered cycle can be corrected only after the source-created money and associations are taken back',async()=>{
  const b=await cardBook(),s=source([charge(95_90)],{period:{due:cycle.due}})
  await stage(b,s);await cover(b,s)
  const initial=await post(b,s,1,expense())
  const corrected={...cycle,close:'2026-11-29'}
  await assert.rejects(cover(b,s,corrected),/Remove the active decisions/)
  await act(b,s,{type:'clear',row:'row:1'})
  await assert.rejects(cover(b,s,corrected),/Take back any active postings/)
  await b.run({type:'delete',entry:initial+':posting',day:on})
  await cover(b,s,corrected)
  const v=await b.ledger.statementReview(s.id)
  assert.deepEqual(v.review?.cycle,corrected)
  assert.deepEqual(v.source.data.period,{due:cycle.due})
  assert.equal(await b.balance('card'),0)
  await b.restorable()
})

test('an active staged import blocks overlapping evidence; discarding the unposted source preserves it and valid history restores',async()=>{
  const b=await cardBook(),otherCycle={start:'2026-11-25',close:'2026-12-15',due:'2026-12-27'}
  const first=source([charge(100_00,'2026-11-27')]),second=source([charge(100_00,'2026-11-27')],{period:otherCycle})
  await stage(b,second)
  await assert.rejects(stage(b,first),/overlapping PDF/)
  const discard=await b.run({type:'statement-import-discard',day:on,importId:second.id})
  assert.deepEqual(await b.ledger.document(second.id),{...second,discarded:{day:on,operation:discard}})
  assert.equal(await b.balance('card'),0)
  await assert.rejects(cover(b,second,otherCycle),/active staged source/)
  await stage(b,first)
  await cover(b,first)
  await post(b,first,1,expense('2026-11-27'))
  await act(b,first,{type:'record-bill'})
  await assert.rejects(b.run({type:'statement-import-discard',day:on,importId:first.id}),/confirmed review/)
  await assert.rejects(stage(b,source([charge(100_00,'2026-11-27')],{period:otherCycle})),/overlapping PDF/)
  assert.equal((await check(b,first)).status,'reconciled')
  assert.equal(await b.balance('card'),-100_00)
  const analytics=await readCardAnalytics(b.ledger,{mode:'billing',month:'2026-11',card:'card',today:on})
  assert.deepEqual(analytics.sources.map(s=>s.id),[first.id])
  await b.restorable()
  const ops=b.adapter.records.get('operations')!,op=ops.get(discard)
  ops.delete(discard)
  await assert.rejects(b.restorable(),/missing a later audit operation/)
  ops.set(discard,op)
  await b.restorable()
  // If a recorded archive falsely moves the next stage before the discard,
  // both immutable source documents still exist but the history is illegal.
  const prior=op as Operation,stageOp=[...ops.values()].find(value=>{
    const cmd=(value as Operation).command
    return cmd?.type==='statement-import'&&cmd.staged.id===first.id
  }) as Operation
  ops.set(discard,{...prior,revision:stageOp.revision})
  ops.set(stageOp.command!.id,{...stageOp,revision:prior.revision})
  try{await assert.rejects(b.restorable(),/overlapping PDF/)}
  finally{ops.set(discard,prior);ops.set(stageOp.command!.id,stageOp)}
  assert.equal(await b.balance('card'),-100_00)
  assert.equal((await check(b,first)).status,'reconciled')
  await b.restorable()
})

test('explicitly moved EMI belongs to its recorded destination across a gap, without moving unrelated transactions or subtracting a prior deferral twice',async()=>{
  for(const adjacent of [false,true]){
    const b=await cardBook(),purchase=await b.run(spend(300_00,{day:'2026-10-05'}))
    await b.run(emi('delayed',purchase,300_00,2,'2026-10-05'))
    await b.run({type:'emi-convert',plan:'delayed',day:'2026-10-06'})
    const entry=await b.run({type:'emi-bill',plan:'delayed',installment:'delayed:0',day:'2026-10-28',actual:posting('2026-10-28',150_00)})
    const unrelated=await b.run(spend(25_00,{day:'2026-10-29'}))
    if(adjacent)await b.run({type:'statement',day:on,statement:{id:'oct',name:'October',card:'card',start:'2026-10-01',close:'2026-10-31',due:'2026-11-18',total:25_00,minimum:0,rounding:false}})
    await b.run({type:'statement',day:on,statement:{id:'nov',name:'November',card:'card',...cycle,total:175_00,minimum:0,rounding:false}})
    await b.run({type:'bill-link',entry,day:on,nextCycle:['card']})
    await b.run({type:'bill-link',entry,day:on,statement:'nov'})
    const s=source([base('emi',150_00,'2026-11-01','EMI PRIN NBR 68689 1/2')],{printed:{previousBalance:25_00,totalDue:175_00}})
    await stage(b,s);await cover(b,s)
    const v=await b.ledger.statementReview(s.id)
    const refs=[{row:'row:1',component:'principal' as const}]
    const candidates=await b.ledger.statementCandidates(s.id,v.revision,refs,'emi')
    assert.deepEqual(candidates.items.map(x=>[x.entry.id,x.unavailable]),[[entry,undefined]])
    assert.deepEqual(v.report.ledger?.unmatched.map(x=>x.entry),[entry])
    assert.equal(v.report.ledger?.previousSigned,-25_00)
    assert.equal(v.report.ledger?.previousDifference,0)
    assert.equal(v.report.ledger?.closingSigned,-175_00)
    await act(b,s,{type:'link',rows:refs,entry,as:'emi'})
    await act(b,s,{type:'attach-bill',bill:'nov'})
    assert.equal((await check(b,s)).status,'reconciled')
    const analytics=await readCardAnalytics(b.ledger,{mode:'billing',month:'2026-11',card:'card',today:on})
    assert.equal(summarizeCardActivity(analytics.current,{},7).totals.emiPrincipal,150_00)
    assert.equal(summarizeCardActivity(analytics.previous,{},7).totals.emiPrincipal,0)
    assert.ok(!analytics.current.movement.some(x=>x.id===unrelated))
    assert.equal(await b.balance('card'),-175_00)
    await b.restorable()
  }
})

test('canceled rounding stays auditable but does not block a corrected PDF on the same close',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(100_00,{day:'2026-11-09'}))
  const obsolete=await b.run({type:'statement',day:on,statement:{id:'obsolete',name:'Old November bill',card:'card',...cycle,total:100_60,minimum:0,rounding:true}})
  const withdrawn=await b.run({type:'statement-withdraw',day:on,statement:'obsolete'})
  assert.equal((await b.ledger.entry(obsolete))?.kind,'statement-rounding')
  assert.equal((await b.ledger.entry(withdrawn))?.roundingUndo,true)
  const s=source([charge(100_00,'2026-11-09')])
  await stage(b,s);await cover(b,s);await link(b,s,1,purchase)
  const projected=await b.ledger.statementReview(s.id)
  assert.deepEqual(projected.report.flags,['bill-unlinked'])
  assert.deepEqual(projected.report.ledger?.unmatched,[])
  assert.equal(projected.billOption?.state,'record')
  await act(b,s,{type:'record-bill'})
  assert.equal((await check(b,s)).status,'reconciled')
  assert.equal(await b.balance('card'),-100_00)
  await b.restorable()
})

test('an unclear credit is recorded as what its owner says it is, but never an EMI conversion or a reversed benefit',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(500_00,{day:'2026-11-05'}))
  const s=source([charge(500_00),credit(200_00,'2026-11-10','other-credit'),credit(50_00,'2026-11-12','other-credit'),credit(25_00,'2026-11-14','other-credit'),
    base('purchase',90_00,'2026-11-16','PLATFORM FEE'),base('other-credit',10_00,'2026-11-18','EMI CONVERSION CREDIT'),base('other-credit',11_00,'2026-11-19','CASHBACK REVERSAL')])
  await stage(b,s);await cover(b,s);await link(b,s,1,purchase)
  await post(b,s,2,{...item('2026-11-10'),kind:'payment',funding:[{account:'bank',amount:200_00}]})
  await post(b,s,3,{...item('2026-11-12'),kind:'refund',purchase})
  await post(b,s,4,{...item('2026-11-14'),kind:'cashback'})
  await post(b,s,5,{...item('2026-11-16'),kind:'fees'})
  await assert.rejects(post(b,s,6,{...item('2026-11-18'),kind:'cashback'}),/classification/)
  await assert.rejects(post(b,s,7,{...item('2026-11-19'),kind:'cashback'}))
  const roll=await b.month('2026-11')
  assert.deepEqual([roll.spend,roll.refund,roll.cashback,roll.income],[540_00,50_00,25_00,0])
  assert.equal(await b.balance('card'),-315_00);assert.equal(await b.balance('bank'),99_800_00)
  await b.restorable()
})
/** A card added late, with the balance the bank shows that day. */
async function lateCard(opening:number,day='2026-12-20'){
  const b=new Book();await b.account('bank','bank',100_000_00)
  await b.run({type:'account',day,account:{type:'account',id:'card',name:'Fictional card',kind:'card',balance:0,limit:500_000_00},opening:-opening})
  return b
}
/** What the review's Move opening balance button saves. */
async function moveOpening(b:Book,s:StatementImport,view?:Awaited<ReturnType<Book['ledger']['statementReview']>>,id=openingMove+(++serial)){
  const {report,revision}=view??await b.ledger.statementReview(s.id),o=report.opening!
  const changes=[...o.days.map(x=>({day:x.day,amount:-x.amount})),...(o.before?.amount?[o.before]:[])]
  await b.run({type:'batch',id,day:on,expectedRevision:revision,postings:changes.map((x,i)=>({type:'adjustment' as const,id:id+':'+i,day:x.day,label:'Opening balance moved',account:'card',amount:x.amount}))})
}
test('a card added with today’s dues cannot count its last statement twice; moving the opening balance settles both statements',async()=>{
  const b=await lateCard(800_00)
  const now=source([charge(500_00),charge(300_00,'2026-11-20'),credit(200_00,'2026-11-10')],{printed:{previousBalance:200_00,totalDue:800_00}})
  await stage(b,now);await cover(b,now)
  const before=await check(b,now)
  assert.equal(before.status,'needs-attention');assert.ok(before.flags.includes('later-opening'))
  assert.deepEqual(before.opening,{days:[{day:'2026-12-20',amount:-800_00}],corrections:[],before:{day:'2026-10-31',balance:-200_00,amount:-200_00}})
  await assert.rejects(post(b,now,1,expense()),/opening balance of -₹800\.00 is dated 20 Dec 2026/)
  assert.equal(await b.balance('card'),-800_00)
  await moveOpening(b,now)
  assert.equal((await check(b,now)).opening,undefined);assert.equal(await b.balance('card'),-200_00)
  await post(b,now,1,expense());await post(b,now,2,{...expense('2026-11-20')})
  await post(b,now,3,{...item('2026-11-10'),kind:'payment',funding:[{account:'bank',amount:200_00}]})
  await act(b,now,{type:'record-bill'})
  assert.equal(await b.balance('card'),-800_00,'the bank’s figure, once');assert.equal((await check(b,now)).status,'reconciled')
  // The statement before it moves the same balance one cycle further back.
  const earlier={start:'2026-10-01',close:'2026-10-31',due:'2026-11-19'}
  const old=source([charge(200_00,'2026-10-12')],{period:earlier,printed:{previousBalance:0,totalDue:200_00}})
  await stage(b,old);await cover(b,old,earlier)
  await assert.rejects(post(b,old,1,expense('2026-10-12')),/opening balance/)
  await moveOpening(b,old);await post(b,old,1,expense('2026-10-12'));await act(b,old,{type:'record-bill'})
  assert.equal((await check(b,old)).status,'reconciled');assert.equal((await check(b,now)).status,'reconciled')
  assert.equal(await b.balance('card'),-800_00);assert.equal((await b.month('2026-11')).spend,800_00)
  await b.restorable()
})
test('a card added in the middle of a cycle, and one whose complete figures give the balance before it, start before it too',async()=>{
  const b=await lateCard(500_00,'2026-11-15'),s=sliceSource([[500_00,'2026-11-05'],[300_00,'2026-11-20']])
  await stage(b,s);await cover(b,s)
  assert.deepEqual((await check(b,s)).opening?.before,{day:'2026-10-31',balance:0,amount:0,derived:true})
  await assert.rejects(post(b,s,1,expense()),/opening balance/);await post(b,s,2,expense('2026-11-20'))
  await moveOpening(b,s);await post(b,s,1,expense())
  const r=await check(b,s);assert.deepEqual([r.ledger?.unmatched.length,r.ledger?.closingDifference,r.opening],[0,0,undefined])
  assert.deepEqual(r.flags,['bill-unlinked']);assert.equal(await b.balance('card'),-800_00)
  await b.restorable()
})
test('a statement that was not read in full never works out its own previous balance',async()=>{
  const b=await lateCard(800_00)
  const partial=source([charge(500_00),charge(300_00,'2026-11-20')]);delete partial.data.printed.previousBalance
  const missing=sliceSource([[500_00,'2026-11-05']],800_00)
  for(const s of [partial,missing]){
    await stage(b,s);await cover(b,s)
    const {opening}=await check(b,s);assert.deepEqual([opening?.days.length,opening?.before],[1,undefined])
    await b.run({type:'statement-import-discard',day:on,importId:s.id})
  }
})
test('moving the opening balance shows the balance that results, and only one of two open tabs can save it',async()=>{
  const b=await lateCard(800_00);await b.run(spend(50_00,{day:'2026-10-20'}))
  const s=source([charge(500_00)],{printed:{previousBalance:250_00,totalDue:750_00}});await stage(b,s);await cover(b,s)
  const first=await b.ledger.statementReview(s.id),second=await b.ledger.statementReview(s.id)
  assert.deepEqual(first.report.opening?.before,{day:'2026-10-31',balance:-250_00,amount:-200_00})
  await moveOpening(b,s,first,openingMove+'tab');await moveOpening(b,s,first,openingMove+'tab')
  assert.equal(await b.balance('card'),-250_00,'the same tab trying again saves nothing new')
  await assert.rejects(moveOpening(b,s,second),/changed/);assert.equal(await b.balance('card'),-250_00)
  await b.restorable()
})
test('corrections that cancel out hold no row; one left over offers both ways on',async()=>{
  const b=await cardBook(),s=source([charge(300_00)]);await stage(b,s);await cover(b,s)
  await b.run({type:'adjustment',day:'2026-12-10',account:'card',amount:-300_00})
  await assert.rejects(post(b,s,1,expense()),/delete the correction in Activity.*add the entry in Activity and link it here/)
  await b.run({type:'adjustment',day:'2026-12-11',account:'card',amount:300_00});await post(b,s,1,expense())
  assert.equal(await b.balance('card'),-300_00)
  const other=await cardBook(),t=source([charge(300_00)]);await stage(other,t);await cover(other,t)
  await other.run({type:'adjustment',day:'2026-12-10',account:'card',amount:-300_00})
  await link(other,t,1,await other.run(spend(300_00,{day:'2026-11-05'})));assert.equal(await other.balance('card'),-600_00)
  await b.restorable();await other.restorable()
})
test('a rounding saved on the bill is not confirmed by a statement whose figures already agree',async()=>{
  const b=await cardBook(),s=sliceSource([[100_00,'2026-11-05']])
  await stage(b,s);await cover(b,s);await post(b,s,1,expense())
  await b.run({type:'statement',day:on,statement:{...cycle,id:'nov',name:'November',card:'card',minimum:0,total:100_00,rounding:true}})
  const extra=await b.run(spend(20,{day:'2026-11-20'}))
  await b.run({type:'statement',day:on,statement:{...cycle,id:'nov',name:'November',card:'card',minimum:0,total:100_00,rounding:true}})
  assert.equal((await b.bill('nov')).roundingDelta,-20)
  await assert.rejects(act(b,s,{type:'attach-bill',bill:'nov',rounding:-20}),/does not match the printed rounding/)
  await b.run({type:'delete',day:on,entry:extra})
})
test('without any printed balance the two corrections can be typed in by hand',async()=>{
  const b=await lateCard(300_00),s=source([charge(300_00)]);delete s.data.printed.previousBalance;delete s.data.printed.totalDue
  await stage(b,s);await cover(b,s)
  const {opening}=await check(b,s);assert.equal(opening?.before,undefined);assert.equal(opening?.days.length,1)
  await b.run({type:'adjustment',day:'2026-12-20',account:'card',amount:300_00});await b.run({type:'adjustment',day:'2026-10-31',account:'card',amount:-50_00})
  assert.equal((await check(b,s)).opening,undefined);await post(b,s,1,expense());assert.equal(await b.balance('card'),-350_00)
  await b.restorable()
})
test('a later balance correction that may already hold a row stops it; a small unrelated one does not',async()=>{
  const b=await cardBook(),first=await b.run(spend(500_00,{day:'2026-11-05'}))
  await b.run({type:'reconcile',day:'2026-12-10',account:'card',reported:-800_00})
  const s=source([charge(500_00),charge(300_00,'2026-11-20')]);await stage(b,s);await cover(b,s);await link(b,s,1,first)
  await assert.rejects(post(b,s,2,expense('2026-11-20')),/balance correction of -₹300\.00 on 10 Dec 2026/)
  const wrong=(await b.ledger.movements('card','2026-12-10','2026-12-10'))[0]
  await b.run({type:'delete',day:on,entry:wrong.id});await post(b,s,2,expense('2026-11-20'))
  await act(b,s,{type:'record-bill'});assert.equal(await b.balance('card'),-800_00);assert.equal((await check(b,s)).status,'reconciled')
  await b.run({type:'adjustment',day:'2026-12-12',account:'card',amount:-5_00})
  const next=source([charge(80_00,'2026-12-03')],{period:{start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'},printed:{previousBalance:800_00,totalDue:880_00}})
  await stage(b,next);await cover(b,next,{start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'});await post(b,next,1,expense('2026-12-03'))
  await b.restorable()
})
test('the same small amount on two bills a few days apart is two charges, but the same-day same-merchant source row cannot repeat',async()=>{
  const b=await cardBook(),a=source([charge(20_00,'2026-11-29')]);await stage(b,a);await cover(b,a);await post(b,a,1,expense('2026-11-29'))
  const december={start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'}
  const s=source([charge(20_00,'2026-12-02'),charge(20_00,'2026-11-29','FICTIONAL GROCER',{postedDay:'2026-12-01'})],{period:december,printed:{previousBalance:20_00,totalDue:60_00}})
  await stage(b,s);await cover(b,s,december)
  await post(b,s,1,expense('2026-12-02'));assert.equal(await b.balance('card'),-40_00)
  await assert.rejects(post(b,s,2,expense('2026-12-01')),/printed transaction date/)
  await assert.rejects(post(b,s,2,expense('2026-11-29')),/earlier statement/)
  await b.restorable()
})
