/** Exact 0c6bc4b review, synthetic records only. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import type { ReviewCycle } from '../../src/domain/statements/statement-reconciliation'
import type { StatementSessionAction } from '../../src/domain/statements/statement-session'
import { statementImportId } from '../../src/domain/statements/statement-import'
import { statementBillProof } from '../../src/domain/statements/statement-reconciliation-work'
import { cardBook } from '../support/book'
import type { Book } from '../support/book'
const day='2026-12-24'
const nov:ReviewCycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const dec:ReviewCycle={start:'2026-12-01',close:'2026-12-19',due:'2026-12-30'}
let serial=49879
function source(description:string,period:ReviewCycle,previous=0,postedDay?:string):StatementImport {
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  const row:StatementImportRow={id:'row:1',day:nov.close,time:'22:15',description,direction:'charge',kind:'purchase',bucket:'transactions',page:1,amount:50000,...(postedDay?{postedDay}:{})}
  return {type:'statement-import',id:statementImportId(sourceHash),card:'card',sourceHash,stagedOn:day,reviewed:{defaultTime:'00:30'},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],rows:[row],
    printed:{previousBalance:previous,totalDue:previous+50000,totalDebits:50000,totalCredits:0,financeCharges:0,minimumDue:0}}}
}
const stage=(b:Book,s:StatementImport)=>b.run({type:'statement-import',staged:s,day})
const confirm=(b:Book,s:StatementImport,a:StatementSessionAction)=>b.adapter.revision().then(expectedRevision=>b.run({type:'statement-session',day,expectedRevision,importId:s.id,action:a}))
const view=(b:Book,s:StatementImport)=>b.ledger.statementReview(s.id)
const accepted=(p:Promise<string>)=>p.then(()=>true,e=>{console.error('rejected:',e.message);return false})
async function verify(secondAct:'add'|'link'){
  const b=await cardBook()
  const older=source('Cedar store',nov)
  await stage(b,older)
  await confirm(b,older,{type:'add',includeMatches:false,rows:[{row:'row:1',name:'Cedar store',category:'other',time:'22:15'}]})
  await confirm(b,older,{type:'review',action:{type:'record-bill'}})
  const oldBill=(await view(b,older)).report.bill!.id,oldEntry=(await view(b,older)).report.rows[0].movement!.entry
  await confirm(b,older,{type:'review',action:{type:'clear',row:'row:1'}})
  const earlier=await statementBillProof(b.ledger,await b.bill(oldBill))
  const late=source('Birch pharmacy',dec,50000,dec.start)
  await stage(b,late)
  const candidate=(await view(b,late)).validation?.items.find(x=>x.row==='row:1')
  const rev=await b.adapter.revision()
  const ok=await accepted(secondAct==='add'?confirm(b,late,{type:'add',includeMatches:true,rows:[]}):confirm(b,late,{type:'review',action:{type:'link',as:'purchase',entry:oldEntry,rows:[{row:'row:1'}]}}))
  const after=await statementBillProof(b.ledger,await b.bill(oldBill))
  console.error('prior source origin after Clear:',secondAct,candidate?.status,candidate?.entry?.label,'old close',earlier.closing,after.closing,'revision',rev,await b.adapter.revision())
  if(ok) await b.restorable()
  assert.deepEqual({ok,closing:after.closing,revision:await b.adapter.revision()},{ok:false,closing:earlier.closing,revision:rev})
}
test('clearing a prior posting decision must not let Confirm matches recycle its source-owned movement as a separate printed purchase',()=>verify('add'))
test('clearing a prior posting decision must not let Link existing recycle its source-owned movement as a separate printed purchase',()=>verify('link'))
