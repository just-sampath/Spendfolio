import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Document, Entry, Obligation, Plan, Claim, ReceiptLink, Rollup } from '../../src/domain/core/model'
import { validateIntegrity } from '../../src/data/integrity/integrity'
import type { Operation } from '../../src/data/core/repository'
import { addRollup } from '../../src/domain/core/math'
import { applyRollup } from '../../src/domain/ledger/rollup'
import { Book, cardBook, spend } from '../support/book'
import { nextAction, openBook, random } from '../support/random'

type Fields=Record<string,unknown>
/** A different value of the same kind, or nothing when there is none to offer. */
const altered=(value:unknown):unknown=>{
  if(typeof value==='number')return value+1
  if(typeof value==='boolean')return !value
  if(typeof value==='string')return /^\d{4}-\d\d-\d\d$/.test(value)?value.slice(0,8)+(value.endsWith('15')?'16':'15'):/^\d{4}-\d\d$/.test(value)?'2026-10':value+'x'
  return Array.isArray(value)&&value.length?value.slice(1):undefined
}
/** Every field of a record, nested ones too, with a way to change it in a copy. */
function fieldsOf(record:Fields,depth=0,name='',at=(root:Fields)=>root):{name:string;value:unknown;set:(root:Fields,value:unknown)=>void}[] {
  return Object.keys(record).filter(key=>depth>0||!['id','type','kind'].includes(key)).flatMap(key=>{
    const value=record[key],label=name+'.'+(Array.isArray(record)?'[]':key)
    const inner=value&&typeof value==='object'&&depth<3?fieldsOf(value as Fields,depth+1,label,root=>at(root)[key] as Fields):[]
    return [{name:label,value,set:(root:Fields,next:unknown)=>{at(root)[key]=next}},...inner]
  })
}
const accepts=(b:Book)=>b.restorable().then(()=>true,()=>false)

test('a saved book is refused when any single field differs from its own history',async()=>{
  const tried=new Set<string>(),kept:string[]=[]
  for(const seed of [3,11,57]){
    const r=random(seed*104729),b=new Book();await openBook(b)
    for(let step=0;step<90;step++){const command=nextAction(b,r,step);if(command)await b.run(command).catch(()=>{})}
    await b.run({type:'income',day:'2026-12-28',account:'bank',amount:9_000_000_00})
    await b.run({type:'save',record:{type:'budget',id:'budget:2026-12:food',category:'food',amount:900_00,month:'2026-12'}})
    await b.run({type:'save',record:{type:'template',id:'tea',name:'Tea',amount:20_00,account:'bank',category:'food'}})
    await b.run({type:'save',record:{type:'reserve',id:'rainy',name:'Rainy day',account:'bank',amount:50_00,goal:100_00}})
    await b.restorable()
    for(const store of ['documents','entries'] as const)for(const [id,record] of [...b.adapter.records.get(store)!] as [string,Fields][]){
      const kind=store==='entries'?'entry':String(record.type),rows=b.adapter.records.get(store)!
      for(const {name,value,set} of fieldsOf(record)){
        const next=altered(value);if(next===undefined||tried.has(kind+name))continue
        tried.add(kind+name);const copy=structuredClone(record);set(copy,next);rows.set(id,copy)
        if(await accepts(b))kept.push(kind+name);rows.set(id,record)
      }
      if(store==='entries'||tried.has('without '+kind))continue
      tried.add('without '+kind);rows.delete(id);if(await accepts(b))kept.push('without '+kind);rows.set(id,record)
    }
    await b.restorable()
  }
  assert.ok(tried.size>200,'most kinds of field should be tried, got '+tried.size)
  assert.deepEqual(kept,[],'these changes were accepted')
})

const share=(purchase:string,person='ann')=>'share:'+purchase.length+':'+purchase+':'+person
async function tripBook(){
  const b=await cardBook();await b.account('ann','person');await b.account('raj','person')
  for(const id of ['trip','shed'])await b.run({type:'save',record:{type:'project',id,name:id,kind:'trip',start:'2026-11-01',color:'#777390',people:['ann'],status:'open'}})
  return b
}
/** Changes records that agree with each other, and the month totals with them. */
async function refused(b:Book,change:(book:{entry:(id:string)=>Entry;doc:<T extends Document>(id:string)=>T;put:(document:Document)=>void})=>void){
  await b.restorable()
  const docs=b.adapter.records.get('documents')! as Map<string,Document>,entries=b.adapter.records.get('entries')! as Map<string,Entry>,months=b.adapter.records.get('months')! as Map<string,Rollup>
  change({entry:id=>entries.get(id)!,doc:<T extends Document>(id:string)=>docs.get(id) as T,put:document=>docs.set(document.id,document)})
  const rolls=new Map<string,Rollup>()
  for(const e of entries.values()){const month=e.day.slice(0,7),roll=rolls.get(month)??addRollup(month);applyRollup(roll,e);rolls.set(month,roll)}
  months.clear();for(const [month,roll] of rolls)months.set(month,JSON.parse(JSON.stringify(roll)) as Rollup)
  await assert.rejects(b.restorable())
}
test('a repayment cannot be moved to another share, purchase or loan that would also balance',async()=>{
  const fifo=await tripBook()
  await fifo.run(spend(600_00,{id:'hotel',day:'2026-12-02',project:'trip',shares:[{person:'ann',amount:300_00}]}));await fifo.run(spend(600_00,{id:'lunch',day:'2026-12-03',shares:[{person:'ann',amount:300_00}]}))
  await fifo.run({type:'settle-in',id:'paid',day:'2026-12-05',person:'ann',account:'bank',amount:300_00})
  assert.deepEqual((await fifo.ledger.entry('paid'))!.allocations,[{obligation:share('hotel'),amount:300_00}])
  await refused(fifo,({entry,doc})=>{
    const paid=entry('paid');paid.allocations=[{obligation:share('lunch'),amount:300_00}];delete paid.projectSettlements
    doc<Claim>('hotel').shares[0].settled=0;doc<Claim>('lunch').shares[0].settled=300_00;doc<Obligation>(share('hotel')).remaining=300_00;doc<Obligation>(share('lunch')).remaining=0
  })
  const chosen=await tripBook()
  await chosen.run({type:'lend',id:'loaned',day:'2026-12-01',person:'ann',account:'bank',amount:300_00});await chosen.run(spend(600_00,{id:'hotel',day:'2026-12-02',project:'trip',shares:[{person:'ann',amount:300_00}]}))
  await chosen.run({type:'settle-in',id:'paid',day:'2026-12-05',person:'ann',account:'bank',amount:300_00,purchase:'hotel'})
  await refused(chosen,({entry,doc})=>{
    const paid=entry('paid');paid.allocations=[{obligation:'obligation:loaned',amount:300_00}];delete paid.projectSettlements
    doc<Claim>('hotel').shares[0].settled=0;doc<Obligation>(share('hotel')).remaining=300_00;doc<Obligation>('obligation:loaned').remaining=0
  })
  const direct=await tripBook()
  await direct.run(spend(600_00,{id:'hotel',day:'2026-12-02',project:'trip',shares:[{person:'ann',amount:300_00}]}));await direct.run(spend(600_00,{id:'lunch',day:'2026-12-03',shares:[{person:'ann',amount:300_00}]}))
  await direct.run({type:'card-payment',id:'paid',day:'2026-12-06',card:'card',purchase:'hotel',funding:[{account:'ann',amount:200_00}]})
  await refused(direct,({entry,doc})=>{
    const paid=entry('paid');paid.allocations=[{obligation:share('lunch'),amount:200_00}];delete paid.projectSettlements
    doc<Claim>('hotel').shares[0].settled=0;doc<Claim>('lunch').shares[0].settled=200_00;doc<Obligation>(share('hotel')).remaining=300_00;doc<Obligation>(share('lunch')).remaining=100_00
  })
})
test('a purchase or refund cannot be moved to another trip or category',async()=>{
  const book=async(extra:Record<string,unknown>)=>{const b=await tripBook();await b.run(spend(600_00,{id:'hotel',day:'2026-12-02',...extra}));await b.run({type:'refund',id:'back',day:'2026-12-04',purchase:'hotel',account:'card',amount:100_00});return b}
  await refused(await book({project:'trip'}),({entry,doc})=>{for(const x of [entry('hotel'),entry('back'),doc<Claim>('hotel')])x.project='shed'})
  await refused(await book({}),({entry,doc})=>{for(const x of [entry('hotel'),entry('back'),doc<Claim>('hotel')])x.project='shed'})
  await refused(await book({project:'trip'}),({entry})=>{delete entry('back').project})
  await refused(await book({}),({entry})=>{entry('back').category='travel'})
})
test('an EMI payment cannot change between interest and fee, or move to another installment',async()=>{
  const book=async()=>{
    const b=await cardBook();await b.run(spend(600_00,{id:'phone',day:'2026-11-05'}))
    await b.run({type:'plan',day:'2026-11-05',plan:{type:'plan',id:'plan',name:'Phone',debt:'card',purchase:'phone',certainty:'exact',noCost:false,subsidy:0,installments:[0,1].map(i=>({id:'plan:'+i,due:'2026-1'+(i+1)+'-20',principal:300_00,interest:10_00,fee:10_00,paidPrincipal:0,paidInterest:0,paidFee:0}))}})
    await b.run({type:'emi-payment',id:'emi',day:'2026-12-06',plan:'plan',installment:'plan:0',funding:[{account:'bank',amount:15_00}]});return b
  }
  await refused(await book(),({doc})=>{const [first]=doc<Plan>('plan').installments;assert.deepEqual([first.paidFee,first.paidInterest],[10_00,5_00]);first.paidFee=5_00;first.paidInterest=10_00})
  await refused(await book(),({doc})=>{const [first,second]=doc<Plan>('plan').installments;second.paidFee=first.paidFee;second.paidInterest=first.paidInterest;first.paidFee=0;first.paidInterest=0})
})
test('shares cannot be swapped between friends, and a budget cannot appear from nowhere',async()=>{
  const b=await tripBook();await b.run(spend(600_00,{id:'hotel',day:'2026-12-02',shares:[{person:'ann',amount:200_00},{person:'raj',amount:100_00}]}))
  await refused(b,({entry})=>{entry('hotel').shares=[{person:'ann',amount:100_00},{person:'raj',amount:200_00}]})
  await refused(await tripBook(),({put})=>put({type:'budget',id:'budget:2026-12:food',category:'food',amount:1,month:'2026-12'}))
})
test('a saved change that is missing from the history is refused, wherever it was',async()=>{
  const budget=(amount:number)=>({type:'save',record:{type:'budget',id:'budget:2026-12:food',category:'food',amount,month:'2026-12'}})
  const b=await cardBook()
  // Each of these is replaced by the next one, so the records alone never show that it is gone.
  for(const amount of [900_00,800_00,700_00])await b.run(budget(amount))
  await b.run(spend(123_45,{day:'2026-12-02'}))
  await b.restorable()
  const operations=b.adapter.records.get('operations')! as Map<string,Operation>
  const replaced=[...operations].filter(([,{command:c}])=>c?.type==='save'&&c.record.type==='budget'&&c.record.amount!==700_00)
  assert.equal(replaced.length,2)
  for(const [id,operation] of replaced){
    operations.delete(id);await assert.rejects(b.restorable(),/missing from the history/);operations.set(id,operation)
  }
  const renumbered=(by:number)=>{for(const operation of operations.values())operation.revision!+=by}
  renumbered(1);await assert.rejects(validateIntegrity(b.adapter.source()),/missing from the history/)
  renumbered(-1);await b.restorable()
})
test('the name, type and size of a receipt cannot change, also after it was removed',async()=>{
  const b=await cardBook();await b.run(spend(123_45,{id:'shop',day:'2026-12-02'}))
  const receipt={id:'receipt:made-up',name:'bill.png',mime:'image/png',bytes:new Uint8Array([1,2,3])}
  await b.ledger.command({type:'receipt-add',id:'added',day:'2026-12-03',label:'Receipt',entry:'shop',attachment:receipt.id,receipt:receipt.id},receipt)
  const documents=b.adapter.records.get('documents')! as Map<string,Document>,id='receipt-link:'+receipt.id
  const operations=b.adapter.records.get('operations')! as Map<string,Operation>,saved=operations.get('added')!
  const checkEach=async()=>{
    await b.restorable();const link=documents.get(id) as ReceiptLink
    for(const change of [{name:'other.png'},{mime:'image/webp'},{mime:'text/plain'},{size:4},{size:-8},{size:3.5}]){
      const what=JSON.stringify(change)+(link.removed?' after removal':'')
      documents.set(id,{...link,...change});assert.equal(await accepts(b),false,what)
      // The same change in the history as well, so that the two still agree with each other.
      operations.set('added',{...saved,attachment:{...saved.attachment!,...change}});assert.equal(await accepts(b),false,what+', in both places')
      operations.set('added',saved)
    }
    documents.set(id,link);await b.restorable()
  }
  await checkEach()
  await b.run({type:'receipt-remove',day:'2026-12-04',entry:'shop',attachment:receipt.id})
  await checkEach()
})
