import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { defaultCatalog, type Entry } from '../../src/domain/core/model'
import { fmt } from '../../src/domain/core/math'
import { arrange } from '../../src/ui/shared/core/arrange'
import { chartAxis, shortRupees } from '../../src/ui/shared/components/chart'
import { IDLE_LIMIT, idleGuard } from '../../src/ui/shell/lock/idle'
import { iconInk } from '../../src/ui/shared/components/tint'
import { saveAppearance, watchAppearance } from '../../src/ui/shared/device/appearance'
import { remind, reminderState } from '../../src/ui/shared/device/reminders'
import type { Workspace } from '../../src/ui/shared/core/types'

const plain=(s:string)=>s.replace(/\s/g,'')
test('amounts always show paise',()=>{
  assert.deepEqual([10050,12000,0,-0,-5,1_00_000_00].map(n=>plain(fmt(n))),['₹100.50','₹120.00','₹0.00','₹0.00','−₹0.05','₹1,00,000.00'])
})
test('chart marks are round rupees that grow evenly, never ₹0k',()=>{
  assert.deepEqual(chartAxis(500_00).marks.map(m=>m.label),['₹600','₹400','₹200','₹0'])
  assert.deepEqual(chartAxis(6_700_00).marks.map(m=>m.label),['₹7.5k','₹5k','₹2.5k','₹0'])
  assert.deepEqual(chartAxis(1_40_000_00).marks.map(m=>m.label),['₹1.5L','₹1L','₹50k','₹0'])
  assert.deepEqual([0,100].map(n=>chartAxis(n).marks[0].label),['₹3','₹3'])
  for(let n=1;n<1e13;n=Math.ceil(n*1.37)){const {top,marks}=chartAxis(n);assert.ok(top>=n,'the tallest bar fits, '+n);assert.equal(new Set(marks.map(m=>m.label)).size,4,'labels differ at '+n);assert.ok(n<900||top<=n*2.6,'the chart is not mostly empty at '+n)}
  assert.deepEqual([999,1000,99_999,2_50_000,3_00_00_000].map(shortRupees),['₹999','₹1k','₹100k','₹2.5L','₹3Cr'])
})
/** WCAG contrast between two colours. */
function contrast(a:string,b:string){
  const light=(hex:string)=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b}
  const [x,y]=[light(a),light(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05)
}
test('row icons stand out on every category colour and in dark mode',async()=>{
  for(const tint of [...defaultCatalog().categories.map(c=>c.tint),'#dbc9e8','#1b262a','#ffffff','#000000','#777777','#0044cc'])assert.ok(contrast(iconInk(tint),tint)>=3,tint)
  const tokens=await readFile(new URL('../../src/ui/styles/tokens.css',import.meta.url),'utf8'),dark=tokens.slice(tokens.indexOf('[data-theme=dark]'))
  const colour=(name:string,css:string)=>new RegExp('--'+name+':(#[0-9a-f]{6})').exec(css)![1]
  for(const css of [tokens,dark])assert.ok(contrast(colour('quiet',css),colour('soft-ink',css))>=4.5)
  const desk=await readFile(new URL('../../src/ui/styles/desk.css',import.meta.url),'utf8')
  assert.ok(!/\.entry-icon[^{]*\{[^}]*[;{]color:#/.test(desk),'no fixed icon colour that ignores the theme')
})
test('lists keep a stable, readable order and leave out withdrawn bills and cancelled quotes',()=>{
  const named=(...names:string[])=>names.map((name,i)=>({id:'x'+i,name}))
  const w=arrange({accounts:named('ICICI','axis 10','Axis 2'),catalog:defaultCatalog(),recent:[] as Entry[],rewards:[],rewardPrograms:[],reserves:named('Trip','Car'),templates:named('Tea','Bus'),months:[],
    statements:[{id:'a',name:'Oct',close:'2026-10-10'},{id:'b',name:'Dec',close:'2026-12-10'},{id:'c',name:'Nov',close:'2026-11-10',withdrawn:'2026-12-01'}],
    plans:[{id:'1',name:'Phone',closed:'2026-10-01'},{id:'2',name:'TV'},{id:'3',name:'Laptop'},{id:'4',name:'Camera',cancelled:'2026-10-01'}],
    projects:[{id:'1',name:'Goa',start:'2026-01-01',status:'open'},{id:'2',name:'Ooty',start:'2026-05-01',status:'open'},{id:'3',name:'Leh',start:'2026-09-01',status:'complete'}],
    holdings:[{id:'1',name:'FD'},{id:'2',name:'LIC',next:'2027-01-01'}],subscriptions:[{id:'1',name:'B',next:'2026-12-09'},{id:'2',name:'A',next:'2026-12-30'}],
    budgets:[{id:'1',month:'2026-12',category:'travel'},{id:'2',month:'2026-12',category:'all'},{id:'3',month:'2026-12',category:'food'}]} as unknown as Workspace)
  const names=(key:'accounts'|'reserves'|'templates'|'statements'|'plans'|'projects'|'holdings'|'subscriptions')=>(w[key] as {name:string}[]).map(x=>x.name).join(', ')
  assert.equal(names('accounts'),'Axis 2, axis 10, ICICI');assert.equal(names('reserves'),'Car, Trip');assert.equal(names('templates'),'Bus, Tea')
  assert.equal(names('statements'),'Dec, Oct');assert.equal(names('plans'),'Laptop, TV, Phone');assert.equal(names('projects'),'Ooty, Goa, Leh')
  assert.equal(names('holdings'),'LIC, FD');assert.equal(names('subscriptions'),'B, A');assert.deepEqual(w.budgets.map(b=>b.category),['all','food','travel'])
})
test('the first tap after a long sleep locks the book instead of keeping it open',()=>{
  let time=0,locks=0;const guard=idleGuard(()=>{locks++},IDLE_LIMIT,()=>time)
  time=9*60_000;assert.equal(guard.touch(),false);time+=9*60_000;assert.equal(guard.check(),false,'activity restarts the wait')
  time+=60*60_000;assert.equal(guard.touch(),true);assert.equal(locks,1)
  const other=idleGuard(()=>{locks++},IDLE_LIMIT,()=>time);time-=5*60*60_000;assert.equal(other.check(),false);time+=IDLE_LIMIT;assert.equal(other.check(),true,'a clock set back does not switch the lock off')
})
test('reminders use the installed app first and say when a device cannot show them',async()=>{
  const nav=Object.getOwnPropertyDescriptor(globalThis,'navigator'),note=Object.getOwnPropertyDescriptor(globalThis,'Notification')
  const shown:string[]=[],set=(name:string,value:unknown)=>Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
  const device=(permission:string|undefined,page:boolean,worker:boolean)=>{
    set('Notification',permission===undefined?undefined:Object.assign(function(title:string){if(!page)throw new TypeError('Illegal constructor');shown.push('page:'+title)},{permission}))
    set('navigator',{serviceWorker:{getRegistration:async()=>worker?{active:{},showNotification:async()=>{shown.push('app')}}:undefined}})
  }
  try{
    device('granted',false,true);assert.equal(await remind('Due','a'),true);device('granted',true,false);assert.equal(await remind('Due','a'),true);assert.deepEqual(shown,['app','page:Spendfolio reminder'])
    device('granted',false,false);assert.equal(await remind('Due','a'),false,'Android Chrome without the installed app')
    device('denied',true,true);assert.equal(reminderState(),'blocked');assert.equal(await remind('Due','a'),false)
    device(undefined,true,true);assert.equal(reminderState(),'unsupported');assert.equal(shown.length,2)
  }finally{for(const [name,old] of [['navigator',nav],['Notification',note]] as const)if(old)Object.defineProperty(globalThis,name,old);else delete (globalThis as Record<string,unknown>)[name]}
})

test('the two copies of the dark colours are the same',async()=>{
  const tokens=await readFile(new URL('../../src/ui/styles/tokens.css',import.meta.url),'utf8')
  const colours=(selector:string)=>{const start=tokens.indexOf('{',tokens.indexOf(selector));return tokens.slice(start+1,tokens.indexOf('}',start)).split(';').map(line=>line.trim()).filter(Boolean)}
  const chosen=colours(':root[data-theme=dark]')
  assert.ok(chosen.length>20)
  assert.deepEqual(colours(':root:not([data-theme=light])'),chosen)
})

test('appearance saves local choices and follows other tabs without writing back',()=>{
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window')
  const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const values=new Map<string,string>()
  const writes:string[]=[]
  const listeners=new Set<(event:StorageEvent)=>void>()
  const local={
    getItem:(key:string)=>values.get(key)??null,
    setItem:(key:string,value:string)=>{writes.push('set:'+key+':'+value);values.set(key,value)},
    removeItem:(key:string)=>{writes.push('remove:'+key);values.delete(key)},
  }
  const otherArea={} as Storage
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:local})
  Object.defineProperty(globalThis,'window',{
    configurable:true,
    value:{
      addEventListener:(name:string,fn:(event:StorageEvent)=>void)=>{if(name==='storage')listeners.add(fn)},
      removeEventListener:(name:string,fn:(event:StorageEvent)=>void)=>{if(name==='storage')listeners.delete(fn)},
    },
  })
  const fire=(event:Partial<StorageEvent>)=>{for(const fn of listeners)fn(event as StorageEvent)}
  try{
    saveAppearance('dark')
    assert.equal(values.get('spendfolio-ui-appearance'),'dark')
    saveAppearance('system')
    assert.equal(values.has('spendfolio-ui-appearance'),false)
    writes.length=0

    const seen:string[]=[]
    const stop=watchAppearance(mode=>seen.push(mode))
    values.set('spendfolio-ui-appearance','light')
    fire({key:'spendfolio-ui-appearance',storageArea:local as unknown as Storage})
    values.delete('spendfolio-ui-appearance')
    fire({key:null,storageArea:local as unknown as Storage})
    values.set('spendfolio-ui-appearance','dark')
    fire({key:'other-key',storageArea:local as unknown as Storage})
    fire({key:'spendfolio-ui-appearance',storageArea:otherArea})
    assert.deepEqual(seen,['light','system'])
    assert.deepEqual(writes,[])

    stop()
    fire({key:'spendfolio-ui-appearance',storageArea:local as unknown as Storage})
    assert.deepEqual(seen,['light','system'])
  }finally{
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow)
    else Reflect.deleteProperty(globalThis,'window')
    if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage)
    else Reflect.deleteProperty(globalThis,'localStorage')
  }
})
