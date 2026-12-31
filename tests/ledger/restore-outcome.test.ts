import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ledger } from '../../src/data/core/repository'
import { createVault, restoreVault } from '../../src/data/core/vault'
import type { Account, Statement } from '../../src/domain/core/model'
import { remainingBill } from '../../src/domain/core/math'
import { restoreEntryOutcome } from '../../src/ui/features/entries/list/restore-entry'

test('a committed restore whose bill-credit read fails reports both outcomes and remains restorable',async()=>{
  globalThis.indexedDB=new IDBFactory()
  const phrase='fictional restore outcome only',adapter=await createVault(phrase),ledger=new Ledger(adapter)
  const command={type:'restore' as const,id:'restore-credit',entry:'credit',day:'2026-12-23',label:'Restore fictional credit'}
  let archive:Blob
  try{
    await ledger.command({type:'account',id:'card-opening',day:'2026-12-01',label:'Fictional card',
      account:{type:'account',id:'card',name:'Fictional card',kind:'card',balance:0,limit:100000},opening:0})
    await ledger.command({type:'purchase',id:'purchase',day:'2026-12-05',time:'09:30',label:'Fictional purchase',
      funding:[{account:'card',amount:20000}],category:'food',shares:[]})
    await ledger.command({type:'statement',id:'record-bill',day:'2026-12-11',label:'Fictional bill',
      statement:{id:'bill',name:'Fictional bill',card:'card',start:'2026-11-11',close:'2026-12-10',due:'2026-12-28',total:20000,minimum:0,rounding:false}})
    await ledger.command({type:'cashback',id:'credit',day:'2026-12-15',time:'09:30',label:'Fictional bill credit',
      account:'card',amount:3000,statementCredit:{id:'bill',amount:3000}})
    await ledger.command({type:'delete',id:'delete-credit',day:'2026-12-21',label:'Delete fictional credit',entry:'credit'})
    assert.deepEqual((await ledger.entry('credit'))?.statementCredit,{id:'bill',amount:3000})
    let commands=0,committedBeforeRead=false
    const verificationReads:string[]=[]
    // Fault precisely the UI's post-commit verification call, not an arbitrary
    // concurrent IndexedDB read. The actual encrypted ledger still commits normally.
    const outcome=await restoreEntryOutcome({
      command:async command=>{commands++;return ledger.command(command)},
      entry:async entryId=>{
        verificationReads.push(entryId)
        committedBeforeRead=Boolean(await ledger.recorded(command.id))
        throw new Error('Fictional verification read failure.')
      },
    },command,true)
    assert.equal(outcome,'Entry restored, but this view could not verify its bill credit.')
    assert.equal(commands,1)
    assert.deepEqual(verificationReads,['restore-credit:restored'])
    assert.equal(committedBeforeRead,true)
    archive=await adapter.backup()
  }finally{adapter.lock(false)}
  const restored=await restoreVault(archive,phrase,true),restoredLedger=new Ledger(restored)
  try{
    const postings=(await restoredLedger.page('2026-12')).items.filter(entry=>entry.id.endsWith(':restored'))
    assert.equal(postings.length,1)
    assert.equal(postings[0].id,'restore-credit:restored')
    assert.equal(postings[0].amount,3000)
    assert.deepEqual(postings[0].statementCredit,{id:'bill',amount:3000})
    const bill=await restoredLedger.document<Statement>('bill')
    assert.ok(bill)
    assert.equal(bill.total,20000)
    assert.equal(bill.creditApplied,3000)
    assert.equal(remainingBill(bill),17000)
    assert.equal((await restoredLedger.document<Account>('card'))?.balance,-17000)
  }finally{restored.lock(false)}
})

test('a rejected restore command is not reported as committed or followed by a verification read',async()=>{
  let verificationReads=0
  await assert.rejects(restoreEntryOutcome({
    command:async()=>{throw new Error('Fictional restore failure.')},
    entry:async()=>{verificationReads++;return undefined},
  },{type:'restore',id:'rejected-restore',entry:'credit',day:'2026-12-23',label:'Restore fictional credit'},true),/Fictional restore failure/)
  assert.equal(verificationReads,0)
})
