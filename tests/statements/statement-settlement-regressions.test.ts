import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Statement } from '../../src/domain/core/model'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import type { StatementReconciliation } from '../../src/domain/statements/statement-reconciliation'
import { reviewId } from '../../src/domain/statements/statement-reconciliation'
import { cardBook, spend } from '../support/book'
import type { Ledger } from '../../src/data/core/repository'

const on='2026-12-24'
const cycles=[
  {start:'2026-09-01',close:'2026-09-30',due:'2026-10-19'},
  {start:'2026-10-01',close:'2026-10-31',due:'2026-11-19'},
  {start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'},
  {start:'2026-12-01',close:'2026-12-20',due:'2026-12-30'},
]
let n=0
function statement(previousBalance:number,amount:number,extras:StatementImportRow[]=[]):StatementImport{
  const sourceHash=(++n).toString(16).padStart(64,'0'),cycle=cycles[3]
  const debits=extras.filter(x=>x.direction==='charge').reduce((n,x)=>n+x.amount,0),credits=amount+extras.filter(x=>x.direction==='credit').reduce((n,x)=>n+x.amount,0)
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:on,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',period:{...cycle,statementDate:cycle.close},pages:['text'],issues:[],
    rows:[{id:'row:1',day:cycle.start,time:'00:02',amount,description:'PAYMENT RECEIVED',direction:'credit',kind:'payment',bucket:'transactions',page:1},...extras],
    printed:{previousBalance,totalDebits:debits,totalCredits:credits,financeCharges:0,totalDue:previousBalance+debits-credits,minimumDue:0},
  }}
}
async function change(l:Ledger,s:StatementImport,action:StatementSessionAction){
  const id='settle-'+ ++n
  await l.command({type:'statement-session',id,day:on,label:'Regression statement session',importId:s.id,expectedRevision:await l.adapter.revision(),action})
}
for(const [twoOlder,capped] of [[false,false],[true,false],[false,true]])test('a prior-bound midnight repayment also settles the next cumulative bill, with exact Undo'+(twoOlder?' (multiple older allocations)':capped?' (capped to remaining)':''),async()=>{
  const b=await cardBook(),l=b.ledger
  await b.run({type:'card-closing-preference',card:'card',nextBill:true})
  if(twoOlder){
    await b.run(spend(100000,{day:'2026-09-08',label:'Synthetic September purchase'}))
    await b.run({type:'statement',day:on,statement:{id:'sep',name:'September',card:'card',total:100000,minimum:0,rounding:false,...cycles[0]}})
  }
  await b.run(spend(twoOlder?400000:500000,{day:'2026-10-08',label:'Synthetic October purchase'}))
  await b.run({type:'statement',day:on,statement:{id:'oct',name:'October',card:'card',total:500000,minimum:0,rounding:false,...cycles[1]}})
  await b.run(spend(300000,{day:'2026-11-08',label:'Synthetic November purchase'}))
  const id=await b.run({type:'card-payment',day:'2026-11-30',time:'23:58',label:'PAYMENT RECEIVED',card:'card',funding:[{account:'bank',amount:200000}],statement:'oct'})
  assert.equal((await b.bill('oct')).paid,200000)
  await b.run({type:'statement',day:on,statement:{id:'nov',name:'November',card:'card',total:800000,minimum:0,rounding:false,...cycles[2]}})
  const extras:StatementImportRow[]=[]
  if(capped){
    await b.run(spend(300000,{day:'2026-12-04',time:'11:22',label:'Synthetic December purchase'}))
    await b.run({type:'card-payment',day:'2026-12-05',time:'10:04',label:'PAYMENT RECEIVED',card:'card',funding:[{account:'bank',amount:700000}],statement:'nov'})
    extras.push({id:'row:2',day:'2026-12-04',time:'11:22',amount:300000,description:'Synthetic December purchase',kind:'purchase',direction:'charge',bucket:'transactions',page:1},
      {id:'row:3',day:'2026-12-05',time:'10:04',amount:700000,description:'PAYMENT RECEIVED',kind:'payment',direction:'credit',bucket:'transactions',page:1})
  }
  const allocation=capped?100000:200000,octPaid=capped?500000:200000,priorPaid=capped?700000:0
  const old=await l.entry(id),bank=await b.balance('bank'),debt=await b.balance('card'),oldNov=await b.bill('nov')
  assert.equal(old?.statement,'oct')
  assert.deepEqual(old?.statementAllocations,twoOlder?[{id:'oct',amount:200000},{id:'sep',amount:100000}]:[{id:'oct',amount:200000}])
  assert.equal(oldNov.paid,priorPaid);assert.equal(oldNov.ledger,-800000)
  const s=statement(800000,200000,extras)
  await b.run({type:'statement-import',day:on,staged:s})
  const view=await l.statementReview(s.id),match=view.validation?.items.find(x=>x.row==='row:1')
  assert.equal(match?.status,'matched');assert.equal(match?.entry?.id,id)
  assert.equal(match?.settlement?.bill,'nov');assert.equal(match?.settlement?.amount,allocation)
  assert.equal((await b.bill('nov')).paid,priorPaid,'Validate must not settle anything')
  await change(l,s,{type:'add',rows:[],includeMatches:true})
  assert.equal((await b.bill('nov')).paid,priorPaid+allocation)
  assert.equal((await b.bill('nov')).ledger,-800000)
  assert.equal((await b.bill('oct')).paid,octPaid)
  assert.deepEqual((await l.entry(id))?.statementAllocations,[...old!.statementAllocations!,{id:'nov',amount:allocation}])
  assert.equal((await l.entry(id))?.statement,'nov')
  assert.equal((await l.statementReview(s.id)).validation?.items.find(x=>x.row==='row:1')?.settlement,undefined,'A confirmed payment must not offer another allocation')
  assert.equal(await b.balance('bank'),bank);assert.equal(await b.balance('card'),debt)
  await change(l,s,{type:'review',action:{type:'record-bill'}})
  const saved=await l.statementReview(s.id)
  assert.equal(saved.report.status,'reconciled')
  const idOfNew=(await l.document<StatementReconciliation>(reviewId(s.id)))!.bill!.id
  assert.equal((await l.document<Statement>(idOfNew))?.total,capped?200000:600000)
  const nBeforeUndo=await b.bill('nov')
  assert.equal(nBeforeUndo.paid,priorPaid+allocation)
  await b.restorable()
  await change(l,s,{type:'undo'})
  assert.deepEqual((await l.entry(id))?.statementAllocations,old?.statementAllocations)
  assert.equal((await l.entry(id))?.statement,'oct')
  assert.deepEqual(await b.bill('nov'),oldNov)
  assert.equal((await b.bill('oct')).paid,octPaid)
  assert.equal(await b.balance('bank'),bank);assert.equal(await b.balance('card'),debt)
  assert.ok((await l.document<Statement>(idOfNew))?.withdrawn)
  await b.restorable()
})
