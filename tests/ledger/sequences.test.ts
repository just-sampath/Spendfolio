import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Book } from '../support/book'
import { figures } from '../support/figures'
import { day, nextAction, openBook, random } from '../support/random'
import { undoable } from '../../src/domain/ledger/kinds'
import type { Entry, Obligation } from '../../src/domain/core/model'

const refused=(e:unknown,where:string)=>assert.equal((e as Error).name,'RuleError',where+': '+(e as Error).stack)
const live=(b:Book)=>([...b.adapter.records.get('entries')!.values()] as Entry[]).filter(e=>!e.voided&&undoable.has(e.kind))
const TODAY=day(57)

test('every mix of ordinary actions leaves a book that a restore accepts, and undoing a delete changes nothing',async()=>{
  let accepted=0;const compared=new Map<string,number>()
  const seeds=[1,2,3,5,8,13,17,21,27,34,42,51,57,60]
  for(const seed of seeds){
    const r=random(seed),b=new Book(),trail:string[]=[];await openBook(b)
    for(let step=0;step<40;step++){
      const command=nextAction(b,r,step)
      if(command)try{await b.run(command);trail.push(JSON.stringify(command));accepted++}catch(e){refused(e,'run '+seed+' '+JSON.stringify(command))}
      const rows=live(b),entry=rows[Math.floor(r()*rows.length)];if(!entry||r()<.5)continue
      const before=figures(b)
      try{await b.run({id:'d'+step,type:'delete',day:TODAY,entry:entry.id})}catch(e){refused(e,'run '+seed);continue}
      await b.run({id:'r'+step,type:'restore',day:TODAY,entry:entry.id});trail.push('delete and restore '+entry.id)
      assert.deepEqual(figures(b),before,'run '+seed+': '+entry.kind+' came back different\n'+trail.join('\n'))
      compared.set(entry.kind,(compared.get(entry.kind)??0)+1)
    }
    try{await b.restorable()}catch(e){assert.fail('run '+seed+': '+(e as Error).message+'\n'+trail.join('\n'))}
    const debts=[...b.adapter.records.get('documents')!.values()].filter((o):o is Obligation=>(o as Obligation).type==='obligation')
    for(const person of ['ann','raj'])assert.equal(debts.filter(o=>o.person===person).reduce((n,o)=>n+o.remaining,0),await b.balance(person),'run '+seed)
  }
  assert.ok(accepted>=seeds.length*17,'the mix should mostly be accepted, got '+accepted)
  assert.deepEqual([...undoable].filter(kind=>!compared.has(kind)),[],'every kind that can be deleted is compared')
})
test('deleting many entries and restoring them in any order gives the same book',async()=>{
  for(const seed of [1,3,5,8,13,21,30]){
    const r=random(seed),b=new Book();await openBook(b)
    for(let step=0;step<40;step++){const command=nextAction(b,r,step);if(command)await b.run(command).catch(e=>refused(e,'run '+seed))}
    const before=figures(b),gone:string[]=[]
    for(let i=0;i<14;i++){const rows=live(b),entry=rows[Math.floor(r()*rows.length)];if(entry)await b.run({id:'d'+i,type:'delete',day:TODAY,entry:entry.id}).then(()=>gone.push(entry.id),e=>refused(e,'run '+seed))}
    // One that belongs to another deleted entry waits until that one is back.
    let waiting=gone.map(id=>({id,order:r()})).sort((x,y)=>x.order-y.order).map(x=>x.id),tries=0
    while(waiting.length){
      const again:string[]=[]
      for(const id of waiting)await b.run({id:'r'+tries++,type:'restore',day:TODAY,entry:id}).catch(e=>{refused(e,'run '+seed);again.push(id)})
      assert.ok(again.length<waiting.length,'run '+seed+': '+again+' cannot come back');waiting=again
    }
    assert.deepEqual(figures(b),before,'run '+seed);await b.restorable()
  }
})
