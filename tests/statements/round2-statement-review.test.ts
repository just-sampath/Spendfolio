import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { readCardAnalytics } from '../../src/data/cards/card-analytics'
import { Ledger } from '../../src/data/core/repository'
import type { Operation } from '../../src/data/core/repository'
import { createVault, restoreVault } from '../../src/data/core/vault'
import type { Account, Statement } from '../../src/domain/core/model'
import { statementImportId } from '../../src/domain/statements/statement-import'
import type { StatementImport, StatementImportRow } from '../../src/domain/statements/statement-import'
import { hasReviewChanges, inlineKinds, reviewId } from '../../src/domain/statements/statement-reconciliation'
import type { ReviewAction, StatementReconciliation, StatementReviewCommand } from '../../src/domain/statements/statement-reconciliation'
import { cardBook, spend } from '../support/book'

const cycle={start:'2026-11-01',close:'2026-11-30',due:'2026-12-19'}
const on='2026-12-22',day='2026-11-05'
const purchaseTime='10:52'
let serial=0
const id=()=> 'round2-statement-'+ ++serial
function importOf(description:string,kind:StatementImportRow['kind']='purchase',amount=100_00,period:StatementImport['data']['period']=cycle):StatementImport{
  const sourceHash=(++serial).toString(16).padStart(64,'0')
  return {type:'statement-import',id:statementImportId(sourceHash),sourceHash,card:'card',stagedOn:on,reviewed:{},data:{
    version:1,issuer:'hdfc',currency:'INR',pages:['text'],period,issues:[],
    rows:[{id:'row:1',day,time:purchaseTime,description,amount,kind,direction:'charge',page:1,bucket:'transactions'}],
    printed:{previousBalance:0,totalDebits:amount,totalCredits:0,financeCharges:0,totalDue:amount,minimumDue:0},
  }}
}
const stage=(b:Ledger,s:StatementImport)=>b.command({type:'statement-import',id:id(),day:on,label:'Synthetic source',staged:s})
const build=async(b:Ledger,s:StatementImport,action:ReviewAction):Promise<StatementReviewCommand>=>
  ({type:'statement-review',id:id(),day:on,label:'Synthetic review',importId:s.id,expectedRevision:await b.adapter.revision(),action})
const act=async(b:Ledger,s:StatementImport,action:ReviewAction)=>b.confirmStatement(await build(b,s,action))
const confirm=(b:Ledger,s:StatementImport)=>act(b,s,{type:'cycle',cycle})
const dismiss=(b:Ledger,s:StatementImport)=>act(b,s,{type:'dismiss',row:'row:1',mode:'defer',reason:'Await issuer response'})
const discard=(b:Ledger,s:StatementImport)=>b.command({type:'statement-import-discard',id:id(),day:on,label:'Discard unposted source',importId:s.id})
const rows=[{row:'row:1'}],purchase={kind:'purchase' as const,day,time:purchaseTime,label:'Fictional debit',category:'food'}
const post=(b:Ledger,s:StatementImport)=>act(b,s,{type:'post',rows,posting:purchase})
const analytics=(b:Ledger)=>readCardAnalytics(b,{mode:'billing',month:'2026-11',card:'card',today:on})

test('payment-reversal debits cannot post or link as an expense, including the purchase classification already staged by an old importer',async()=>{
  for(const kind of ['other-charge','purchase'] as const){
    const book=await cardBook(),b=book.ledger,s=importOf('PAYMENT REVERSAL',kind)
    await stage(b,s);await confirm(b,s)
    assert.deepEqual(inlineKinds(s.data.rows[0]),[])
    const rev=await b.adapter.revision(),before=await book.balance('bank')
    await assert.rejects(post(b,s),/reversed card payment/)
    assert.equal(await b.adapter.revision(),rev)
    assert.equal(await b.month('2026-11'),undefined)
    assert.equal(await book.balance('bank'),before)
    assert.equal(await book.balance('card'),0)
    const manual=await book.run(spend(100_00,{day,label:'Unrelated real purchase'}))
    await assert.rejects(act(b,s,{type:'link',rows,entry:manual,as:'purchase'}),/reversed card payment/)
    const v=await b.statementReview(s.id)
    assert.equal(v.source.data.rows[0].amount,100_00)
    assert.deepEqual((await b.statementCandidates(s.id,v.revision,rows)).items,[])
    assert.equal(v.report.matched.rows,0)
    assert.equal((await b.month('2026-11'))?.spend,100_00)
    assert.equal(await book.balance('bank'),before)
    await book.restorable()
  }
})

async function openBook(b:Ledger){
  for(const [kind,opening] of [['bank',3000_00],['card',0]] as const)
    await b.command({type:'account',id:id(),day:'2026-01-01',label:kind,opening,account:{type:'account',id:kind,name:'Fictional '+kind,kind,balance:0,...(kind==='card'?{limit:15_000_00}:{})}})
}
const pass='entirely fictional statement-review audit test'
function resetDatabase(){Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})}

test('dates-only retirement releases confirmed cycle ownership before and after authenticated backup restore',async()=>{
  resetDatabase()
  const vault=await createVault(pass),b=new Ledger(vault)
  const old=importOf('FICTIONAL WRONG FILE','purchase',125_13,{due:cycle.due}),corrected=importOf('FICTIONAL CORRECT FILE')
  try{
    await openBook(b);await stage(b,old);const confirmation=await confirm(b,old)
    const oldRecord=await b.document<StatementReconciliation>(reviewId(old.id))
    await assert.rejects(stage(b,corrected),/reviewed source already covers/i)
    const kept=await discard(b,old)
    await assert.rejects(confirm(b,old),/active staged source/i)
    await assert.rejects(b.statementReview(corrected.id),/source is unavailable/i)
    assert.equal((await b.document<Account>('card'))?.balance,0)
    assert.equal((await b.document<Account>('bank'))?.balance,3000_00)
    assert.equal(await b.month('2026-11'),undefined)
    const afterDiscard=await analytics(b)
    assert.deepEqual(afterDiscard.scopes.choices,[])
    assert.deepEqual(afterDiscard.sources,[])
    await stage(b,corrected);await confirm(b,corrected);await post(b,corrected)
    await act(b,corrected,{type:'record-bill'})
    const sealed=await vault.backup(),restored=await restoreVault(sealed,pass,true)
    try{
      const next=new Ledger(restored),report=await analytics(next)
      assert.deepEqual(await next.document(old.id),{...old,discarded:{day:on,operation:kept}})
      assert.deepEqual(await next.document(reviewId(old.id)),oldRecord)
      assert.equal((await next.recorded(confirmation))?.type,'statement-review')
      assert.equal((await next.recorded(kept))?.type,'statement-import-discard')
      assert.deepEqual(report.sources.map(x=>x.id),[corrected.id])
      assert.deepEqual(report.scopes.choices.map(x=>x.importId),[corrected.id])
      assert.equal((await next.statementReview(corrected.id)).report.status,'reconciled')
      assert.equal((await next.document<Account>('card'))?.balance,-100_00)
      assert.equal((await next.document<Account>('bank'))?.balance,3000_00)
      assert.equal((await next.month('2026-11'))?.spend,100_00)
      await restored.backup()
    }finally{restored.lock(false)}
  }finally{vault.lock(false)}
})

test('authenticated retirement rejects reordered audit and does not retire a source with row decisions or posting origins',async()=>{
  const book=await cardBook(),b=book.ledger,s=importOf('FICTIONAL INCORRECT PDF')
  await stage(b,s);const confirmed=await confirm(b,s)
  const retired=await discard(b,s),ops=book.adapter.records.get('operations')!
  const op=ops.get(retired) as Operation,review=ops.get(confirmed) as Operation
  ops.set(retired,{...op,revision:review.revision})
  await assert.rejects(book.restorable(),/no active source at its audit revision/)
  ops.set(retired,op)
  const live=importOf('FICTIONAL CORRECTED PDF')
  await stage(b,live);await confirm(b,live);await dismiss(b,live)
  await assert.rejects(discard(b,live),/confirmed review/i)
  await post(b,live)
  await act(b,live,{type:'clear',row:'row:1'})
  await assert.rejects(discard(b,live),/confirmed review/i)
  await confirm(b,live)
  await assert.rejects(discard(b,live),/confirmed review/i)
  assert.equal(await book.balance('card'),-100_00)
  await book.restorable()
})

test('detaching an actual bill and reconfirming dates do not make its source eligible for retirement',async()=>{
  const book=await cardBook(),b=book.ledger,s=importOf('FICTIONAL MATCHED ALREADY')
  const original=await book.run(spend(100_00,{day,time:purchaseTime,label:'FICTIONAL MATCHED ALREADY'}))
  await stage(b,s);await confirm(b,s);await act(b,s,{type:'link',rows,entry:original,as:'purchase'})
  const record=await act(b,s,{type:'record-bill'})
  await assert.rejects(discard(b,s),/confirmed review/i)
  await act(b,s,{type:'detach-bill'});await act(b,s,{type:'clear',row:'row:1'})
  await assert.rejects(discard(b,s),/recorded a bill cannot be discarded/i)
  // Nothing but the proof of the recorded bill is left. The review still offers Undo, as the ledger does.
  const review=await b.document<StatementReconciliation>(reviewId(s.id))
  assert.deepEqual([review?.decisions,review?.origins,review?.bill],[[],[],undefined])
  assert.equal(hasReviewChanges(review),true)
  assert.equal((await b.statementUndo(s.id)).hasChanges,true)
  assert.equal(hasReviewChanges({...review!,undone:on}),false)
  await confirm(b,s)
  await assert.rejects(discard(b,s),/recorded a bill cannot be discarded/i)
  assert.equal((await b.document<Statement>(record+':bill'))?.total,100_00)
  assert.equal((await b.entry(original))?.spend,100_00)
  await book.restorable()
})
