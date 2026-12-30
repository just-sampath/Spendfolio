import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Book, RecordedAdapter } from './support/book'
import { effective, shows, totals } from './support/effective'
import { day, nextAction, openBook, random } from './support/random'
import { Ledger } from '../src/data/repository'
import type { Write } from '../src/data/repository'
import { monthReports, monthRolls, queryEvents } from '../src/data/queries'
import type { Filters, QueryCursor } from '../src/data/queries'
import { addRollup, monthEnd } from '../src/domain/math'
import { applyRollup } from '../src/domain/ledger/rollup'
import type { Document, Entry, Rollup } from '../src/domain/model'

const december={from:'2026-12-01',through:'2026-12-31'}
const shop={label:'Lamp',merchant:'Corner shop',tags:['work'],note:'Gift note'}
const ways:Filters[]=[{},{merchant:'corner shop'},{tag:'WORK'},{search:'lamp'},{search:'gift'},{search:'work'}]
async function plain(){const b=new Book();await b.account('bank','bank',100_000_00);await b.account('card','card');await b.account('fund','investment');await b.account('ann','person');return b}
const buy=(amount:number,extra:Record<string,unknown>={})=>({type:'purchase',funding:[{account:'bank',amount}],category:'shopping',shares:[],...shop,...extra})
/** Spending, income, money in, money out and the count, as Insights and Activity show them. */
async function shown(b:Book,f:Filters){
  const read=async(report:boolean)=>{const rolls=await monthReports(b.ledger,{...f,report}),t=totals(rolls,rolls.reduce((n,x)=>n+x.entries,0)) as Record<string,number>;return [t.spend,t.income,t.cashIn,t.cashOut,t.entries]}
  const insights=await read(true);assert.deepEqual(await read(false),insights,'Activity and Insights agree under '+JSON.stringify(f));return insights
}
async function list(l:Ledger,f:Filters){const rows:Entry[]=[];let next:QueryCursor|undefined;do{const p=await queryEvents(l,f,next);rows.push(...p.items);next=p.next}while(next);return rows}

test('a corrected entry counts once, as its replacement, under every filter',async()=>{
  const cases:[Record<string,unknown>,Record<string,unknown>,Filters,number[]][]=[
    [buy(100_00),buy(150_00),{kind:'purchase'},[150_00,0,0,150_00,1]],
    [{type:'income',account:'bank',amount:100_00,...shop},{type:'income',account:'bank',amount:150_00,...shop},{kind:'income'},[0,150_00,150_00,0,1]],
    [{type:'transfer',from:'bank',to:'fund',amount:100_00,...shop},{type:'transfer',from:'bank',to:'fund',amount:150_00,...shop},{kind:'transfer'},[0,0,0,150_00,1]],
  ]
  for(const [first,second,kind,expected] of cases){
    const b=await plain();await b.run({id:'first',...first});await b.run({id:'fix',type:'correct',day:'2026-12-02',entry:'first',replacement:{id:'fix:corrected',day:'2026-12-01',...second}})
    for(const f of [...ways,kind,{...kind,merchant:'Corner shop'},{accounts:['bank'],tag:'work'},{category:first.type==='purchase'?'shopping':undefined}]){
      assert.deepEqual(await shown(b,{...f,...december}),expected,JSON.stringify(f));assert.deepEqual(await shown(b,{...f,from:'2026-12-01',through:'2026-12-01'}),expected)
    }
    // The history still shows what was entered first.
    assert.deepEqual((await list(b.ledger,{merchant:'Corner shop'})).map(e=>e.id).sort(),['first','fix:corrected','fix:reversal']);assert.equal((await list(b.ledger,december)).length,3)
  }
})
test('an entry corrected away, taken back the same day or deleted counts as nothing, and a moved one only where it is now',async()=>{
  for(const undo of [{type:'correct',day:'2026-12-02'},{type:'reversal',day:'2026-12-01'},{type:'delete',day:'2026-12-02'}]){
    const b=await plain();await b.run({id:'first',...buy(100_00)});await b.run({id:'undo',...undo,entry:'first'})
    for(const f of [...ways,{kind:'purchase' as const}])assert.deepEqual(await shown(b,{...f,...december}),[0,0,0,0,0],undo.type+' '+JSON.stringify(f))
  }
  const b=await plain();await b.run({id:'first',...buy(100_00)})
  await b.run({id:'fix',type:'correct',day:'2026-12-02',entry:'first',replacement:{id:'fix:corrected',...buy(150_00),day:'2026-11-30',merchant:'Other shop'}})
  assert.deepEqual(await shown(b,{merchant:'Corner shop'}),[0,0,0,0,0]);assert.deepEqual(await shown(b,{...december,kind:'purchase'}),[0,0,0,0,0])
  assert.deepEqual(await shown(b,{merchant:'Other shop'}),[150_00,0,0,150_00,1])
})
test('money that came back on a later day stays a movement of its own',async()=>{
  const b=await plain();await b.run({id:'first',...buy(100_00)});await b.run({type:'reversal',day:'2026-12-05',entry:'first'})
  assert.deepEqual(await shown(b,december),[0,0,100_00,100_00,2]);assert.deepEqual(await shown(b,{...december,through:'2026-12-04'}),[100_00,0,0,100_00,1])
  // It gives back what it reverses, so it goes under the same merchant and tags.
  for(const f of [{merchant:'corner shop'},{tag:'WORK'},{search:'work'},{search:'corner'}] as Filters[]){assert.deepEqual(await shown(b,{...december,...f}),[0,0,100_00,100_00,2],JSON.stringify(f));assert.equal((await list(b.ledger,{...december,...f})).length,2)}
  assert.deepEqual(await shown(b,{merchant:'Corner shop',from:'2026-12-02'}),[-100_00,0,100_00,0,1]);assert.deepEqual(await shown(b,{merchant:'Corner shop',kind:'purchase'}),[100_00,0,0,100_00,1]);assert.deepEqual(await shown(b,{merchant:'Corner shop',kind:'reversal'}),[-100_00,0,100_00,0,1])
  await b.run({type:'amend',day:'2026-12-06',entry:'first',label:'Lamp',merchant:'New name',tags:['home']})
  assert.deepEqual(await shown(b,{merchant:'New name'}),[0,0,100_00,100_00,2]);assert.deepEqual(await shown(b,{tag:'home'}),[0,0,100_00,100_00,2]);assert.deepEqual(await shown(b,{merchant:'Corner shop'}),[0,0,0,0,0])
  // Income and transfers taken back later do the same.
  for(const entry of [{type:'income',account:'bank',amount:70_00},{type:'transfer',from:'bank',to:'fund',amount:70_00}]){
    const c=await plain();await c.run({id:'first',...entry,...shop});await c.run({type:'reversal',day:'2026-12-05',entry:'first'});assert.deepEqual(await shown(c,{merchant:'Corner shop'}),[0,0,70_00,70_00,2],entry.type)
  }
})
test('a refund counts under the merchant and tags of its purchase, as they are now',async()=>{
  const b=await plain();await b.run({id:'lamp',...buy(120_00)});await b.run({id:'back',type:'refund',day:'2026-12-05',account:'bank',purchase:'lamp',amount:30_00})
  const net=[90_00,0,30_00,120_00,2]
  for(const f of [{merchant:'Corner shop'},{tag:'work'},{search:'corner'},{merchant:'corner shop',tag:'Work',category:'shopping'},{accounts:['bank'],merchant:'Corner shop'}])assert.deepEqual(await shown(b,{...f,...december}),net,JSON.stringify(f))
  assert.deepEqual((await list(b.ledger,{merchant:'Corner shop'})).map(e=>[e.id,e.kind,e.day,e.merchant]),[['back','refund','2026-12-05',undefined],['lamp','purchase','2026-12-01','Corner shop']])
  // It keeps its own type and date.
  assert.deepEqual(await shown(b,{...december,merchant:'Corner shop',kind:'refund'}),[-30_00,0,30_00,0,1]);assert.deepEqual(await shown(b,{...december,merchant:'Corner shop',kind:'purchase'}),[120_00,0,0,120_00,1])
  assert.deepEqual(await shown(b,{from:'2026-12-02',merchant:'Corner shop'}),[-30_00,0,30_00,0,1])
  await b.run({type:'amend',day:'2026-12-06',entry:'lamp',label:'Lamp',merchant:'New name',tags:['home']})
  assert.deepEqual(await shown(b,{merchant:'New name'}),net);assert.deepEqual(await shown(b,{tag:'home'}),net);assert.deepEqual(await shown(b,{merchant:'Corner shop'}),[0,0,0,0,0])
  // A merchant entered on the refund wins. Its tags are added to the purchase's.
  await b.run({type:'amend',day:'2026-12-06',entry:'back',label:'Money back',merchant:'Marketplace',tags:['returns']})
  assert.deepEqual(await shown(b,{merchant:'New name'}),[120_00,0,0,120_00,1]);assert.deepEqual(await shown(b,{merchant:'Marketplace'}),[-30_00,0,30_00,0,1])
  assert.deepEqual(await shown(b,{tag:'home'}),net);assert.deepEqual(await shown(b,{tag:'returns'}),[-30_00,0,30_00,0,1])
})
test('a refund follows its purchase through a correction, and cashback keeps only a merchant of its own',async()=>{
  const b=await plain();await b.run({id:'lamp',...buy(120_00)});await b.run({id:'back',type:'refund',day:'2026-12-05',account:'bank',purchase:'lamp',amount:30_00})
  await b.run({id:'gone',type:'delete',day:'2026-12-06',entry:'back'});await b.run({id:'fix',type:'correct',day:'2026-12-06',entry:'lamp',replacement:{id:'fix:corrected',...buy(150_00),day:'2026-12-01',merchant:'Right shop'}});await b.run({id:'again',type:'restore',day:'2026-12-06',entry:'back'})
  assert.deepEqual(await shown(b,{merchant:'Right shop'}),[120_00,0,30_00,150_00,2]);assert.deepEqual(await shown(b,{merchant:'Corner shop'}),[0,0,0,0,0])
  await b.run({type:'cashback',day:'2026-12-07',account:'bank',purchase:'fix:corrected',amount:5_00});assert.deepEqual(await shown(b,{merchant:'Right shop'}),[120_00,0,30_00,150_00,2])
  await b.run({type:'cashback',day:'2026-12-07',account:'bank',purchase:'fix:corrected',amount:5_00,merchant:'Right shop'});assert.deepEqual(await shown(b,{merchant:'Right shop'}),[120_00,0,35_00,150_00,3])
})
test('refunds take their place in a merchant list of several pages, in every order',async()=>{
  const b=await plain();for(let i=0;i<130;i++)await b.run({id:'p'+i,...buy(100_00+i*100),day:'2026-1'+(i%2+1)+'-'+String(i%28+1).padStart(2,'0'),time:i%3?undefined:'1'+i%10+':00'})
  for(let i=0;i<60;i++)await b.run({id:'r'+i,type:'refund',day:'2026-12-'+String(i%24+3).padStart(2,'0'),account:'bank',purchase:'p'+i%24,amount:100+i})
  const entries=[...b.adapter.records.get('entries')!.values()] as Entry[],match=shows(entries),lex=(x:string,y:string)=>x===y?0:x<y?-1:1
  const old=(x:Entry,y:Entry)=>lex(x.day,y.day)||lex(x.time??'',y.time??'')||lex(x.id,y.id)
  for(const f of [{merchant:'Corner shop'},{merchant:'Corner shop',from:'2026-12-04',through:'2026-12-20'},{tag:'work',kind:'refund' as const}])for(const [order,sort] of [['old',old],['new',(x,y)=>old(y,x)],['amount',(x,y)=>y.amount-x.amount||old(y,x)]] as [Filters['order'],typeof old][]){
    assert.deepEqual((await list(b.ledger,{...f,order})).map(e=>e.id),entries.filter(e=>match(e,f)).sort(sort).map(e=>e.id),order+' '+JSON.stringify(f))
  }
})
/** The same book as if only the entries that count had ever been saved. */
async function onlyEffective(b:Book){
  const entries=effective([...b.adapter.records.get('entries')!.values()] as Entry[]),months=new Map<string,Rollup>(),adapter=new RecordedAdapter()
  for(const e of entries){const month=e.day.slice(0,7),roll=months.get(month)??addRollup(month);applyRollup(roll,e);months.set(month,roll)}
  const docs=([...b.adapter.records.get('documents')!.values()] as Document[]).filter(d=>!['reversed','deletion','correction'].includes(d.type)).map(d=>d.type==='catalog'?{...d,months:[...months.keys()].sort()}:d)
  await adapter.compareAndWrite(0,[...docs.map((d):Write=>({store:'documents',id:d.id,value:d,bucket:d.type,order:d.id})),...entries.map((e):Write=>({store:'entries',id:e.id,value:e,bucket:e.day.slice(0,7),order:e.day.slice(-2)+':'+e.id})),...[...months].map(([id,value]):Write=>({store:'months',id,value}))])
  return {entries,ledger:new Ledger(adapter)}
}
/** Rewrites every cancelled pair the way the first version saved it: no flag on the
 * entry, and the cancelled amount counted as money in or out once more. */
async function asEarlierVersion(b:Book){
  const entries=[...b.adapter.records.get('entries')!.values()] as Entry[],at=new Map(entries.map(e=>[e.id,e])),writes:Write[]=[],months=new Map<string,Rollup>()
  for(const e of entries){
    if(e.hidden)return false
    const {voided,...rest}=e,original=e.kind==='reversal'?at.get(e.linked!)!:undefined
    const saved=original?.day===e.day?{...rest,cashIn:original.cashOut,cashOut:original.cashIn}:rest
    if(voided||saved!==rest)writes.push({store:'entries',id:e.id,value:saved,bucket:e.day.slice(0,7),order:e.day.slice(-2)+':'+e.id})
    if(saved!==rest){const id=e.day.slice(0,7),roll=months.get(id)??structuredClone(b.adapter.records.get('months')!.get(id)) as Rollup;const twice=original!.cashIn+original!.cashOut;roll.cashIn+=twice;roll.cashOut+=twice;months.set(id,roll)}
  }
  await b.adapter.compareAndWrite(await b.adapter.revision(),[...writes,...[...months].map(([id,value]):Write=>({store:'months',id,value}))]);return writes.length>0
}
test('for any book and any mix of filters, totals and lists are those of its effective entries alone',async()=>{
  let compared=0,older=0
  for(let seed=1;seed<=60;seed++){
    const r=random(seed),pick=<T>(xs:T[])=>xs[Math.floor(r()*xs.length)],b=new Book();await openBook(b)
    for(let step=0;step<45;step++){const c=nextAction(b,r,step);if(c&&(seed%3||!['delete','restore'].includes(String(c.type))))await b.run(c).catch(e=>assert.equal((e as Error).name,'RuleError',(e as Error).stack))}
    const twin=await onlyEffective(b),entries=[...b.adapter.records.get('entries')!.values()] as Entry[],match=shows(entries)
    const parts:(()=>Filters)[]=[()=>({merchant:pick(['corner shop','CAFÉ'])}),()=>({tag:pick(['work','gift','later'])}),()=>({search:pick(['gift','corner','test','renamed','corrected','work'])}),()=>({kind:pick(['purchase','income','transfer','refund','reversal','cashback','card-payment'])}),()=>({category:pick(['food','travel','other'])}),()=>({project:'trip'}),()=>({person:'ann'}),()=>({accounts:pick([['bank'],['card'],['card','bank'],['cash','fund']])})]
    const range=()=>pick<()=>Filters>([()=>({}),()=>({from:'2026-11-01',through:monthEnd('2026-11')}),()=>({from:day(Math.floor(r()*30))}),()=>{const at=Math.floor(r()*50);return {from:day(at),through:day(at+Math.floor(r()*12))}}])()
    const check=async(where:string)=>{
      const filters:Filters[]=[{},...parts.map(p=>p()),...Array.from({length:14},()=>({...pick(parts)(),...pick(parts)()}))].map(f=>({...f,...range()}))
      for(const f of filters){
        const at=where+' '+seed+' '+JSON.stringify(f),mine=twin.entries.filter(e=>match(e,f)),count=(rolls:Rollup[])=>totals(rolls,rolls.reduce((n,x)=>n+x.entries,0))
        for(const report of [true,false]){
          const got=count(await monthReports(b.ledger,{...f,report}));assert.deepEqual(got,count(await monthReports(twin.ledger,{...f,report})),at)
          if(!report||!f.accounts)assert.deepEqual(got,totals(mine,mine.length),at)
        }
        const rows=(await list(b.ledger,f)).map(e=>e.id);assert.deepEqual([...rows].sort(),entries.filter(e=>!e.hidden&&match(e,f)).map(e=>e.id).sort(),at);compared++
      }
      const summaries=(await monthRolls(b.ledger,['2026-11','2026-12'])).filter(x=>x.entries);assert.deepEqual(summaries.map(x=>totals([x],x.entries)),(await monthRolls(twin.ledger,['2026-11','2026-12'])).map(x=>totals([x],x.entries)),where+' '+seed)
    }
    await check('book');if(await asEarlierVersion(b)){older++;await check('book saved by the earlier version')}
  }
  assert.ok(compared>1500&&older>10,compared+' comparisons, '+older+' earlier books')
})
