import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ledger, MemoryAdapter, type Operation, type Store, type Write } from '../../src/data/core/repository'
import { demoBook } from '../../src/data/demo/demo'
import { validateIntegrity, type RecordSource } from '../../src/data/integrity/integrity'
import type { Entry, Statement, Rewards, Command } from '../../src/domain/core/model'

/** Capture the same committed source facts the archive validator independently projects. */
class CapturedBook extends MemoryAdapter {
  readonly records=new Map<Store,Map<string,unknown>>()
  override async compareAndWrite(revision:number,writes:Write[]){
    const ok=await super.compareAndWrite(revision,writes)
    if(ok)for(const w of writes){const rows=this.records.get(w.store)??new Map<string,unknown>();this.records.set(w.store,rows);if(w.remove)rows.delete(w.id);else rows.set(w.id,structuredClone(w.value))}
    return ok
  }
  source(change?:(store:Store,id:string,v:unknown)=>unknown):RecordSource {
    const all=structuredClone(this.records)
    if(change)for(const [store,rows] of all)for(const [id,value] of rows){const next=change(store,id,value);if(next===null)rows.delete(id);else if(next!==undefined)rows.set(id,next)}
    return {async *scan<T>(store:Store){for(const [id,value] of all.get(store)??[])yield {hash:id,value:value as T}},async entry(id){return all.get('entries')?.get(id) as Entry|undefined},async operationHash(id){return id}}
  }
}
const m=(id:string,day='2026-03-10')=>({id,day,label:id})
async function rewardBook(){
  const adapter=new CapturedBook(),l=new Ledger(adapter),record=(c:Command)=>l.command(c)
  await record({...m('card-create'),type:'account',opening:0,account:{type:'account',id:'card',name:'Card',kind:'card',balance:0,limit:50000}})
  const program={type:'reward-program' as const,id:'reward-program:card',card:'card',name:'Rewards',checkout:{points:1,value:100},statement:{points:1,value:100,minimumPoints:10}}
  await record({...m('program'),type:'reward-program',program})
  await record({...m('earn'),type:'reward',card:'card',kind:'earn',points:100})
  await record({...m('coffee'),time:'10:31',manual:true,type:'purchase',category:'food',checkout:3500,redemption:{card:'card',points:30},funding:[{account:'card',amount:500}],shares:[]})
  await record({...m('free-purchase'),time:'11:02',manual:true,type:'purchase',category:'food',checkout:2000,redemption:{card:'card',points:20},funding:[],shares:[]})
  await record({...m('estimate'),type:'cashback-expectation',purchase:'coffee',rateBps:2000,amount:100})
  await record({...m('direct-cashback','2026-03-11'),type:'cashback',account:'card',amount:100})
  await record({...m('associate','2026-03-11'),type:'link-cashback',purchase:'coffee',credit:'direct-cashback'})
  await record({...m('statement','2026-03-12'),type:'statement',statement:{id:'bill',card:'card',name:'Cycle',start:'2026-03-01',close:'2026-03-12',due:'2026-04-01',total:400,minimum:100,rounding:false}})
  await record({...m('credit','2026-03-13'),time:'12:21',manual:true,type:'reward-credit',card:'card',points:10,amount:1000,statementCredit:{id:'bill',amount:200,minimum:100}})
  await record({...m('new-rate','2026-03-14'),type:'reward-program',program:{...program,checkout:{points:1,value:50},statement:{...program.statement,value:50}}})
  await record({...m('amend-time','2026-03-14'),type:'amend',entry:'coffee',time:'10:43',label:'coffee'})
  return {adapter,l}
}

test('restore integrity rebuilds exact reward and cashback postings after a subsequent rate and time edit',async()=>{
  const {adapter,l}=await rewardBook()
  await validateIntegrity(adapter.source())
  assert.equal((await l.entry('coffee'))?.time,'10:43')
  assert.equal((await l.entry('free-purchase'))?.amount,0)
  assert.deepEqual((await l.entry('free-purchase'))?.legs,[])
  assert.equal((await l.entry('direct-cashback'))?.linked,'coffee')
  assert.equal((await l.document<Statement>('bill'))?.creditApplied,200)
})

test('restore integrity rejects corrupted point movements, statement credit, cashback link, and local time',async()=>{
  const {adapter}=await rewardBook()
  await assert.rejects(validateIntegrity(adapter.source((store,id,value)=>store==='documents'&&id==='reward:coffee'?{...value as Rewards,points:-25}:undefined)),/Reward transaction|conversion rate|points/i)
  await assert.rejects(validateIntegrity(adapter.source((store,id,value)=>store==='documents'&&id==='bill'?{...value as Statement,creditApplied:250}:undefined)),/Statement credits|Statement repayments/i)
  await assert.rejects(validateIntegrity(adapter.source((store,id)=>store==='documents'&&id==='associate'?null:undefined)),/Cashback association|Later cashback/i)
  await assert.rejects(validateIntegrity(adapter.source((store,id,value)=>store==='entries'&&id==='coffee'?{...value as Entry,time:'10:45'}:undefined)),/Transaction time/i)
})


test('every points movement says what it is, in the book, on restore and in the sample book',async()=>{
  const {adapter,l}=await rewardBook()
  const untyped=(points:number,id='untyped')=>({...m(id),type:'reward',card:'card',points}) as unknown as Command
  for(const points of [40,-40])await assert.rejects(l.command(untyped(points)),/manual reward action/)
  const withoutKind=adapter.source((store,id,value)=>{
    if(store==='documents'&&id==='earn'){const {kind,...row}=value as Rewards;assert.equal(kind,'earn');return row}
    if(store==='operations'&&id==='earn')return {...value as Operation,command:untyped(100,'earn')}
  })
  await assert.rejects(validateIntegrity(withoutKind),/Unknown rewards posting type/)

  const sample=await (await demoBook()).related<Rewards>('reward','card','card')
  assert.deepEqual(sample.map(row=>[row.kind,row.points]).sort(),[['adjust',-625],['earn',4270]])
})

test('restore integrity accepts a zero-funded purchase reversal and preserves the original converted value',async()=>{
  const {adapter,l}=await rewardBook()
  await l.command({...m('void-free','2026-03-15'),manual:true,time:'13:11',type:'reversal',entry:'free-purchase'})
  await validateIntegrity(adapter.source())
  const undo=await l.entry('void-free')
  assert.equal(undo?.amount,0);assert.deepEqual(undo?.legs,[]);assert.equal(undo?.rewardUse?.value,2000)
  assert.equal((await l.document<Rewards>('reward:void-free'))?.points,20)
})
