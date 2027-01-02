import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, Attachment, Entry, Plan, Statement, Rollup } from '../../src/domain/core/model'
import { canonical, remainingBill } from '../../src/domain/core/math'
import { planPurchase } from '../../src/domain/ledger/everyday'
import { finishWrite, startWrite } from '../../src/domain/ledger/write'
import { queryEvents, monthReports, monthRolls } from '../../src/data/core/queries'
import type { Filters } from '../../src/data/core/queries'
import { effective, shows, totals } from '../support/effective'
import { bill, emi, pay, posting, spend } from '../support/book'
import { digest, Ledger, stores } from '../../src/data/core/repository'
import type { Write } from '../../src/data/core/repository'
import { BackupCheckError, createVault, database, LINE_LIMIT, request, restoreVault, unlockVault } from '../../src/data/core/vault'

const phrase='a passphrase with a quiet river'
const fresh=()=>{Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})}
beforeEach(fresh)
type Loose=Record<string,unknown>
const recorder=(ledger:Ledger,prefix='b')=>{let n=0;return (c:Loose,attachment?:Attachment)=>ledger.command({id:prefix+ ++n,day:'2026-12-20',label:'Test entry',...c} as never,attachment)}
const open=(kind:string,id:string,opening=0)=>({type:'account',day:'2026-01-01',account:{type:'account',id,name:id,kind,balance:0},opening})

test('a long loan and a book larger than one backup line restore exactly',async()=>{
  const adapter=await createVault(phrase),ledger=new Ledger(adapter),run=recorder(ledger)
  let restored:Awaited<ReturnType<typeof restoreVault>>|undefined
  try{
    await run(open('bank','bank',1_00_00_000_00));await run(open('loan','loan',-30_00_000_00))
    await run({type:'plan',day:'2026-01-01',plan:{type:'plan',id:'home',name:'Home loan',debt:'loan',certainty:'estimated',noCost:false,subsidy:0,installments:[{id:'first',due:'2026-02-05',principal:30_00_000_00,interest:0,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
    for(let i=0;i<4;i++)await run({type:'loan-revise',day:'2026-01-02',plan:'home',terms:{aprBps:850-i%2,emi:23068_00,months:360,first:'2026-02-05',mode:'tenure',effective:'2026-01-02'}})
    // Receipt bytes cross the real frame limit without recalculating hundreds of schedules.
    const receipts=[1,2].map(n=>{
      const bytes=new Uint8Array(4*1024*1024)
      bytes.set(new TextEncoder().encode('%PDF-1.4 synthetic receipt'))
      bytes[bytes.length-1]=n
      return {id:'receipt-'+n,name:'Synthetic receipt '+n+'.pdf',mime:'application/pdf',bytes}
    })
    await run({id:'purchase',type:'purchase',funding:[{account:'bank',amount:95_07}],category:'food',shares:[]})
    for(const receipt of receipts)await run({type:'receipt-add',entry:'purchase',attachment:receipt.id,receipt:receipt.id},receipt)
    const file=await adapter.backup(),longest=Math.max(...(await file.text()).split('\n').map(line=>line.length))
    assert.ok(file.size>LINE_LIMIT,'the book must be larger than one line may be, got '+file.size)
    assert.ok(longest<=LINE_LIMIT,'longest line '+longest)
    const schedule=await ledger.document<Plan>('home')
    assert.ok(schedule)
    // An empty file is rejected, while a large backup full of receipts still restores.
    await assert.rejects(restoreVault(new Blob([]),phrase,true),/not empty/)
    Object.defineProperty(file,'size',{value:5*1024**3})
    restored=await restoreVault(file,phrase,true)
    const replay=new Ledger(restored)
    assert.equal((await replay.document<Account>('loan'))!.balance,-30_00_000_00)
    assert.equal((await replay.document<Account>('bank'))!.balance,1_00_00_000_00-95_07)
    assert.deepEqual(await replay.document<Plan>('home'),schedule)
    for(const receipt of receipts){
      const got=await replay.receipt(receipt.id)
      assert.ok(got)
      assert.equal(got.name,receipt.name)
      assert.equal(got.mime,receipt.mime)
      assert.ok(Buffer.from(got.bytes).equals(Buffer.from(receipt.bytes)))
    }
  }finally{restored?.lock(false);adapter.lock(false)}
})
test('a book that would not restore is caught while exporting, and the last backup date stays honest',async()=>{
  const adapter=await createVault(phrase),ledger=new Ledger(adapter),run=recorder(ledger),phases:string[]=[]
  await run(open('bank','bank',1000_00))
  const good=await adapter.backup(undefined,p=>{phases.push(p)}),stamp=await adapter.lastBackup();assert.ok(good.size>0);assert.ok(stamp);assert.deepEqual(phases,['sealing','checking'])
  // Damage one balance the way a fault in the app would.
  const bank=(await ledger.document<Account>('bank'))!
  await adapter.compareAndWrite(await adapter.revision(),[{store:'documents',id:'bank',value:{...bank,balance:bank.balance+1},bucket:'account',order:'bank'}])
  await assert.rejects(adapter.backup(),e=>{assert.ok(e instanceof BackupCheckError);assert.ok(e.file.size>0,'the file is still offered');assert.match(e.message,/integrity|differ/i);return true})
  assert.equal(await adapter.lastBackup(),stamp)
  await adapter.compareAndWrite(await adapter.revision(),[]);adapter.lock(false)
})

interface EarlierBook {vault:Record<string,[unknown,unknown][]>;balances:Record<string,number>;entries:[string,string,string,number][]}
const earlier=JSON.parse(await readFile(new URL('../fixtures/earlier-books.json',import.meta.url),'utf8')) as {phrase:string;book:EarlierBook}
const unpack=(v:unknown):unknown=>{
  if(Array.isArray(v))return v.map(unpack)
  if(!v||typeof v!=='object')return v
  const o=v as {$b?:string;$u?:string},bytes=(s:string)=>Uint8Array.from(Buffer.from(s,'base64'))
  return o.$b!==undefined?bytes(o.$b).buffer:o.$u!==undefined?bytes(o.$u):Object.fromEntries(Object.entries(v).map(([k,x])=>[k,unpack(x)]))
}
/** Put a vault saved by the earlier version back into the browser's storage. */
async function install(vault:EarlierBook['vault']){
  const db=await database(),tx=db.transaction(['meta',...stores],'readwrite'),done=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error)})
  for(const [name,rows] of Object.entries(vault))for(const [key,value] of rows)if(name==='meta')tx.objectStore(name).put(unpack(value),key as string);else tx.objectStore(name).put(unpack(value))
  await done;db.close()
}
async function everything(ledger:Ledger){
  const entries:Entry[]=[]
  for(const month of ['2026-01','2026-11','2026-12']){let after:string|undefined;do{const page=await ledger.page(month,100,after);entries.push(...page.items);after=page.next??undefined}while(after)}
  return entries
}
const same=(a:Entry[],b:EarlierBook['entries'])=>assert.deepEqual(a.map(e=>[e.id,e.day,e.label,e.amount]).sort(),b)
/** A corrected or same-day reversed entry must not count its original or cancelling
 * half in the reports, while a later-day reversal still affects dated cash flow. */
async function countsOnce(ledger:Ledger){
  const all=await everything(ledger),match=shows(all),left=effective(all);assert.equal(all.length-left.length,6)
  assert.deepEqual(all.filter(e=>e.voided).map(e=>[e.id,e.voided!.by,e.voided!.how]).sort(),[
    ['moved','old23','reversed'],['rent','rent-fix:reversal','corrected'],['sip','old21','reversed'],['tablet','old9','reversed'],
  ])
  const count=(rolls:Rollup[])=>totals(rolls,rolls.reduce((n,x)=>n+x.entries,0))
  for(const f of [{},{kind:'purchase'},{kind:'transfer'},{search:'rent'},{category:'home'},{kind:'purchase',accounts:['bank']},{from:'2026-12-01',through:'2026-12-31'}] as Filters[])for(const report of [true,false]){
    const mine=left.filter(e=>match(e,f)),got=count(await monthReports(ledger,{...f,report}));if(!f.accounts)assert.deepEqual(got,totals(mine,mine.length),JSON.stringify(f));else assert.equal(got.entries,mine.length)
  }
  const month=left.filter(e=>e.day.startsWith('2026-12'));assert.deepEqual(count(await monthRolls(ledger,['2026-12'])),totals(month,month.length))
}
const balances=async(l:Ledger)=>Object.fromEntries((await l.accounts()).map(a=>[a.id,a.balance]))

test('an installed vault without a current projection marker is rejected without modifying any stored row',async()=>{
  await install(earlier.book.vault)
  const contents=async()=>{
    const db=await database()
    try{
      const tx=db.transaction(['meta',...stores])
      return await Promise.all([request(tx.objectStore('meta').get('active')),...stores.map(store=>request(tx.objectStore(store).getAll()))])
    }finally{db.close()}
  }
  const before=await contents()
  await assert.rejects(unlockVault(earlier.phrase),/cannot open that Spendfolio vault format/)
  assert.deepEqual(await contents(),before)
})
/** Rebuild the financial scenario with today's writer, not an unsupported old vault. */
async function recordCorrectionBook(ledger:Ledger){
  const run=recorder(ledger,'record-')
  const record=(command:Loose,attachment?:Attachment)=>run({label:'Earlier entry',...command},attachment)
  await record({id:'old1',...open('bank','bank',100000_00)})
  await record({id:'old2',...open('card','card'),account:{type:'account',id:'card',name:'card',kind:'card',balance:0,limit:500000_00}})
  await record({id:'old3',...open('person','ann')})
  await record({id:'old4',...open('investment','fund')})
  await record({id:'phone',...spend(6000_00,{category:'shopping'}),day:'2026-11-05'})
  await record({id:'old6',...emi('p','phone',6000_00,2)})
  await record({id:'old7',type:'emi-convert',day:'2026-11-06',plan:'p'})
  await record({id:'tablet',label:'Tablet',...spend(4000_00,{category:'shopping'}),day:'2026-11-05'})
  await record({id:'old9',type:'reversal',day:'2026-11-05',entry:'tablet'})
  // The old scenario also created a quote on the reversed tablet. That invalid
  // command is now explicitly denied and had no actual postings.
  await assert.rejects(record({id:'old10',...emi('q','tablet',4000_00,2)}),/corrected|reversed|deleted/i)
  const receipt={id:'slip',name:'Synthetic dinner receipt.pdf',mime:'application/pdf',bytes:new TextEncoder().encode('%PDF-1.4 synthetic dinner receipt')}
  await record({id:'dinner',label:'Dinner',day:'2026-12-01',...spend(200_00,{shares:[{person:'ann',amount:50_00}],receipt:receipt.id})},receipt)
  await record({id:'old12',...bill(100_00)})
  await record({id:'closing-day',...pay(20_00,'2026-12-10',{statement:'bill'})})
  await record({id:'wrong-payment',...pay(100_00,'2026-12-12')})
  await record({id:'old15',...bill(200_00)})
  await record({id:'old16',day:'2026-12-01',type:'save',record:{type:'subscription',id:'sub',name:'Assistant',amount:500_00,category:'tools',account:'card',next:'2026-11-30',cadence:'monthly',status:'active',reminder:false}})
  await record({id:'renewal',label:'Assistant',day:'2026-12-02',...spend(5000_00,{category:'tools',subscription:'sub',subscriptionDue:'2026-11-30'})})
  await record({id:'rent',label:'Rent',day:'2026-12-03',...spend(100_00,{category:'home',funding:[{account:'bank',amount:100_00}]})})
  await record({id:'rent-fix',type:'correct',day:'2026-12-04',entry:'rent',reason:'User corrected posting',replacement:{id:'rent-fix:corrected',day:'2026-12-03',label:'Rent',...spend(150_00,{category:'home',funding:[{account:'bank',amount:150_00}]})}})
  await record({id:'sip',day:'2026-12-03',label:'SIP',type:'transfer',from:'bank',to:'fund',amount:100_00})
  await record({id:'old21',type:'reversal',day:'2026-12-03',entry:'sip'})
  await record({id:'moved',day:'2026-12-03',label:'Moved',type:'transfer',from:'bank',to:'fund',amount:70_00})
  await record({id:'old23',type:'reversal',day:'2026-12-06',entry:'moved'})
  await record({id:'lent',day:'2026-12-05',type:'lend',person:'ann',account:'bank',amount:300_00})
  await record({id:'back',day:'2026-12-08',type:'settle-in',person:'ann',account:'bank',amount:120_00})
  await record({id:'emi-row',day:'2026-12-05',type:'emi-bill',plan:'p',installment:'p:0',actual:posting('2026-12-05',3000_00)})
  return receipt
}
test('a current-format backup with corrections restores from the exact journal',async()=>{
  const original=await createVault(phrase),receipt=await recordCorrectionBook(new Ledger(original))
  const adapter=await restoreVault(await original.backup(),phrase,true),ledger=new Ledger(adapter),run=recorder(ledger,'new')
  original.lock(false)
  assert.deepEqual(await ledger.receipt(receipt.id),receipt)
  same(await everything(ledger),earlier.book.entries);assert.deepEqual(await balances(ledger),earlier.book.balances)
  assert.equal(remainingBill((await ledger.document<Statement>('bill'))!),80_00)
  // The rent counts once, at its corrected 150, and the entry reversed on its own date not at all.
  const month=(await monthReports(ledger,{report:true,through:'2026-12-31'})).at(-1)!
  assert.deepEqual([month.cashIn,month.cashOut],[120_00+70_00,150_00+70_00+300_00+20_00+100_00]);await countsOnce(ledger)
  await run({type:'delete',entry:'wrong-payment'});assert.equal(remainingBill((await ledger.document<Statement>('bill'))!),180_00)
  await run({type:'delete',entry:'renewal'});await run({type:'delete',entry:'back'});await run({type:'delete',entry:'lent'})
  await run({type:'restore',entry:'renewal'});assert.ok(!(await queryEvents(ledger,{})).items.some(e=>['wrong-payment','renewal','back','lent'].includes(e.id)))
  const again=await restoreVault(await adapter.backup(),phrase,true),againLedger=new Ledger(again)
  assert.deepEqual(await balances(againLedger),{...earlier.book.balances,bank:earlier.book.balances.bank+100_00-120_00+300_00,card:earlier.book.balances.card-100_00,ann:50_00})
  assert.equal(remainingBill((await againLedger.document<Statement>('bill'))!),180_00)
  assert.deepEqual(await againLedger.receipt(receipt.id),receipt);again.lock(false);adapter.lock(false)
})
test('an invalid archive spending from unbilled EMI debt cannot replace a current vault',async()=>{
  // Create the corrupt case with the current record schema and archive writer.
  // Only the final storage write bypasses the guard, as if the old bug had
  // allowed this posting. Its journal, rollup, claim, balance and retry record
  // otherwise agree, so neither a malformed archive nor a missing field can
  // satisfy the expected semantic rejection.
  const bad=await createVault(phrase),badLedger=new Ledger(bad),record=recorder(badLedger)
  await record(open('bank','bank',100000_00))
  await record({...open('card','card'),account:{type:'account',id:'card',name:'card',kind:'card',balance:0,limit:500000_00}})
  await record({id:'phone',...spend(6000_00,{category:'shopping'}),day:'2026-11-05'})
  await record(emi('p','phone',6000_00,2))
  await record({type:'emi-convert',day:'2026-11-06',plan:'p'})
  const command={id:'odd',day:'2026-12-01',label:'Paid from the unbilled account',type:'purchase' as const,funding:[{account:'emi:p',amount:100_00}],category:'food',shares:[]}
  const before=await bad.revision()
  await assert.rejects(badLedger.command(command),/unbilled EMI principal/i)
  assert.equal(await bad.revision(),before)
  const corrupted=startWrite(badLedger,command)
  await planPurchase(corrupted,command)
  // Test-only fault injection; production Ledger.command is deliberately not used
  // to create a state it correctly refuses above.
  corrupted.issuerOnly=async()=>{}
  const patch=await finishWrite(corrupted),entry=patch.entry!,month=patch.rollup!
  const writes:Write[]=patch.docs.map(d=>({store:'documents',id:d.id,value:d,bucket:d.type,order:d.id}))
  writes.push({store:'entries',id:entry.id,value:entry,bucket:entry.day.slice(0,7),order:entry.day.slice(-2)+':'+entry.id},
    {store:'months',id:month.month,value:month},
    {store:'operations',id:command.id,value:{id:command.id,command,revision:before+1,fingerprint:await digest(new TextEncoder().encode(canonical({cmd:command})))}})
  assert.equal(await bad.compareAndWrite(before,writes),true)
  assert.equal((await badLedger.document<Account>('emi:p'))?.balance,-6100_00)
  let invalid:Blob|undefined
  await assert.rejects(bad.backup(),e=>{assert.ok(e instanceof BackupCheckError);assert.match(e.message,/Unbilled principal differs from its ledger/);invalid=e.file;return true})
  assert.ok(invalid)
  bad.lock(false)

  fresh()
  const adapter=await createVault(phrase),ledger=new Ledger(adapter),run=recorder(ledger)
  try{
    await run(open('bank','bank',1000_00))
    const revision=await adapter.revision()
    await assert.rejects(restoreVault(invalid,phrase,true),/Unbilled principal differs from its ledger/)
    assert.equal(await adapter.revision(),revision)
    assert.equal((await ledger.document<Account>('bank'))?.balance,1000_00)
    assert.equal(await ledger.document<Account>('emi:p'),undefined)
  }finally{adapter.lock(false)}
})
