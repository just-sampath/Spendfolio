/** Exact 7c4b1bef / tree 9b2d5676 review, with fictional statements only.
 * Seven red tests demonstrate six root failure families. Run from repo root:
 * node --import tsx --test tests/statement-recovery-adversarial-01.test.ts */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Plan, Statement } from '../../src/domain/core/model'
import type { ParsedStatement, StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementImportId } from '../../src/domain/statements/statement-import'
import { installmentChoices, installmentEvidence, conversionCandidates } from '../../src/domain/statements/statement-emi'
import { readStatementTaxChoices, statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardBook, emi, pay, posting, spend } from '../support/book'
import type { Book } from '../support/book'

const date='2026-12-24'
const oct:ReviewCycle={start:'2026-10-01',close:'2026-10-31',due:'2026-11-19'}
const nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
type Row=Pick<StatementImportRow,'day'|'description'|'amount'>&Partial<Omit<StatementImportRow,'id'|'day'|'description'|'amount'>>
let serial=8321
function source(rows:Row[],period:ReviewCycle=nov,extra:Partial<ParsedStatement>={}):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const debit=rows.reduce((x,r)=>x+(r.direction==='credit'?0:r.amount),0),credit=rows.reduce((x,r)=>x+(r.direction==='credit'?r.amount:0),0)
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:date,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],...extra,
    rows:rows.map((r,i)=>({id:'row:'+(i+1),direction:'charge',kind:'purchase',bucket:'transactions',page:1,...r})),
    printed:{previousBalance:0,totalDue:debit-credit,totalDebits:debit,totalCredits:credit,financeCharges:0,minimumDue:0,...extra.printed}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day:date})
const confirm=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({
  type:'statement-session',day:date,expectedRevision,importId:s.id,action:a,
}))
const view=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const record=(b:Book,id:string,c:ReviewCycle,total:number)=>b.run({
  type:'statement',day:date,statement:{id,name:id,card:'card',total,minimum:0,rounding:false,...c},
})
const terms={name:'Nova Electronics',booked:1_200_000,months:3,first:1,rateBps:0,fee:0,taxBps:1800}
const split={principal:400_000,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0}

test('a plausible counterpart cannot be moved to the next bill before it is resolved',async()=>{
  const b=await cardBook(),entry=await b.run(spend(54_000,{day:'2026-11-06',time:'20:00',label:'Cafe'}))
  const s=source([{day:'2026-11-06',time:'10:00',description:'Cafe',amount:54_000}]);await stage(b,s)
  const first=await view(b,s)
  assert.equal(first.validation?.items.find(x=>x.row==='row:1')?.status,'possible')
  const result=await confirm(b,s,{type:'move-next',entry}).then(()=>true,()=>false)
  const later=await view(b,s)
  assert.deepEqual({moved:result,closing:later.report.ledger?.closingSigned,duplicated:first.validation?.items.some(x=>x.status==='book-only'&&x.entry?.id===entry)},
    {moved:false,closing:-54_000,duplicated:false})
})

test('unsupported cash advance must not auto-select & atomically abort a valid missing purchase',async()=>{
  const b=await cardBook(),s=source([{day:'2026-11-10',time:'12:10',description:'Regular store',amount:30_000},
    {day:'2026-11-11',time:'12:10',description:'CASH ADVANCE ATM',amount:20_000}]);await stage(b,s)
  const eligible=(await view(b,s)).validation!.items.filter(x=>x.status==='missing'&&x.autoKind&&x.row)
  const result=await confirm(b,s,{type:'add',includeMatches:true,rows:eligible.map(x=>({row:x.row!,name:x.preset!.name,time:'12:10',category:'other'}))}).then(()=>true,()=>false)
  assert.deepEqual({eligible:eligible.map(x=>x.row),saved:result,account:await b.balance('card')},{eligible:['row:1'],saved:true,account:-30_000})
})

test('an unreadable, unreconciled earlier PDF is not evidence that it omitted a charge',async()=>{
  const b=await cardBook(),entry=await b.run(spend(50_000,{day:'2026-11-20',time:'14:10',label:'Older purchase'}))
  await b.run(spend(12_000,{day:'2026-11-13',time:'12:10',label:'Readable purchase'}));await record(b,'older-bill',nov,62_000)
  const old=source([{day:'2026-11-13',time:'12:10',description:'Readable purchase',amount:12_000}],nov,{
    pages:['text','unreadable'],issues:[{code:'unreadable-page',page:2}],printed:{totalDebits:62_000,totalDue:62_000},
  });await stage(b,old);await confirm(b,old,{type:'review',action:{type:'attach-bill',bill:'older-bill'}})
  const s=source([{day:'2026-11-20',time:'14:10',description:'Older purchase',amount:50_000}],dec,{printed:{previousBalance:62_000,totalDue:112_000}})
  await stage(b,s)
  const first=await view(b,s)
  const result=await confirm(b,s,{type:'review',action:{type:'link',as:'purchase',entry,rows:[{row:'row:1'}]}}).then(()=>true,()=>false)
  const bill=await b.bill('older-bill'),proof=await statementBillProof(b.ledger,bill)
  assert.deepEqual({status:first.validation?.items.find(x=>x.row==='row:1')?.status,linked:result,printed:bill.total,closing:proof.closing,movement:proof.rows.some(x=>x.entry===entry)},
    {status:'needs-you',linked:false,printed:62_000,closing:-62_000,movement:true})
})

test('a HDFC conversion credit cannot post a different identified loan installment',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(1_200_000,{day:'2026-11-03',label:'Nova Electronics'}))
  const s=source([{day:'2026-11-05',description:'EMI CONVERSION NBR 90113',amount:1_200_000,direction:'credit',kind:'refund'},
    {day:'2026-11-25',description:'EMI PRIN NBR 90113 1/3',amount:400_000,kind:'emi',time:'00:00'},
    {day:'2026-11-25',description:'EMI PRIN NBR 90114 1/3',amount:400_000,kind:'emi',time:'00:00'}],nov,
    {printed:{previousBalance:400_000,totalDue:0}})
  await stage(b,s)
  const result=await confirm(b,s,{type:'convert',terms,purchase,row:'row:1',time:'00:30',timeFilled:true,
    posting:{rows:[{row:'row:3',component:'principal'}],time:'00:00'}}).then(()=>true,()=>false)
  assert.deepEqual({converted:result,card:await b.balance('card'),plans:(await b.ledger.list<Plan>('plan')).map(p=>p.issuerLoan)},
    {converted:false,card:-1_200_000,plans:[]})
})

test('the explicit conversion flow must support the proven same-cycle unnumbered Slice first',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(1_200_000,{day:'2026-11-03',time:'10:00',label:'Nova Electronics'}))
  const s=source([{day:'2026-11-03',description:'Nova Electronics',amount:1_200_000,bucket:'spends'},
    {day:'2026-11-05',description:'REFUND NOVA ELECTRONICS',amount:1_200_000,direction:'credit',kind:'other-credit',bucket:'combinedCredits'},
    {day:'2026-11-25',description:'EMI: NOVA ELECTRONICS',amount:400_000,kind:'emi',time:'00:00',bucket:'emi'}],nov,
    {issuer:'slice',printed:{spends:1_200_000,combinedCredits:1_200_000,cashback:0,emi:400_000,interest:0,surcharge:0,minimumDue:0,totalDue:400_000}})
  await stage(b,s)
  const [,credit,actual]=s.data.rows
  assert.deepEqual(conversionCandidates(s,credit,[(await b.ledger.entry(purchase))!],[]).map(x=>x.id),[purchase])
  assert.equal(installmentEvidence(s,actual)?.index,undefined)
  // The available UI filters out all unnumbered actuals and sends convert
  // without posting. This exactly tests the two-step recovery of that route.
  await confirm(b,s,{type:'convert',row:credit.id,purchase,terms,time:'00:30',timeFilled:true})
  const options=installmentChoices(s,actual,await b.ledger.list<Plan>('plan'))
  const adopted=await confirm(b,s,{type:'adopt',openingChecked:true,terms:{...terms,reference:'NOVA ELECTRONICS'},posting:{rows:[{row:actual.id}],time:'00:00',components:split}}).then(()=>true,()=>false)
  const plans=await b.ledger.list<Plan>('plan')
  assert.deepEqual({offeredExisting:options.some(x=>x.plan.purchase===purchase),duplicated:adopted,plans:plans.length},
    {offeredExisting:true,duplicated:false,plans:1})
})

test('GST without a transaction reference cannot bind an equal interest two cycles back',async()=>{
  const b=await cardBook(),purchase=await b.run(spend(600_000,{day:'2026-10-02',time:'13:10',label:'October electronics'}))
  await b.run(emi('oct-regular',purchase,600_000,3,'2026-10-02'))
  await b.run({type:'emi-convert',day:'2026-10-03',plan:'oct-regular',manual:true,time:'09:00'})
  await b.run({type:'emi-bill',day:'2026-10-30',time:'00:00',manual:true,plan:'oct-regular',installment:'oct-regular:0',
    actual:posting('2026-10-30',200_000,{interest:20_247})})
  const s=source([{description:'IGST - VR1234 - RATE 18.0',day:'2026-11-30',time:'00:00',postedDay:'2026-12-04',amount:3644,kind:'fees'}],dec)
  await stage(b,s)
  const options=await readStatementTaxChoices(b.ledger,s,s.data.rows[0])
  const linked=await confirm(b,s,{type:'review',action:{type:'post',rows:[{row:'row:1'}],posting:{
    kind:'emi-tax',day:'2026-11-30',time:'00:00',label:'November GST',plan:'oct-regular',installment:'oct-regular:0',
  }}}).then(()=>true,()=>false)
  assert.deepEqual({offered:options.choices.map(x=>x.actual.day),linked,tax:(await b.plan('oct-regular')).installments[0].actual?.laterTax?.amount},
    {offered:[],linked:false,tax:undefined})
})

test('verified November closing repayment counts for November even if already counted for October',async()=>{
  const b=await cardBook()
  await b.run({type:'card-closing-preference',card:'card',day:date,nextBill:true})
  await b.run(spend(500_000,{day:'2026-10-20',time:'10:00',label:'October spend'}));await record(b,'oct',oct,500_000)
  await b.run(spend(300_000,{day:'2026-11-20',time:'10:00',label:'November spend'}))
  const payment=await b.run(pay(200_000,'2026-11-30',{label:'Bank repayment',time:'23:58',beforeClose:true}));await record(b,'nov',nov,800_000)
  const s=source([{description:'PAYMENT RECEIVED',day:'2026-12-01',time:'00:02',amount:200_000,direction:'credit',kind:'payment'}],dec,
    {printed:{previousBalance:800_000,totalDue:600_000}})
  await stage(b,s)
  const proposed=(await view(b,s)).validation?.items.find(x=>x.row==='row:1')?.settlement
  const before=await b.balance('bank')
  await confirm(b,s,{type:'add',includeMatches:true,rows:[]})
  const after=(await b.ledger.entry(payment))!.statementAllocations??[]
  const november=await b.bill('nov'),october=await b.bill('oct')
  assert.deepEqual({proposed:proposed?.bill,november:november.paid,october:october.paid,printed:november.total,targets:after.map(x=>x.id).sort(),bank:await b.balance('bank')},
    {proposed:'nov',november:200_000,october:200_000,printed:800_000,targets:['nov','oct'],bank:before})
  await b.restorable()
  await confirm(b,s,{type:'undo'})
  assert.equal((await b.bill('nov') as Statement).paid,0);assert.equal((await b.bill('oct')).paid,200_000);assert.equal(await b.balance('bank'),before)
  await b.restorable()
})
