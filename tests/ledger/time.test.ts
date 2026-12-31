import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Amendment,Command,Entry} from '../../src/domain/core/model'
import {Ledger,MemoryAdapter} from '../../src/data/core/repository'
import {queryEvents} from '../../src/data/core/queries'
import type {Filters,QueryCursor} from '../../src/data/core/queries'

const day='2026-03-10'
const posting=(id:string,time?:string,date=day,amount=100,account='cash'):Extract<Command,{type:'purchase'}>=>({
  type:'purchase',id,label:'Receipt '+id,day:date,...(time===undefined?{}:{time,manual:true}),funding:[{account,amount}],category:'food',shares:[]
})
async function fixture(){
  const l=new Ledger(new MemoryAdapter())
  for(const id of ['cash','bank'])await l.command({type:'account',id:'open-'+id,day:'2026-02-01',label:'Open '+id,account:{type:'account',id,name:id,kind:'bank',balance:0},opening:100_000})
  return l
}
const lex=(a:string,b:string)=>a===b?0:a<b?-1:1
const chrono=(a:Entry,b:Entry)=>lex(a.day,b.day)||lex(a.time??'',b.time??'')||lex(a.id,b.id)
async function all(l:Ledger,f:Filters) {
  const rows:Entry[]=[]
  let next:QueryCursor|undefined
  do{const p=await queryEvents(l,f,next);assert.ok(p.items.length<=50);rows.push(...p.items);next=p.next}while(next)
  assert.equal(new Set(rows.map(e=>e.id)).size,rows.length)
  return rows
}

test('local clock ordering remains exact across storage boundaries, unknown times and same-minute ties',async()=>{
  const l=await fixture(),expected:Entry[]=[]
  // Intentionally scramble local clock order relative to lexicographic ID and
  // cover more than one underlying 96-row storage page on a single date.
  for(let i=0;i<145;i++){
    const time=i%11===0?undefined:i%13===0?'00:00':`${String((i*17)%24).padStart(2,'0')}:${String((i*7)%60).padStart(2,'0')}`
    const c=posting('day-'+String(i).padStart(3,'0'),time,day,100+(i%3),i%17===0?'bank':'cash')
    await l.command(c);const e=(await l.entry(c.id))!;assert.equal(e.time,c.time);expected.push(e)
  }
  for(const c of [posting('older','23:59','2026-03-09'),posting('newer','00:00','2026-03-11'),posting('next-month','00:01','2026-04-01'),posting('last-month',undefined,'2026-02-28')]){
    await l.command(c);const e=(await l.entry(c.id))!;assert.equal(e.time,c.time);expected.push(e)
  }
  for(const order of ['old','new','amount'] as const){
    const compare=order==='old'?chrono:order==='new'?(a:Entry,b:Entry)=>chrono(b,a):(a:Entry,b:Entry)=>b.amount-a.amount||chrono(b,a)
    const rows=await all(l,{kind:'purchase',order})
    assert.deepEqual(rows.map(e=>e.id),[...expected].sort(compare).map(e=>e.id))
    // Refresh an already-visible window through a single local read, then
    // continue at the next ordinary 50-entry page from the new cursor.
    const refreshed=await queryEvents(l,{kind:'purchase',order},undefined,113)
    assert.equal(refreshed.items.length,113)
    assert.ok(refreshed.next)
    const continuation=await queryEvents(l,{kind:'purchase',order},refreshed.next)
    assert.deepEqual([...refreshed.items,...continuation.items].map(entry=>entry.id),rows.map(entry=>entry.id))
    const filtered=await all(l,{account:'cash',kind:'purchase',order,from:day,through:day})
    assert.deepEqual(filtered.map(e=>e.id),expected.filter(e=>e.day===day&&e.legs.some(x=>x.account==='cash')).sort(compare).map(e=>e.id))
  }
  const first=await queryEvents(l,{kind:'purchase'})
  await l.command(posting('extra','08:12'))
  await assert.rejects(queryEvents(l,{kind:'purchase'},first.next),/changed|restart/i)
})

test('manual posting time is preserved verbatim, while correction keeps the original reversal time and replacement time',async()=>{
  const l=await fixture()
  const original=posting('timed','00:01')
  await l.command(original)
  const replacement=posting('fix:corrected','23:59',day,110)
  await l.command({type:'correct',id:'fix',day,label:'Correction',entry:original.id,reason:'Fix local clock and amount',replacement})
  assert.equal((await l.entry(original.id))?.time,'00:01')
  assert.equal((await l.entry('fix:reversal'))?.time,'00:01')
  assert.equal((await l.entry(replacement.id))?.time,'23:59')
  await l.command(posting('old'))
  await l.command({type:'correct',id:'fix-old',day,label:'Correction old',entry:'old',reason:'Earlier entry had no time',replacement:posting('fix-old:corrected','12:34')})
  assert.equal((await l.entry('fix-old:reversal'))?.time,undefined)
  assert.equal((await l.entry('fix-old:corrected'))?.time,'12:34')
  await assert.rejects(l.command({...posting('invalid','24:00')}),/time|HH:mm/i)
  await assert.rejects(l.command({...posting('missing'),manual:true}),/time|HH:mm/i)
})

test('explicit time amendment updates ordering and records the old time without changing historic day or amounts',async()=>{
  const l=await fixture()
  await l.command(posting('early','00:05'))
  await l.command(posting('late','23:59'))
  assert.equal((await queryEvents(l,{kind:'purchase'})).items[0].id,'late')
  await l.command({type:'amend',id:'clock-audit',entry:'early',day,label:'Correct clock time',time:'23:59'})
  assert.equal((await l.document<Amendment>('clock-audit'))?.previous.time,'00:05')
  const updated=(await l.entry('early'))!
  assert.equal(updated.time,'23:59');assert.equal(updated.day,day);assert.equal(updated.amount,100)
  const rows=await all(l,{kind:'purchase',order:'old'})
  assert.deepEqual(rows.map(e=>e.id),['early','late'])
  await l.command({type:'amend',id:'label-audit',entry:'early',day,label:'Correct description'})
  assert.equal((await l.entry('early'))?.time,'23:59')
})
