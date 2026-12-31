import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementImportId } from '../../src/domain/statements/statement-import'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardBook, spend } from '../support/book'
import type { Book } from '../support/book'

const day='2026-12-24', nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}, dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
let serial=622829
function source(name:string,period:ReviewCycle,previous=0,postedDay?:string):StatementImport {
  const sourceHash=(serial++).toString(16).padStart(64,'0')
  const row:StatementImportRow={id:'row:1',day:nov.close,time:'22:15',description:name,direction:'charge',kind:'purchase',bucket:'transactions',page:1,amount:50000,...(postedDay?{postedDay}:{})}
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],rows:[row],
    printed:{previousBalance:previous,totalDue:previous+50000,totalDebits:50000,totalCredits:0,financeCharges:0,minimumDue:0}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const act=async(b:Book,s:StatementImport,action:StatementSessionAction)=>b.run({type:'statement-session',day,expectedRevision:await b.adapter.revision(),importId:s.id,action})
const read=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const link=(b:Book,s:StatementImport,entry:string)=>act(b,s,{type:'review',action:{type:'link',as:'purchase',entry,rows:[{row:'row:1'}]}})
const verify=(b:Book,s:StatementImport)=>act(b,s,{type:'add',includeMatches:true,rows:[]})
async function purchase(b:Book){
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  return b.run(spend(50000,{day:nov.close,time:'22:15',label:'Cedar store'}))
}

for(const path of ['bulk','manual'] as const)test('source binding must survive Clear on a linked manual purchase ('+path+')',async()=>{
  const b=await cardBook(),entry=await purchase(b),old=source('Cedar store',nov)
  await stage(b,old);await link(b,old,entry);await act(b,old,{type:'review',action:{type:'record-bill'}})
  const id=(await read(b,old)).report.bill!.id
  await act(b,old,{type:'review',action:{type:'clear',row:'row:1'}})
  const prior=await statementBillProof(b.ledger,await b.bill(id))
  const late=source('Birch pharmacy',dec,50000,dec.start);await stage(b,late)
  const candidate=(await read(b,late)).validation!.items.find(x=>x.row==='row:1')!
  const revision=await b.adapter.revision()
  const accepted=await (path==='bulk'?verify(b,late):link(b,late,entry)).then(()=>true,()=>false)
  const after=await statementBillProof(b.ledger,await b.bill(id))
  if(accepted)await b.restorable()
  assert.deepEqual({status:candidate.status,accepted,after,revision:await b.adapter.revision()},{status:'missing',accepted:false,after:prior,revision})
})

test('a merely staged later PDF does not prevent verifying the older canonical printed row',async()=>{
  const b=await cardBook(),entry=await purchase(b),older=source('Cedar store',nov),later=source('Cedar store',dec,50000,dec.start)
  await stage(b,older);await stage(b,later)
  const olderStatus=(await read(b,older)).validation!.items.find(x=>x.row==='row:1')!.status
  const laterStatus=(await read(b,later)).validation!.items.find(x=>x.row==='row:1')!.status
  const olderAccepted=await link(b,older,entry).then(()=>true,()=>false)
  const laterAccepted=await link(b,later,entry).then(()=>true,()=>false)
  assert.deepEqual({olderStatus,laterStatus,olderAccepted,laterAccepted,card:await b.balance('card')},{olderStatus:'matched',laterStatus:'needs-you',olderAccepted:true,laterAccepted:false,card:-50000})
})

test('cleared recorded manual entry cannot move away from verified bill',async()=>{
  const b=await cardBook(),entry=await purchase(b),s=source('Cedar store',nov)
  await stage(b,s);await link(b,s,entry);await act(b,s,{type:'review',action:{type:'record-bill'}})
  const id=(await read(b,s)).report.bill!.id;await act(b,s,{type:'review',action:{type:'clear',row:'row:1'}})
  const before=await statementBillProof(b.ledger,await b.bill(id)),revision=await b.adapter.revision()
  assert.equal((await read(b,s)).validation!.items.some(x=>x.status==='book-only'&&x.entry?.id===entry),false)
  await assert.rejects(act(b,s,{type:'move-next',entry}))
  assert.equal(await b.adapter.revision(),revision)
  assert.deepEqual(await statementBillProof(b.ledger,await b.bill(id)),before)
  await b.restorable()
})

test('an unrelated unreserved book-only purchase can still be moved and restored',async()=>{
  const b=await cardBook(),s=source('Cedar store',nov)
  await b.run({type:'card-closing-preference',card:'card',day,nextBill:false})
  const entry=await b.run(spend(12300,{day:'2026-11-25',time:'10:28',label:'Unrelated shop'}))
  await stage(b,s)
  assert.ok((await read(b,s)).validation!.items.some(x=>x.status==='book-only'&&x.entry?.id===entry))
  await act(b,s,{type:'move-next',entry})
  assert.ok((await b.ledger.entry(entry))?.nextCycle?.includes('card'))
  assert.equal(await b.balance('card'),-12300)
  await b.restorable();await act(b,s,{type:'undo'})
  assert.ok(!(await b.ledger.entry(entry))?.nextCycle?.includes('card'))
  assert.equal(await b.balance('card'),-12300);await b.restorable()
})
