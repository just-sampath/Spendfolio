import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { canonical } from '../src/domain/math'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { Account, ReceiptLink, Statement } from '../src/domain/model'
import { Ledger, digest, type Store } from '../src/data/repository'
import { createVault, unlockVault, restoreVault, database, request, transaction } from '../src/data/vault'
import { makeKeys, unseal, seal, b64, un64 } from '../src/data/crypto'
import { demoBook } from '../src/data/demo'
import { monthReports, narrowest, queryEvents } from '../src/data/queries'
import { term } from '../src/data/references'
const phrase='synthetic archive tests only'
const m=(id:string,label=id)=>({id,day:'2026-03-10',label})
beforeEach(()=>Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true}))
async function fixture(){
  const adapter=await createVault(phrase),l=new Ledger(adapter)
  await l.command({...m('bank-setup'),type:'account',account:{type:'account',id:'bank',name:'Bank',kind:'bank',balance:0},opening:100000})
  await l.command({...m('expense'),type:'purchase',funding:[{account:'bank',amount:1000}],shares:[],category:'food'})
  return {adapter,l}
}
type Packed={id:string;b:string;o:string;data:string}
type Frame={end?:boolean;count?:number;store?:Store;rows?:Packed[];manifest?:{chain:string;counts:Record<string,number>;frames:number;revision:number;prepared:string}}
async function rewrite(file:Blob,fn:(store:Store,value:Record<string,unknown>)=>Record<string,unknown>|null|undefined){
  const lines=(await file.text()).trimEnd().split('\n'),header=lines.shift()!
  const h=JSON.parse(header),keys=await makeKeys(phrase,un64(h.salt))
  const out=[header];let chain='',count=0,index=0;const counts={documents:0,entries:0,months:0,receipts:0,operations:0}
  for(let i=0;i<lines.length;i++){
    const frame=await unseal<Frame>(keys.data,un64(lines[i]).buffer,header+'|'+i)
    if(frame.end){const final={end:true,count,manifest:{chain,counts,frames:index,revision:frame.manifest?.revision??0,prepared:'2026-03-10T00:00:00Z'}};out.push(b64(await seal(keys.data,final,header+'|'+index)));break}
    const store=frame.store!
    const rows:Packed[]=[]
    for(const row of frame.rows??[]){
      if(store==='receipts'){rows.push(row);continue}
      const ad='spendfolio/v1|'+store+'|'+row.id+'|'+row.b+'|'+row.o
      const value=await unseal<Record<string,unknown>>(keys.data,un64(row.data).buffer,ad)
      const altered=fn(store,value)
      if(altered===null)continue
      rows.push(altered===undefined?row:{...row,data:b64(await seal(keys.data,altered,ad))})
    }
    if(!rows.length)continue
    const sealed=await seal(keys.data,{store,rows},header+'|'+index)
    const pre=new TextEncoder().encode(chain),bytes=new Uint8Array(pre.length+sealed.byteLength);bytes.set(pre);bytes.set(new Uint8Array(sealed),pre.length)
    chain=await digest(bytes);out.push(b64(sealed));index++;counts[store]+=rows.length;count+=rows.length
  }
  return new Blob([out.join('\n')+'\n'])
}
test('restore a full production-pattern synthetic workspace and compare precise balances',async()=>{
  const a=await createVault(phrase),l=await demoBook(a),before=(await l.accounts()).map(x=>[x.id,x.balance]).sort()
  const restored=await restoreVault(await a.backup(),phrase,true),next=new Ledger(restored)
  assert.deepEqual((await next.accounts()).map(x=>[x.id,x.balance]).sort(),before)
  restored.lock(false);a.lock(false)
})
test('an empty current-format vault has a valid sealed manifest and restores at revision zero',async()=>{
  const adapter=await createVault(phrase)
  try{
    const file=await adapter.backup(),next=await restoreVault(file,phrase,true)
    try{
      assert.equal(await next.revision(),0)
      assert.deepEqual(await new Ledger(next).accounts(),[])
      assert.ok(await next.lastBackup())
    }finally{next.lock(false)}
  }finally{adapter.lock(false)}
})
test('reject obsolete archive headers atomically; the live vault and current export still open',async()=>{
  const {adapter,l}=await fixture()
  const current=await adapter.backup()
  const [line,...frames]=(await current.text()).trimEnd().split('\n')
  const header=JSON.parse(line)
  const source=new Blob([new Uint8Array(await readFile(new URL('./fixtures/legacy-v1.spendfolio',import.meta.url)))])
  const restore=async(blob:Blob,password=phrase)=>assert.rejects(restoreVault(blob,password,true),/current-format.*Nothing was replaced/)
  await restore(source,'synthetic legacy fixture, no real data')
  for(const unsupported of [{...header,archive:99},{...header,legacyRecords:true}]){
    await restore(new Blob([[JSON.stringify(unsupported),...frames].join('\n')+'\n']))
  }
  const {archive:_archive,...originalHeader}=header
  await restore(new Blob([[JSON.stringify(originalHeader),...frames].join('\n')+'\n']))
  const keys=await makeKeys(phrase,un64(header.salt))
  const finalIndex=frames.length-1
  const last=await unseal<Frame>(keys.data,un64(frames[finalIndex]).buffer,line+'|'+finalIndex)
  assert.ok(last.end&&last.manifest)
  const noManifest=b64(await seal(keys.data,{end:true,count:last.count},line+'|'+finalIndex))
  await assert.rejects(restoreVault(new Blob([[line,...frames.slice(0,-1),noManifest].join('\n')+'\n']),phrase,true),/manifest/)
  assert.equal((await l.document<Account>('bank'))?.balance,99000)
  const db=await database()
  try{
    const keys=await request(db.transaction('meta').objectStore('meta').getAllKeys())
    assert.ok(!keys.some(key=>String(key).startsWith('stage:')))
  }finally{db.close()}
  const restored=await restoreVault(current,phrase,true)
  assert.equal((await new Ledger(restored).document<Account>('bank'))?.balance,99000)
  restored.lock(false);adapter.lock(false)
})
test('a closing-day payment from a current backup can be deleted and restored like any other',async()=>{
  const a=await createVault(phrase),old=new Ledger(a),meta=(id:string,day='2026-12-20')=>({id,day,label:'Synthetic'})
  await old.command({...meta('new-bank','2026-01-01'),type:'account',account:{type:'account',id:'new-bank',name:'Bank',kind:'bank',balance:0},opening:100000})
  await old.command({...meta('new-card','2026-01-01'),type:'account',account:{type:'account',id:'new-card',name:'Card',kind:'card',balance:0,limit:500000},opening:0})
  await old.command({...meta('spent','2026-12-01'),type:'purchase',funding:[{account:'new-card',amount:20000}],category:'food',shares:[]})
  await old.command({...meta('new-bill'),type:'statement',statement:{id:'new-bill',name:'December',card:'new-card',start:'2026-11-11',close:'2026-12-10',due:'2026-12-28',total:20000,minimum:0,rounding:false}})
  await old.command({...meta('paid','2026-12-10'),type:'card-payment',card:'new-card',statement:'new-bill',funding:[{account:'new-bank',amount:5000}]})
  const b=await restoreVault(await a.backup(),phrase,true),l=new Ledger(b),bill=async()=>(await l.document<Statement>('new-bill'))!.paid
  assert.equal(await bill(),5000);assert.deepEqual((await l.entry('paid'))!.statementAllocations,[{id:'new-bill',amount:5000}])
  await l.command({...meta('gone'),type:'delete',entry:'paid'});assert.equal(await bill(),0)
  await l.command({...meta('back'),type:'restore',entry:'paid'});assert.equal(await bill(),5000)
  const c=await restoreVault(await b.backup(),phrase,true);assert.equal((await new Ledger(c).document<Statement>('new-bill'))!.paid,5000)
  c.lock(false);b.lock(false);a.lock(false)
})
test('an authenticated but semantically corrupt archive does not replace the active generation',async()=>{
  const {adapter,l}=await fixture(),backup=await adapter.backup()
  const mutations=[
    (store:Store,r:Record<string,unknown>)=>store==='documents'&&r.type==='account'?{...r,balance:0}:undefined,
    (store:Store,r:Record<string,unknown>)=>store==='entries'&&r.kind==='purchase'?{...r,own:0,spend:0}:undefined,
    (store:Store,r:Record<string,unknown>)=>store==='operations'&&r.id==='expense'?null:undefined,
    (store:Store,r:Record<string,unknown>)=>store==='months'&&r.month==='2026-03'?null:undefined,
  ]
  for(const mutation of mutations){
    const bad=await rewrite(backup,mutation)
    for(let i=0;i<2;i++)await assert.rejects(restoreVault(bad,phrase,true),/integrity|fingerprint|identity|summary/i)
    assert.equal((await l.document<Account>('bank'))?.balance,99000)
  }
  adapter.lock(false)
})
test('truncated, reordered, duplicate and cancelled recovery preserves original and removes staging lease',async()=>{
  const {adapter,l}=await fixture(),backup=await adapter.backup(),lines=(await backup.text()).trimEnd().split('\n')
  await assert.rejects(restoreVault(new Blob([lines.slice(0,-1).join('\n')+'\n']),phrase,true),/final seal/)
  for(const variant of [[lines[0],lines[2],lines[1],...lines.slice(3)],[lines[0],lines[1],...lines.slice(1)]]){
    await assert.rejects(restoreVault(new Blob([variant.join('\n')+'\n']),phrase,true),/authentication/)
  }
  const control=new AbortController()
  await assert.rejects(restoreVault(backup,phrase,true,undefined,{signal:control.signal,onPhase:p=>{if(p==='rebuilding')control.abort()}}),/cancelled/)
  assert.equal((await l.document<Account>('bank'))?.balance,99000)
  const db=await database(),keys=await request(db.transaction('meta').objectStore('meta').getAllKeys());db.close()
  assert.ok(!keys.some(k=>String(k).startsWith('stage:')))
  adapter.lock(false)
})
test('stale restore races against a live tab; an already-committed operation stays successful even if lock follows it',async()=>{
  const {adapter,l}=await fixture(),backup=await adapter.backup(),second=await unlockVault(phrase),other=new Ledger(second)
  await assert.rejects(restoreVault(backup,phrase,true,undefined,{onPhase:async phase=>{
    if(phase==='activating')await other.command({...m('during-restore'),type:'income',account:'bank',amount:9})
  }}),/changed/)
  assert.equal((await l.document<Account>('bank'))?.balance,99009)
  adapter.subscribe(locked=>{if(!locked)adapter.lock(false)})
  assert.equal(await l.command({...m('commit-lock'),type:'income',account:'bank',amount:1}),'commit-lock')
  await assert.rejects(l.accounts(),/Unlock|closed/)
  assert.equal((await other.document<Account>('bank'))?.balance,99010)
  second.lock(false)
})
test('an abandoned staging generation is cleaned safely on unlock',async()=>{
  const {adapter,l}=await fixture(),db=await database()
  const tx=db.transaction(['meta','entries'],'readwrite'),done=transaction(tx)
  tx.objectStore('meta').put({generation:'orphan',updated:Date.now()-48*60*60*1000},'stage:orphan')
  tx.objectStore('entries').add({pk:'orphan|garbage',g:'orphan',id:'garbage',b:'',o:'',data:new ArrayBuffer(1)})
  await done;db.close();adapter.lock(false)
  const next=await unlockVault(phrase)
  const check=await database(),keys=await request(check.transaction('meta').objectStore('meta').getAllKeys())
  assert.ok(!keys.includes('stage:orphan'))
  assert.equal(await request(check.transaction('entries').objectStore('entries').get('orphan|garbage')),undefined)
  assert.equal((await new Ledger(next).document<Account>('bank'))?.balance,99000)
  check.close();next.lock(false);void l
})
test('receipts can be attached, independently read, and removed with history; restore keeps the other attachment',async()=>{
  const {adapter,l}=await fixture()
  const a=(id:string)=>({id,name:id+'.pdf',mime:'application/pdf',bytes:new TextEncoder().encode('%PDF fixture '+id)})
  for(const id of ['first','second']){
    const cmd={...m('add-'+id),type:'receipt-add' as const,entry:'expense',attachment:id,receipt:id}
    await l.command(cmd,a(id));await l.command(cmd,a(id))
  }
  await l.command({...m('remove-first'),type:'receipt-remove',entry:'expense',attachment:'first'})
  assert.equal(await l.receipt('first'),undefined);assert.deepEqual(await l.receipt('second'),a('second'))
  assert.deepEqual((await l.entry('expense'))?.receipts,['second'])
  const restored=await restoreVault(await adapter.backup(),phrase,true),next=new Ledger(restored)
  const history=await next.related<ReceiptLink>('receipt-link','entry','expense')
  assert.equal(history.length,2);assert.ok(history.find(r=>r.receipt==='first')?.removed)
  assert.equal((await next.receipt('second'))?.name,'second.pdf')
  restored.lock(false);adapter.lock(false)
})
test('opaque indexed filters choose the smallest range and invalidate cross-revision paginated results',async()=>{
  const {adapter,l}=await fixture()
  const writes=Array.from({length:60},(_,i)=>({...m('indexed-'+i),type:'purchase' as const,funding:[{account:'bank',amount:i+1}],shares:[],category:i<5?'food':'shopping',merchant:i<2?'Rare café':'Common',tags:['report']}))
  await l.command({...m('seed-a'),type:'batch',postings:writes.slice(0,25).map((c,i)=>({...c,id:'seed-a:'+i}))})
  await l.command({...m('seed-b'),type:'batch',postings:writes.slice(25,50).map((c,i)=>({...c,id:'seed-b:'+i}))})
  await l.command({...m('seed-c'),type:'batch',postings:writes.slice(50).map((c,i)=>({...c,id:'seed-c:'+i}))})
  const filters={account:'bank',category:'food',merchant:'RARE café'}
  assert.equal(await narrowest(l,'2026-03',filters),term('merchant','RARE café'))
  assert.equal((await queryEvents(l,filters)).items.length,2)
  // Money that came back has no index entry under the merchant it borrows, and a corrected entry keeps its own.
  await l.command({...m('sent-back'),type:'refund',account:'bank',purchase:'seed-a:1',amount:1});await l.command({...m('retyped'),type:'correct',entry:'seed-a:0',replacement:{...writes[0],id:'retyped:corrected',funding:[{account:'bank',amount:9}]}})
  assert.deepEqual((await queryEvents(l,filters)).items.map(e=>e.id).sort(),['retyped:corrected','retyped:reversal','seed-a:0','seed-a:1','sent-back'])
  const rare=(await monthReports(l,{...filters,from:'2026-03-01',through:'2026-03-31',report:true}))[0];assert.deepEqual([rare.spend,rare.cashOut,rare.cashIn,rare.entries],[10,11,1,3])
  const first=await queryEvents(l,{account:'bank'});assert.equal(first.items.length,50)
  await l.command({...m('more'),type:'income',account:'bank',amount:3})
  await assert.rejects(queryEvents(l,{account:'bank'},first.next),/Restart/)
  const db=await database(),rows=await request(db.transaction('entries').objectStore('entries').getAll())
  const index=JSON.stringify(rows.map(r=>r.x));assert.ok(!index.includes('Rare')&&!index.includes('food')&&!index.includes('2026-03'))
  await l.command({...m('budget-op'),type:'save',record:{type:'budget',id:'budget:2026-03:food',month:'2026-03',category:'food',amount:1000}})
  const docs=await request(db.transaction('documents').objectStore('documents').getAll())
  assert.ok(docs.every(r=>r.o===r.id));assert.ok(!JSON.stringify(docs.map(r=>[r.o,r.x])).includes('food'))
  db.close();adapter.lock(false)
})

test('unlock refuses the obsolete v1 IndexedDB schema before changing its database version or rows',async()=>{
  const phrase='synthetic legacy fixture, no real data',encoded=await readFile(new URL('./fixtures/legacy-v1.spendfolio',import.meta.url),'utf8')
  const [header,...lines]=encoded.trimEnd().split('\n'),h=JSON.parse(header),keys=await makeKeys(phrase,un64(h.salt))
  const oldRequest=indexedDB.open('spendfolio-money-book',1)
  oldRequest.onupgradeneeded=()=>{
    const db=oldRequest.result;db.createObjectStore('meta')
    for(const store of ['documents','entries','months','receipts','operations'] as Store[]){
      const s=db.createObjectStore(store,{keyPath:'pk'});s.createIndex('namespace','g');s.createIndex('bucket',['g','b','o'])
    }
  }
  const old=await request(oldRequest)
  for(const [index,line] of lines.entries()){
    const frame=await unseal<Frame>(keys.data,un64(line).buffer,header+'|'+index)
    if(frame.end)break
    const tx=old.transaction(frame.store!,'readwrite'),done=transaction(tx)
    for(const row of frame.rows!)tx.objectStore(frame.store!).put({...row,g:'legacy-db',pk:'legacy-db|'+row.id,data:un64(row.data).buffer})
    await done
  }
  const tx=old.transaction('meta','readwrite'),done=transaction(tx)
  tx.objectStore('meta').put({generation:'legacy-db',revision:12,header:{version:h.version,salt:h.salt,check:h.check}},'active')
  await done
  const oldDocs=await request(old.transaction('documents').objectStore('documents').getAll())
  old.close()
  await assert.rejects(unlockVault(phrase),/cannot open that Spendfolio vault format/)
  const stillOld=await request(indexedDB.open('spendfolio-money-book'))
  try{
    assert.equal(stillOld.version,1)
    const tx=stillOld.transaction(['meta','documents'])
    const [active,docs]=await Promise.all([request(tx.objectStore('meta').get('active')),request(tx.objectStore('documents').getAll())])
    assert.equal(active.generation,'legacy-db')
    assert.equal(active.revision,12)
    assert.deepEqual(docs,oldDocs)
  }finally{stillOld.close()}
})

test('current-format archive restores atomic batch and correction children and their canonical parent audit',async()=>{
  const {adapter,l}=await fixture()
  const batch={...m('batch-parent'),type:'batch' as const,postings:[{...m('batch-parent:0'),type:'income' as const,account:'bank',amount:250},{...m('batch-parent:1'),type:'purchase' as const,funding:[{account:'bank',amount:50}],category:'food',shares:[]}]}
  await l.command(batch)
  const correction={...m('correction-parent'),type:'correct' as const,entry:'expense',reason:'Checked source',replacement:{...m('correction-parent:corrected'),type:'purchase' as const,category:'other',funding:[{account:'bank',amount:850}],shares:[]}}
  await l.command(correction)
  const backup=await adapter.backup(),restored=await restoreVault(backup,phrase,true),next=new Ledger(restored)
  assert.equal((await next.document<Account>('bank'))?.balance,99350)
  await next.command(batch);await next.command(correction)
  assert.equal((await next.document<Account>('bank'))?.balance,99350)
  const corrupt=await rewrite(await restored.backup(),(store,row)=>store==='operations'&&row.id==='batch-parent'?null:undefined)
  await assert.rejects(restoreVault(corrupt,phrase,true),/parent/)
  restored.lock(false);adapter.lock(false)
})

test('authenticated internally balanced source still cannot overpay a standalone claim into opposite-direction debt',async()=>{
  const {adapter,l}=await fixture()
  await l.command({...m('friend'),type:'account',account:{id:'mira',type:'account',kind:'person',name:'Mira',balance:0},opening:0})
  await l.command({...m('small-loan'),type:'lend',person:'mira',account:'bank',amount:100})
  await l.command({...m('large-loan'),type:'lend',person:'mira',account:'bank',amount:200})
  await l.command({...m('valid-settlement'),type:'settle-in',person:'mira',account:'bank',amount:150,obligation:'obligation:large-loan'})
  const malicious=await rewrite(await adapter.backup(),(store,row)=>{
    if(store==='documents'&&row.id==='obligation:small-loan')return {...row,remaining:-50}
    if(store==='documents'&&row.id==='obligation:large-loan')return {...row,remaining:200}
    if(store==='documents'&&row.id==='mira')return {...row,receivable:200,payable:50}
    if(store==='entries'&&row.id==='valid-settlement')return {...row,allocations:[{obligation:'obligation:small-loan',amount:150}]}
    if(store==='operations'&&row.id==='valid-settlement'){
      const command={...(row.command as Record<string,unknown>),obligation:'obligation:small-loan'}
      return {...row,command,fingerprint:createHash('sha256').update(canonical({cmd:command,attachment:row.attachmentHash})).digest('hex')}
    }
  })
  for(let i=0;i<2;i++)await assert.rejects(restoreVault(malicious,phrase,true),/overpaid|opposite direction/)
  const original=(await l.document<Account>('mira'))!
  assert.equal(original.balance,150);assert.equal(original.receivable,150);assert.equal(original.payable,0)
  adapter.lock(false)
})

test('inconsistent gross-funded statement projections are rejected; current principal-only balances restore and survive re-export',async()=>{
  const a=await createVault(phrase),l=new Ledger(a),meta=(id:string,day='2026-12-20')=>({id,day,label:'Synthetic direct repayment'})
  await l.command({...meta('bank','2026-01-01'),type:'account',account:{id:'bank',type:'account',name:'Bank',kind:'bank',balance:0},opening:100000})
  await l.command({...meta('card','2026-01-01'),type:'account',account:{id:'card',type:'account',name:'Card',kind:'card',balance:0,limit:500000},opening:0})
  await l.command({...meta('purchase','2026-12-01'),type:'purchase',funding:[{account:'card',amount:100000}],category:'food',shares:[]})
  await l.command({...meta('bill-op'),type:'statement',statement:{id:'bill',name:'December',card:'card',start:'2026-11-11',close:'2026-12-10',due:'2026-12-28',total:100000,minimum:0,rounding:false}})
  await l.command({...meta('plan-op'),type:'plan',plan:{type:'plan',id:'direct',name:'Direct repayment',debt:'card',certainty:'exact',noCost:false,subsidy:0,installments:[{id:'i1',due:'2026-12-10',principal:50000,interest:8000,fee:2000,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
  await l.command({...meta('paid','2026-12-10'),type:'emi-payment',plan:'direct',installment:'i1',funding:[{account:'bank',amount:60000}],statement:'bill'})
  const valid=await a.backup()
  const old=await rewrite(valid,(store,r)=>{
    // Reproduce the earlier version's authenticated gross-funding projections;
    // keep the original command, journal legs, expenditure and debt unchanged.
    if(store==='documents'&&r.id==='bill')return {...r,ledger:-110000,sameDayPayment:60000,paid:60000}
    if(store==='months'&&r.month==='2026-12')return {...r,cardPayments:{card:{'2026-12-10':60000}}}
    if(store==='entries'&&r.id==='paid')return {...r,statementAllocations:[{id:'bill',amount:60000}]}
  })
  // The historical closing debt is inconsistent with its actual recording.
  // We no longer support silently upgrading unused old financial snapshots.
  await assert.rejects(restoreVault(old,phrase,true),/Statement repayments disagree/)
  const original=(await l.document<Statement>('bill'))!
  assert.deepEqual([original.ledger,original.sameDayPayment,original.paid],[-100000,50000,50000])
  assert.equal((await l.document<Account>('card'))!.balance,-50000)
  assert.equal((await l.document<Account>('bank'))!.balance,40000)
  const b=await restoreVault(valid,phrase,true),restored=new Ledger(b)
  const bill=(await restored.document<Statement>('bill'))!
  assert.deepEqual([bill.ledger,bill.sameDayPayment,bill.paid,bill.total-bill.paid],[-100000,50000,50000,50000])
  assert.equal((await restored.document<Account>('card'))!.balance,-50000)
  assert.equal((await restored.document<Account>('bank'))!.balance,40000)
  assert.equal((await restored.entry('paid'))!.spend,10000)
  assert.equal((await restored.entry('paid'))!.statementAllocations?.[0].amount,50000)
  const c=await restoreVault(await b.backup(),phrase,true)
  assert.equal((await new Ledger(c).document<Statement>('bill'))!.paid,50000)
  c.lock(false);b.lock(false);a.lock(false)
})

test('a current sealed archive preserves a late-charge fallback and rejects changed saved charge membership',async()=>{
  const {adapter,l}=await fixture()
  let restored: Awaited<ReturnType<typeof restoreVault>> | undefined
  try {
    await l.command({...m('card-setup'),type:'account',account:{type:'account',id:'card',name:'Card',kind:'card',balance:0,limit:500000},opening:0})
    await l.command({...m('base-charge'),day:'2026-04-10',type:'purchase',funding:[{account:'card',amount:100000}],shares:[],category:'food'})
    await l.command({...m('bill-op'),day:'2026-05-21',type:'statement',statement:{id:'bill',name:'April',card:'card',start:'2026-04-01',close:'2026-04-30',due:'2026-05-19',total:100000,minimum:0,rounding:false,closingDayNextBill:false}})
    await l.command({...m('late-charge'),day:'2026-04-29',type:'purchase',funding:[{account:'card',amount:25013}],shares:[],category:'food'})
    await l.command({...m('move-late'),day:'2026-05-22',type:'bill-link',entry:'late-charge',nextCycle:['card']})
    const before=(await l.document<Statement>('bill'))!
    assert.deepEqual(before.closingCharges,[{entry:'base-charge',counted:true}])
    assert.equal(before.ledger,-100000)
    assert.equal(before.deferred,-25013)
    const valid=await adapter.backup()
    for(const change of [
      {closingCharges:[]},
      {closingCharges:[{entry:'base-charge',counted:false}]},
      {closingCharges:[{entry:'base-charge',counted:true},{entry:'late-charge',counted:false}]},
      {ledger:-74987},
    ]){
      const altered=await rewrite(valid,(store,row)=>store==='documents'&&row.id==='bill'?{...row,...change}:undefined)
      await assert.rejects(restoreVault(altered,phrase,true),/saved closing-charge membership|saved closing-payment snapshot/i)
      assert.equal(canonical(await l.document<Statement>('bill')),canonical(before))
      assert.equal((await l.document<Account>('card'))?.balance,-125013)
    }
    restored=await restoreVault(valid,phrase,true)
    const after=new Ledger(restored)
    assert.equal(canonical(await after.document<Statement>('bill')),canonical(before))
    assert.equal((await after.document<Account>('card'))?.balance,-125013)
  }finally{restored?.lock(false);adapter.lock(false)}
})
