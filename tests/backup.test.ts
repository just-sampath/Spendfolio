import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, Entry, Statement, Rollup } from '../src/domain/model'
import { remainingBill } from '../src/domain/math'
import { queryEvents, monthReports, monthRolls } from '../src/data/queries'
import type { Filters } from '../src/data/queries'
import { effective, shows, totals } from './support/effective'
import { Ledger, stores } from '../src/data/repository'
import { BackupCheckError, createVault, database, LINE_LIMIT, restoreVault, unlockVault } from '../src/data/vault'

const phrase='a passphrase with a quiet river'
const fresh=()=>{Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})}
beforeEach(fresh)
type Loose=Record<string,unknown>
const recorder=(ledger:Ledger,prefix='b')=>{let n=0;return (c:Loose)=>ledger.command({id:prefix+ ++n,day:'2026-12-20',label:'Test entry',...c} as never)}
const open=(kind:string,id:string,opening=0)=>({type:'account',day:'2026-01-01',account:{type:'account',id,name:id,kind,balance:0},opening})

test('a long loan with many schedule changes still exports lines the restore accepts',async()=>{
  const adapter=await createVault(phrase),ledger=new Ledger(adapter),run=recorder(ledger)
  await run(open('bank','bank',1_00_00_000_00));await run(open('loan','loan',-30_00_000_00))
  await run({type:'plan',day:'2026-01-01',plan:{type:'plan',id:'home',name:'Home loan',debt:'loan',certainty:'estimated',noCost:false,subsidy:0,installments:[{id:'first',due:'2026-02-05',principal:30_00_000_00,interest:0,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
  for(let i=0;i<230;i++)await run({type:'loan-revise',day:'2026-01-02',plan:'home',terms:{aprBps:850-i%2,emi:23068_00,months:360,first:'2026-02-05',mode:'tenure',effective:'2026-01-02'}})
  const file=await adapter.backup(),longest=Math.max(...(await file.text()).split('\n').map(line=>line.length))
  assert.ok(file.size>LINE_LIMIT,'the book must be larger than one line may be, got '+file.size);assert.ok(longest<=LINE_LIMIT,'longest line '+longest)
  const restored=await restoreVault(file,phrase,true)
  assert.equal((await new Ledger(restored).document<Account>('loan'))!.balance,-30_00_000_00);restored.lock(false);adapter.lock(false)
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

interface EarlierBook {backup:string;vault:Record<string,[unknown,unknown][]>;balances:Record<string,number>;entries:[string,string,string,number][]}
const earlier=JSON.parse(await readFile(new URL('./fixtures/earlier-books.json',import.meta.url),'utf8')) as {phrase:string;book:EarlierBook;stuck:EarlierBook}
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
/** That version put no mark on a corrected or same-day reversed entry, and counted
 * its amount as money in and out again. Every figure has to leave both halves out. */
async function countsOnce(ledger:Ledger){
  const all=await everything(ledger),match=shows(all),left=effective(all);assert.ok(left.length<all.length-2&&all.every(e=>!e.voided))
  const count=(rolls:Rollup[])=>totals(rolls,rolls.reduce((n,x)=>n+x.entries,0))
  for(const f of [{},{kind:'purchase'},{kind:'transfer'},{search:'rent'},{category:'home'},{kind:'purchase',accounts:['bank']},{from:'2026-12-01',through:'2026-12-31'}] as Filters[])for(const report of [true,false]){
    const mine=left.filter(e=>match(e,f)),got=count(await monthReports(ledger,{...f,report}));if(!f.accounts)assert.deepEqual(got,totals(mine,mine.length),JSON.stringify(f));else assert.equal(got.entries,mine.length)
  }
  const month=left.filter(e=>e.day.startsWith('2026-12'));assert.deepEqual(count(await monthRolls(ledger,['2026-12'])),totals(month,month.length))
}
const balances=async(l:Ledger)=>Object.fromEntries((await l.accounts()).map(a=>[a.id,a.balance]))

test('a vault made by the earlier version opens with every entry, and its bill and money totals can be put right',async()=>{
  await install(earlier.book.vault);const adapter=await unlockVault(earlier.phrase),ledger=new Ledger(adapter)
  same(await everything(ledger),earlier.book.entries);assert.deepEqual(await balances(ledger),earlier.book.balances)
  assert.equal((await ledger.receipt('slip'))!.name,'Slip.pdf');await countsOnce(ledger)
  // Its own backup was refused by the version that wrote it; now it exports and restores.
  const restored=await restoreVault(await adapter.backup(),earlier.phrase,true),after=new Ledger(restored)
  same(await everything(after),earlier.book.entries);assert.deepEqual(await balances(after),earlier.book.balances)
  assert.equal((await after.document<Statement>('bill'))!.paid,120_00,'the closing-day payment counts again')
  restored.lock(false);adapter.lock(false)
})
test('a backup made by the earlier version restores with every entry, and the new actions work on it',async()=>{
  const adapter=await restoreVault(new Blob([earlier.book.backup]),earlier.phrase,false),ledger=new Ledger(adapter),run=recorder(ledger,'new')
  same(await everything(ledger),earlier.book.entries);assert.deepEqual(await balances(ledger),earlier.book.balances)
  assert.equal(remainingBill((await ledger.document<Statement>('bill'))!),80_00)
  // The rent counts once, at its corrected 150, and the entry reversed on its own date not at all.
  const month=(await monthReports(ledger,{report:true,through:'2026-12-31'})).at(-1)!
  assert.deepEqual([month.cashIn,month.cashOut],[120_00+70_00,150_00+70_00+300_00+20_00+100_00]);await countsOnce(ledger)
  await run({type:'delete',entry:'wrong-payment'});assert.equal(remainingBill((await ledger.document<Statement>('bill'))!),180_00)
  await run({type:'delete',entry:'renewal'});await run({type:'delete',entry:'back'});await run({type:'delete',entry:'lent'})
  await run({type:'restore',entry:'renewal'});assert.ok(!(await queryEvents(ledger,{})).items.some(e=>['wrong-payment','renewal','back','lent'].includes(e.id)))
  const again=await restoreVault(await adapter.backup(),earlier.phrase,true);assert.deepEqual(await balances(new Ledger(again)),{...earlier.book.balances,bank:earlier.book.balances.bank+100_00-120_00+300_00,card:earlier.book.balances.card-100_00,ann:50_00});again.lock(false);adapter.lock(false)
})
test('an earlier book with spending on an unbilled EMI account opens, says so on export, and is put right by deleting that entry',async()=>{
  await install(earlier.stuck.vault);const adapter=await unlockVault(earlier.phrase),ledger=new Ledger(adapter),run=recorder(ledger,'new')
  same(await everything(ledger),earlier.stuck.entries)
  await assert.rejects(adapter.backup(),e=>e instanceof BackupCheckError)
  await run({type:'delete',entry:'odd'})
  const restored=await restoreVault(await adapter.backup(),earlier.phrase,true);assert.equal((await new Ledger(restored).document<Account>('emi:p'))!.balance,-6000_00);restored.lock(false);adapter.lock(false)
})
