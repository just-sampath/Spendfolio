import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Book, emi, posting } from './support/book'
import type { Entry, Obligation, Plan, Statement } from '../src/domain/model'

/** A small repeatable generator, so a failure names the run that caused it. */
const random=(seed:number)=>()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
const day=(n:number)=>new Date(Date.UTC(2026,10,1+n)).toISOString().slice(0,10)

test('every mix of ordinary actions leaves a book that a restore accepts',async()=>{
  let accepted=0
  for(let seed=1;seed<=40;seed++){
    const r=random(seed),pick=<T>(list:T[])=>list[Math.floor(r()*list.length)],amount=()=>100*(1+Math.floor(r()*500))+(r()<.3?Math.floor(r()*100):0)
    const b=new Book(),trail:string[]=[]
    await b.account('bank','bank',50_000_00);await b.account('card','card');await b.account('other','card');await b.account('ann','person');await b.account('loan','loan',-10_000_00)
    for(let step=0;step<30;step++){
      const entries=[...b.adapter.records.get('entries')!.values()] as Entry[],docs=[...b.adapter.records.get('documents')!.values()] as {type:string;id:string}[]
      const bills=docs.filter(d=>d.type==='statement') as Statement[],plans=docs.filter(d=>d.type==='plan') as Plan[],deleted=docs.filter(d=>d.type==='deletion') as unknown as {entry:string}[]
      const purchases=entries.filter(e=>e.kind==='purchase'),on=day(Math.floor(r()*58)),card=pick(['card','card','other']),entry=pick(entries)?.id,purchase=pick(purchases)?.id,statement=pick(bills)
      const plan=pick(plans),row=plan&&plan.installments.find(i=>!i.actual)
      const command=pick<()=>Record<string,unknown>|undefined>([
        ()=>({type:'purchase',day:on,funding:r()<.3?[{account:card,amount:amount()},{account:'bank',amount:amount()}]:[{account:pick([card,'bank']),amount:amount()}],category:'food',shares:[],...(r()<.2?{nextCycle:[card]}:{})}),
        ()=>({type:'purchase',day:on,funding:[{account:card,amount:5000_00}],category:'food',shares:[{person:'ann',amount:500_00}]}),
        ()=>({type:'card-payment',day:on,card,funding:[{account:'bank',amount:amount()}],...(r()<.4&&statement?{statement:statement.id}:{})}),
        ()=>purchase?{type:'refund',day:on,account:pick([card,'bank']),purchase,amount:amount()}:undefined,
        ()=>({type:'cashback',day:on,account:card,amount:amount()}),
        ()=>({type:pick(['lend','borrow','settle-in','settle-out']),day:on,person:'ann',account:'bank',amount:amount()}),
        ()=>({type:'statement',day:day(57),statement:{id:pick(['s1','s2','s3']),name:'Bill',card,start:day(0),close:day(Math.floor(r()*50)),due:day(57),total:amount()*4,minimum:0,rounding:r()<.2}}),
        ()=>statement?{type:'statement',day:day(57),statement:{id:statement.id,name:'Bill',card:statement.card,start:statement.start,close:statement.close,due:statement.due,total:amount()*4,minimum:0,rounding:false}}:undefined,
        ()=>statement&&r()<.4?{type:'statement-withdraw',day:day(57),statement:statement.id}:undefined,
        ()=>entry&&statement?{type:'bill-link',day:day(57),entry,...(r()<.7?{statement:statement.id,...(r()<.5?{amount:amount()}:{})}:{})}:undefined,
        ()=>purchase?{type:'bill-link',day:day(57),entry:purchase,nextCycle:r()<.6?[card]:[]}:undefined,
        ()=>purchase?emi('plan'+step,purchase,5000_00,2,day(5)):undefined,
        ()=>plan?{type:pick(['emi-convert','emi-convert','plan-cancel']),day:on,plan:plan.id}:undefined,
        ()=>row?{type:'emi-bill',day:on,plan:plan.id,installment:row.id,actual:posting(on,row.principal)}:undefined,
        ()=>entry?{type:'reversal',day:on,entry}:undefined,
        ()=>entry?{type:'delete',day:day(57),entry}:undefined,()=>entry?{type:'delete',day:day(57),entry}:undefined,
        ()=>deleted.length?{type:'restore',day:day(57),entry:pick(deleted).entry}:undefined,
      ])()
      if(!command)continue
      trail.push(JSON.stringify(command))
      try{await b.run(command);accepted++}catch(e){assert.equal((e as Error).name,'RuleError','run '+seed+': '+(e as Error).stack+'\n'+trail.at(-1))}
    }
    try{await b.restorable()}catch(e){assert.fail('run '+seed+': '+(e as Error).message+'\n'+trail.join('\n'))}
    const open=(docs:Iterable<unknown>)=>([...docs] as Obligation[]).filter(o=>o.type==='obligation').reduce((n,o)=>n+o.remaining,0)
    assert.equal(open(b.adapter.records.get('documents')!.values()),await b.balance('ann'),'run '+seed)
  }
  assert.ok(accepted>500,'the mix should mostly be accepted, got '+accepted)
})
