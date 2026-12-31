import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { offlineState, prepareOffline, watchOffline } from '../../src/ui/shared/device/offline'

const script=(name:string)=>new URL('../../scripts/'+name,import.meta.url)
const {assetPath}=await import(script('service-worker.mjs').href) as {assetPath:(root:string,file:string,paths?:Pick<typeof path,'relative'|'sep'>)=>string}
const origin='https://money.example/book/'

type AssetBody=string|Uint8Array<ArrayBuffer>

/** Run the real generator on a small build in a folder whose name has a space. */
async function build(files:Record<string,AssetBody>){
  const parent=await mkdtemp(path.join(tmpdir(),'spend folio '))
  const root=path.join(parent,'my dist')
  for(const [name,bytes] of Object.entries(files)){
    const file=path.join(root,...name.split('/'))
    await mkdir(path.dirname(file),{recursive:true});await writeFile(file,bytes)
  }
  await promisify(execFile)(process.execPath,[fileURLToPath(script('precache.mjs')),root])
  const source=await readFile(path.join(root,'sw.js'),'utf8');await rm(parent,{recursive:true})
  return {source,assets:JSON.parse(/ASSETS=(.*);/.exec(source)![1]) as string[],files}
}
interface Asked { url:string; cache:string; mode:string }
type Stored = Response
const typeFor=(url:string)=>/\.m?js$/.test(url)?'text/javascript':/\.css$/.test(url)?'text/css':url.endsWith('/')||url.endsWith('.html')?'text/html':'application/octet-stream'
const stored=(bytes:AssetBody,status=200,type='text/javascript',extra?:Record<string,string>):Stored=>new Response(bytes,{status,headers:{'content-type':type,...extra}})
const body=(response:Stored)=>response.clone().text()
const cacheName=(source:string,scope=origin)=>'spendfolio-shell-'+encodeURIComponent(new URL(scope).href)+':'+/RELEASE="(.*)"/.exec(source)![1]
/** The generated worker with stand-ins for the browser's caches and messages.
 * Multiple registrations share one CacheStorage, just like real browsers. */
function start(
  {source,files:site}:{source:string;files:Record<string,AssetBody>},
  scope=origin,caches=new Map<string,Map<string,Stored>>(),
  options:{quota?:number;mime?:Record<string,string>;headers?:Record<string,Record<string,string>>;gate?:Promise<void>;started?:()=>void;active?:boolean;installing?:boolean;waiting?:boolean;unreadable?:string}={},
){
  const handlers:Record<string,(e:unknown)=>void>={},asked:Asked[]=[]
  const busy={now:0,most:0}
  const served=(address:string)=>{
    const name=decodeURIComponent(address.slice(scope.length))||'index.html',text=site[name]
    return text===undefined?stored('Missing file',404,'text/plain'):stored(text,200,options.mime?.[name]??typeFor(address),options.headers?.[name])
  }
  class Request { cache:string; mode:string; constructor(readonly url:string,init?:{cache?:string;mode?:string}){this.cache=init?.cache??'default';this.mode=init?.mode??'cors'} }
  const url=(x:unknown)=>x instanceof Request?x.url:String(x)
  const open=async(name:string)=>{
    const files=caches.get(name)??new Map<string,Stored>();caches.set(name,files)
    return {
      put:async(x:unknown,file:Stored)=>{
        const address=url(x)
        if(!files.has(address)&&[...caches.values()].reduce((count,cache)=>count+cache.size,0)>=(options.quota??Infinity))throw new Error('Quota exceeded')
        files.set(address,file.clone())
      },
      match:async(x:unknown)=>{if(url(x)===options.unreadable)throw new Error('The stored file cannot be read');return files.get(url(x))?.clone()},
      delete:async(x:unknown)=>files.delete(url(x)),
    }
  }
  const network=async(request:Request)=>{busy.most=Math.max(busy.most,++busy.now);try{options.started?.();await options.gate;await new Promise(done=>setTimeout(done,1));asked.push({url:request.url,cache:request.cache,mode:request.mode});return served(request.url)}finally{busy.now--}}
  runInNewContext(source,{self:{registration:{scope,active:options.active?{}:null,installing:options.installing?{}:null,waiting:options.waiting?{}:null},location:new URL(scope),addEventListener:(type:string,handler:(e:unknown)=>void)=>{handlers[type]=handler},clients:{claim:async()=>{}}},caches:{open,keys:async()=>[...caches.keys()],delete:async(k:string)=>caches.delete(k)},URL,Request,Response,Headers,Promise,crypto,fetch:network})
  const run=async(type:string,event:Record<string,unknown>={})=>{let work:unknown;handlers[type]({...event,waitUntil:(p:unknown)=>{work=p},respondWith:(p:unknown)=>{work=p}});return await work}
  const message=async(data:string)=>{let response:unknown;await run('message',{data,ports:[{postMessage:(answer:unknown)=>{response=answer}}]});return response}
  const fetch=async(address:string,mode='cors')=>run('fetch',{request:{url:address,method:'GET',mode}}) as Promise<Stored|undefined>
  return {run,caches,asked,busy,message,fetch}
}
test('built files become web addresses on Windows and in folders with spaces',async()=>{
  assert.equal(assetPath('C:\\Users\\Me\\my app\\dist','C:\\Users\\Me\\my app\\dist\\assets\\app-1.js',path.win32),'assets/app-1.js')
  assert.equal(assetPath('C:\\app\\dist','C:\\app\\dist\\index.html',path.win32),'index.html')
  assert.equal(assetPath('/srv/my app/dist','/srv/my app/dist/assets/app-1.js',path.posix),'assets/app-1.js')
  const {assets}=await build({'index.html':'<p>','assets/app-1.js':'1','assets/font.woff2':'2'})
  assert.deepEqual(assets,['./','./assets/app-1.js','./assets/font.woff2','./index.html'])
})
test('an update fetches every file past the browser cache and replaces the old version as a whole',async()=>{
  const first=await build({'index.html':'one','assets/app-1.js':'1'}),second=await build({'index.html':'two','assets/app-2.js':'2'})
  assert.notEqual(cacheName(first.source),cacheName(second.source))
  const worker=start(second);worker.caches.set('spendfolio-shell-'+encodeURIComponent(origin)+':000000000000000000',new Map());worker.caches.set('spendfolio-shell-old',new Map());worker.caches.set('someone-else',new Map())
  await worker.run('install');assert.equal(worker.asked.length,3);assert.ok(worker.asked.every(x=>x.cache==='reload'&&x.mode==='same-origin'&&x.url.startsWith(origin)),JSON.stringify(worker.asked))
  await worker.run('activate');assert.ok(!worker.caches.has('spendfolio-shell-'+encodeURIComponent(origin)+':000000000000000000'));assert.ok(worker.caches.has('spendfolio-shell-old'),'old unscoped cache ownership is unknown');assert.ok(worker.caches.has('someone-else'),'another app on the same address keeps its files')
  assert.equal(await body((await worker.fetch(origin,'navigate'))!),'two')
})
test('a large first download asks for a few files at a time and still saves every one',async()=>{
  const site=Object.fromEntries(Array.from({length:40},(_,i)=>['assets/part-'+i+'.js','part '+i])),worker=start(await build({'index.html':'one',...site}))
  await worker.run('install');assert.equal(worker.asked.length,42);assert.equal(worker.busy.most,6)
})
test('an update downloads only the files whose content changed, and never trusts a stored copy that differs',async()=>{
  const site={'index.html':'one','assets/app-1.js':'1','assets/font.woff2':'letters','assets/reader.js':'reader'}
  const old=await build(site),next=await build({...site,'index.html':'two','assets/reader.js':'reader fixed'})
  const before=start(old);await before.run('install');assert.equal(before.asked.length,5)
  const worker=start(next);for(const [name,files] of before.caches)worker.caches.set(name,new Map(files))
  worker.caches.get(cacheName(old.source))!.set(origin+'assets/font.woff2',stored('damaged'))
  await worker.run('install')
  assert.deepEqual(worker.asked.map(x=>x.url.slice(origin.length)).sort(),['','assets/font.woff2','assets/reader.js','index.html'])
  await worker.run('activate')
  const kept=worker.caches.get(cacheName(next.source))!
  assert.equal(worker.caches.size,1);assert.deepEqual(await Promise.all(['assets/app-1.js','assets/font.woff2','assets/reader.js'].map(file=>body(kept.get(origin+file)!))),['1','letters','reader fixed'])
  const again=start(next);again.caches.set(cacheName(next.source),new Map([...kept].slice(0,3)))
  await again.run('install');assert.equal(again.asked.length,2,'an interrupted download continues where it stopped')
})
test('the worker says whether every file is still stored',async()=>{
  const worker=start(await build({'index.html':'one','assets/app-1.js':'1'})),answers:unknown[]=[],ports=[{postMessage:(x:unknown)=>answers.push(x)}]
  await worker.run('message',{data:'offline-files',ports});await worker.run('install');await worker.run('message',{data:'offline-files',ports})
  worker.caches.values().next().value!.delete(origin+'assets/app-1.js');await worker.run('message',{data:'offline-files',ports})
  assert.deepEqual(answers,[false,true,false])
})
test('a stale HTTP 200 script cannot finish installing a new shell or replace the old one',async()=>{
  const first=await build({'index.html':'one','assets/app-1.js':'1'}),second=await build({'index.html':'two','assets/app-2.js':'2'})
  const before=start(first);await before.run('install')
  const oldName=cacheName(first.source),newName=cacheName(second.source)
  const delivered={...second.files,'assets/app-2.js':'<html>fallback</html>'},worker=start({...second,files:delivered},origin,undefined,{active:true})
  worker.caches.set(oldName,new Map(before.caches.get(oldName)))
  await assert.rejects(worker.run('install'),/does not match this release/)
  assert.equal(await body(worker.caches.get(oldName)!.get(origin+'assets/app-1.js')!),'1')
  assert.equal(worker.caches.has(newName),false,'a failed new install must release its staging cache')
  const answers:boolean[]=[]
  await worker.run('message',{data:'offline-files',ports:[{postMessage:(value:boolean)=>answers.push(value)}]})
  assert.deepEqual(answers,[false])
  delivered['assets/app-2.js']='2'
  await worker.run('install');await worker.run('activate')
  assert.equal(worker.caches.has(oldName),false)
  assert.equal(await body(worker.caches.get(newName)!.get(origin+'assets/app-2.js')!),'2')
})
test('missing shell files are repaired only with verified same-release bytes',async()=>{
  const current=await build({'index.html':'one','assets/app-1.js':'script','assets/unused.js':'unused'})
  const delivered={...current.files},worker=start({...current,files:delivered})
  await worker.run('install')
  const files=worker.caches.values().next().value!
  const port=(message:string)=>{let ready:unknown;return worker.run('message',{data:message,ports:[{postMessage:(value:unknown)=>{ready=value}}]}).then(()=>ready)}
  const request=(url:string)=>({request:{url,method:'GET',mode:'cors'}})
  files.delete(origin+'assets/app-1.js');files.delete(origin+'assets/unused.js')
  assert.equal(await port('offline-files'),false)
  delivered['assets/app-1.js']='stale script'
  assert.equal((await worker.run('fetch',request(origin+'assets/app-1.js')) as Response).status,503)
  assert.equal(files.has(origin+'assets/app-1.js'),false)
  delivered['assets/app-1.js']='script'
  assert.equal(await body((await worker.fetch(origin+'assets/app-1.js'))!),'script')
  assert.equal(await body(files.get(origin+'assets/app-1.js')!),'script')
  assert.equal(await port('offline-files'),false)
  delivered['assets/unused.js']='wrong bytes'
  assert.equal(await port('repair-offline-files'),false)
  assert.equal(files.has(origin+'assets/unused.js'),false)
  delivered['assets/unused.js']='unused'
  const requestsBefore=worker.asked.length
  assert.equal(await port('repair-offline-files'),true)
  assert.deepEqual(worker.asked.slice(requestsBefore).map(x=>x.url),[origin+'assets/unused.js'])
  assert.equal(await port('offline-files'),true)
  const saved=files.size
  assert.equal(await worker.run('fetch',request(origin+'not-a-build-file')),undefined)
  assert.equal(files.size,saved)
})
test('same-origin registrations keep separate caches, including identical releases and updates',async()=>{
  const first=await build({'index.html':'first','assets/app.js':'first script'}),second=await build({'index.html':'second','assets/app.js':'second script'})
  const liveScope='https://money.example/spendfolio/',previewScope='https://money.example/spendfolio-preview/',storage=new Map<string,Map<string,Stored>>()
  const preview=start(first,previewScope,storage),live=start(first,liveScope,storage)
  const unrelated='other-app',ambiguous='spendfolio-shell-unscoped'
  storage.set(unrelated,new Map());storage.set(ambiguous,new Map())
  await preview.run('install');await preview.run('activate')
  await live.run('install');await live.run('activate')
  assert.equal(storage.size,4)
  assert.equal(live.asked.length,3,'never reuse another registration cache')
  assert.equal(await preview.message('offline-files'),true);assert.equal(await live.message('offline-files'),true)
  const next=start(second,liveScope,storage);await next.run('install');await next.run('activate')
  assert.equal(storage.has(cacheName(first.source,liveScope)),false)
  assert.equal(storage.has(cacheName(second.source,liveScope)),true)
  assert.equal(storage.has(cacheName(first.source,previewScope)),true)
  assert.equal(storage.has(unrelated),true);assert.equal(storage.has(ambiguous),true)
  assert.equal(await body((await preview.fetch(previewScope,'navigate'))!),'first')
  assert.equal(await body((await next.fetch(liveScope,'navigate'))!),'second')
  assert.equal(await next.fetch(previewScope,'navigate'),undefined)
})
test('activation after worker restart only cleans predecessors, not a newer installing release',async()=>{
  const first=await build({'index.html':'one','assets/app.js':'first script'})
  const second=await build({'index.html':'two','assets/app.js':'second script'})
  const third=await build({'index.html':'three','assets/app.js':'third script'})
  const storage=new Map<string,Map<string,Stored>>()
  const live=start(first,origin,storage);await live.run('install');await live.run('activate')
  const waiting=start(second,origin,storage);await waiting.run('install')
  let release!:()=>void,started!:()=>void
  const gate=new Promise<void>(done=>{release=done}),pendingFetch=new Promise<void>(done=>{started=done})
  const next=start(third,origin,storage,{gate,started,waiting:true})
  const installing=next.run('install')
  await pendingFetch
  assert.equal(storage.has(cacheName(third.source)),true)
  // B's process may have been terminated while it waited. Activate a new
  // instance of the same worker, sharing only CacheStorage with the old one.
  const restarted=start(second,origin,storage)
  await restarted.run('activate')
  release();await installing
  assert.equal(storage.has(cacheName(first.source)),false)
  assert.equal(storage.has(cacheName(second.source)),true)
  assert.equal(storage.has(cacheName(third.source)),true,'B cannot delete C while C is installing')
  assert.equal(await next.message('offline-files'),true)
  assert.equal(await restarted.message('offline-files'),true)
  const restartedThird=start(third,origin,storage)
  await restartedThird.run('activate')
  assert.equal(storage.has(cacheName(second.source)),false)
  assert.equal(await restartedThird.message('offline-files'),true)
})
test('an active promotion leaves a concurrent rollback using the same older release cache alone',async()=>{
  const first=await build({'index.html':'one','assets/app.js':'first script'})
  const second=await build({'index.html':'two','assets/app.js':'second script'})
  const storage=new Map<string,Map<string,Stored>>()
  const live=start(first,origin,storage);await live.run('install');await live.run('activate')
  const waiting=start(second,origin,storage);await waiting.run('install')
  // A rollback to the exact first build reuses that release key. Make one
  // asset missing so the new installer is definitely still filling it.
  storage.get(cacheName(first.source))!.delete(origin+'assets/app.js')
  let release!:()=>void,started!:()=>void
  const gate=new Promise<void>(done=>{release=done}),pendingFetch=new Promise<void>(done=>{started=done})
  const rollback=start(first,origin,storage,{gate,started})
  const installing=rollback.run('install');await pendingFetch
  const active=start(second,origin,storage,{installing:true});await active.run('activate')
  assert.equal(storage.has(cacheName(first.source)),true)
  release();await installing
  const restored=start(first,origin,storage);await restored.run('activate')
  assert.equal(await restored.message('offline-files'),true)
  assert.equal(storage.has(cacheName(second.source)),false)
  assert.equal(await body((await restored.fetch(origin,'navigate'))!),'one')
})
test('cleanup metadata is not a served asset and cannot remove other or current caches',async()=>{
  const first=await build({'index.html':'one','assets/app.js':'first'})
  const second=await build({'index.html':'two','assets/app.js':'second'})
  const storage=new Map<string,Map<string,Stored>>()
  const older=start(first,origin,storage);await older.run('install')
  const newer=start(second,origin,storage);await newer.run('install')
  const current=cacheName(second.source),other=cacheName(first.source,'https://money.example/other/'),unknown='spendfolio-shell-'+encodeURIComponent(origin)+':not-a-build',unscoped='spendfolio-shell-old'
  for(const name of [other,unknown,unscoped])storage.set(name,new Map())
  const metadata=origin+'index.html?spendfolio-cache-predecessors'
  storage.get(current)!.set(metadata,stored(JSON.stringify([cacheName(first.source),other,unknown,unscoped,current,42]),200,'application/json'))
  assert.equal(await newer.fetch(metadata),undefined)
  assert.equal(await body((await newer.fetch(metadata,'navigate'))!),'two')
  await newer.run('activate')
  assert.equal(storage.has(cacheName(first.source)),false)
  for(const name of [current,other,unknown,unscoped])assert.equal(storage.has(name),true)
  assert.equal(await newer.message('offline-files'),true)
})
test('an activating release takes back its lost files only from exact copies, and keeps the older release until it is whole',async()=>{
  const site={'index.html':'one','assets/app.js':'first','assets/same.js':'same','assets/font.woff2':'letters'}
  const first=await build(site),second=await build({...site,'index.html':'two','assets/app.js':'second'})
  const updated=async()=>{
    const storage=new Map<string,Map<string,Stored>>(),live=start(first,origin,storage)
    await live.run('install');await live.run('activate')
    const next=start(second,origin,storage);await next.run('install');next.asked.length=0
    return {storage,next,old:storage.get(cacheName(first.source))!,files:storage.get(cacheName(second.source))!}
  }
  // Both releases share these two files. One is lost and one is damaged while the update waits.
  const whole=await updated()
  whole.files.delete(origin+'assets/same.js');whole.files.set(origin+'assets/font.woff2',stored('damaged',200,'font/woff2'))
  await whole.next.run('activate')
  assert.equal(whole.next.asked.length,0,'opening the app does not wait for a download')
  assert.equal(whole.storage.has(cacheName(first.source)),false)
  assert.equal(await whole.next.message('offline-files'),true)
  assert.equal(await body(whole.files.get(origin+'assets/same.js')!),'same');assert.equal(await body(whole.files.get(origin+'assets/font.woff2')!),'letters')

  // The older release has another version of this one, so it can't stand in for the lost file.
  const part=await updated()
  part.files.delete(origin+'assets/app.js');part.files.delete(origin+'assets/same.js')
  await part.next.run('activate')
  assert.equal(part.storage.get(cacheName(first.source)),part.old,'the older release stays');assert.equal(await body(part.old.get(origin+'assets/app.js')!),'first')
  assert.equal(part.files.has(origin+'assets/app.js'),false);assert.equal(await body(part.files.get(origin+'assets/same.js')!),'same')
  assert.equal(await part.next.message('offline-files'),false)
  assert.equal(await body((await part.next.fetch(origin+'assets/app.js'))!),'second')
  assert.equal(await part.next.message('offline-files'),true)
})
test('an older release that was kept goes once the new one is whole again, so a later release fits',async()=>{
  const release=(name:string)=>build({'index.html':name,['assets/app-'+name+'.js']:name,'assets/same.js':'same'})
  const first=await release('one'),second=await release('two'),third=await release('three')
  // Room for two releases, and for one more file.
  const options={quota:2*(first.assets.length+1)+1},lost=origin+'assets/app-two.js'
  for(const how of ['repair','use'] as const){
    const storage=new Map<string,Map<string,Stored>>(),live=start(first,origin,storage,options)
    await live.run('install');await live.run('activate')
    const next=start(second,origin,storage,options);await next.run('install')
    storage.get(cacheName(second.source))!.delete(lost);await next.run('activate')
    assert.equal(await next.message('offline-files'),false);assert.equal(storage.has(cacheName(first.source)),true,'the older release stays')
    if(how==='repair'){
      // Another release may be about to use one of the stored caches.
      const busy=start(second,origin,storage,{...options,waiting:true})
      assert.equal(await busy.message('repair-offline-files'),true);assert.equal(storage.has(cacheName(first.source)),true)
      assert.equal(await next.message('repair-offline-files'),true)
    }else{
      assert.equal(await body((await next.fetch(lost))!),'two')
      assert.equal(await next.message('offline-files'),true)
    }
    assert.deepEqual([...storage.keys()],[cacheName(second.source)]);assert.equal(await next.message('offline-files'),true)
    const later=start(third,origin,storage,{...options,active:true})
    await later.run('install');await later.run('activate');assert.equal(await later.message('offline-files'),true)
  }
})
test('failed new installation releases only its own staging space; a valid later release fits',async()=>{
  const first=await build({'index.html':'first','assets/app.js':'first','assets/extra.js':'extra'})
  const second=await build({'index.html':'second','assets/app.js':'second','assets/extra.js':'extra'})
  const third=await build({'index.html':'third','assets/app.js':'third','assets/extra.js':'extra'})
  const storage=new Map<string,Map<string,Stored>>(),options={quota:11},live=start(first,origin,storage,options)
  await live.run('install');await live.run('activate')
  const stale=start({...second,files:{...second.files,'assets/app.js':'stale shell'}},origin,storage,{...options,active:true})
  await assert.rejects(stale.run('install'),/does not match this release/)
  assert.equal(storage.has(cacheName(second.source)),false)
  assert.equal(await live.message('offline-files'),true)
  const next=start(third,origin,storage,options)
  await next.run('install');await next.run('activate')
  assert.equal(storage.size,1);assert.equal(await next.message('offline-files'),true)

  // An installation using an existing cache must not destroy it on failure.
  const current=storage.get(cacheName(third.source))!;current.delete(origin+'assets/app.js')
  const same=start({...third,files:{...third.files,'assets/app.js':'wrong'}},origin,storage,options)
  await assert.rejects(same.run('install'),/does not match this release/)
  assert.equal(storage.get(cacheName(third.source)),current)
  assert.equal(await body(current.get(origin+'index.html')!),'third')
})
test('a first install that fails keeps what it has checked, and the next attempt or release goes on from there',async()=>{
  const site=Object.fromEntries(Array.from({length:20},(_,i)=>['assets/part-'+String(i).padStart(2,'0')+'.js','part '+i]))
  const first=await build({'index.html':'one',...site}),next=await build({'index.html':'two',...site})
  const last=origin+'assets/part-19.js',delivered:Record<string,AssetBody>={...first.files,'assets/part-19.js':'<html>fallback</html>'}
  const failing=start({...first,files:delivered})
  await assert.rejects(failing.run('install'),/does not match this release/)
  const kept=failing.caches.get(cacheName(first.source))!
  assert.ok(kept.size>=15);assert.equal(kept.has(last),false)
  assert.equal(await failing.message('offline-files'),false)
  const missing=first.assets.length-kept.size

  // A release published before the next visit takes over the files that are still the same.
  const newer=start(next,origin,new Map([...failing.caches].map(([name,files])=>[name,new Map(files)])))
  await newer.run('install');await newer.run('activate')
  assert.ok(newer.asked.length<=missing+2);assert.equal(newer.caches.size,1);assert.equal(await newer.message('offline-files'),true)

  const again=start(first,origin,failing.caches)
  await again.run('install');await again.run('activate')
  assert.equal(again.asked.length,missing);assert.equal(await again.message('offline-files'),true)
})
test('valid bytes with wrong HTML, script or stylesheet MIME cannot activate',async()=>{
  const buildResult=await build({'index.html':'one','assets/app.js':'script','assets/app.css':'style'})
  for(const name of ['index.html','assets/app.js','assets/app.css']){
    const worker=start(buildResult,origin,undefined,{mime:{[name]:'text/plain'}})
    await assert.rejects(worker.run('install'),/does not match this release/)
    assert.equal(worker.caches.get(cacheName(buildResult.source))!.has(origin+name),false)
  }
})
test('actual corrupt bytes fail readiness and are never used, for scripts and reader data alike',async()=>{
  const buildResult=await build({'index.html':'one','assets/app.js':'script','assets/reader.wasm':'reader binary'})
  const site={...buildResult.files},worker=start({...buildResult,files:site})
  await worker.run('install')
  const files=worker.caches.get(cacheName(buildResult.source))!
  for(const [name,type,bytes] of [['assets/app.js','text/javascript','script'],['assets/reader.wasm','application/wasm','reader binary']]){
    // Damage changes the bytes that were stored, but not the headers that were stored with them.
    const url=origin+name,damage=()=>files.set(url,stored('damaged',200,type,Object.fromEntries(files.get(url)?.headers??[])))
    damage()
    assert.equal(await worker.message('offline-files'),false)
    site[name]='wrong host file'
    assert.equal((await worker.fetch(url))?.status,503)
    assert.equal(files.has(url),false)
    site[name]=bytes
    assert.equal(await body((await worker.fetch(url))!),bytes)
    damage()
    assert.equal(await body((await worker.fetch(url))!),bytes)
    damage()
    assert.equal(await worker.message('repair-offline-files'),true)
    assert.equal(await body(files.get(url)!),bytes)
  }
})
test('a stored file that can no longer be read is downloaded again and checked before use',async()=>{
  const buildResult=await build({'index.html':'one','assets/app.js':'script','assets/reader.wasm':'reader binary'})
  const site={...buildResult.files},worker=start({...buildResult,files:site})
  await worker.run('install')
  const files=worker.caches.get(cacheName(buildResult.source))!,js=origin+'assets/app.js',data=origin+'assets/reader.wasm'
  const unreadable=(type:string)=>new Response(new ReadableStream({start(stream){stream.error(new Error('The stored file cannot be read'))}}),{headers:{'content-type':type}})
  const breakBoth=()=>{files.set(js,unreadable('text/javascript'));files.set(data,unreadable('application/wasm'))}
  breakBoth()
  assert.equal(await worker.message('offline-files'),false)
  assert.equal(await body((await worker.fetch(js))!),'script');assert.equal(await body((await worker.fetch(data))!),'reader binary')
  assert.equal(await worker.message('offline-files'),true)

  breakBoth();site['assets/app.js']='stale script'
  assert.equal((await worker.fetch(js))?.status,503)
  site['assets/app.js']='script'
  assert.equal(await worker.message('repair-offline-files'),true)
  assert.equal(await body(files.get(js)!),'script');assert.equal(await body(files.get(data)!),'reader binary')

  // Nor does it matter that the damaged copy can't be deleted.
  const remove=files.delete;files.delete=()=>{throw new Error('The stored file cannot be deleted')}
  files.set(js,stored('damaged'));assert.equal(await body((await worker.fetch(js))!),'script')
  files.delete=remove;assert.equal(await body(files.get(js)!),'script')

  // The browser can also fail to look a file up at all.
  const lost=start({...buildResult,files:site},origin,undefined,{unreadable:js})
  assert.equal(await body((await lost.fetch(js))!),'script')
})
test('offline OCR data accepts only the built gzip bytes and their exact decoded bytes',async()=>{
  const reader='statement-reader-v1/eng.traineddata.gz',url=origin+reader,plain='synthetic OCR training bytes'
  const zipped=new Uint8Array(gzipSync(plain)),built=await build({'index.html':'one',[reader]:zipped})
  const raw=start(built)
  await raw.run('install')
  assert.equal(await raw.message('offline-files'),true)
  assert.deepEqual(new Uint8Array(await (await raw.fetch(url))!.arrayBuffer()),zipped)

  // Fetch has removed the transport encoding from the bytes, but kept its headers.
  const headers={[reader]:{'content-encoding':'gzip','content-length':String(zipped.byteLength)}}
  const files={...built.files,[reader]:plain},decoded=start({...built,files},origin,undefined,{headers})
  await decoded.run('install')
  assert.equal(await decoded.message('offline-files'),true)
  const saved=(await decoded.fetch(url))!
  assert.equal(await saved.text(),plain)
  assert.equal(saved.headers.get('content-encoding'),null)
  assert.equal(saved.headers.get('content-length'),null)

  for(const stale of ['stale OCR bytes',new Uint8Array(gzipSync('stale OCR bytes'))]){
    const wrong=start({...built,files:{...built.files,[reader]:stale}},origin,undefined,{headers})
    await assert.rejects(wrong.run('install'),/does not match this release/)
    assert.equal(wrong.caches.get(cacheName(built.source))!.has(url),false)
  }
  const cache=decoded.caches.get(cacheName(built.source))!
  cache.delete(url);files[reader]='stale OCR bytes'
  assert.equal(await decoded.message('repair-offline-files'),false)
  assert.equal(cache.has(url),false)
  files[reader]=plain
  assert.equal(await decoded.message('repair-offline-files'),true)
  assert.equal(await body(cache.get(url)!),plain)

  const other='assets/eng.traineddata.gz',unlisted=await build({'index.html':'one',[other]:zipped})
  const wrongPath=start({...unlisted,files:{...unlisted.files,[other]:plain}},origin,undefined,{headers:{[other]:headers[reader]}})
  await assert.rejects(wrongPath.run('install'),/does not match this release/)
})
test('simultaneous retries share one bounded download and each client receives the result',async()=>{
  const files=Object.fromEntries(Array.from({length:12},(_,i)=>['assets/part-'+i+'.js','part '+i]))
  const built=await build({'index.html':'one',...files}),worker=start(built)
  await worker.run('install')
  const cache=worker.caches.get(cacheName(built.source))!
  for(const name of Object.keys(files))cache.delete(origin+name)
  worker.asked.length=0;worker.busy.most=0
  assert.deepEqual(await Promise.all([worker.message('repair-offline-files'),worker.message('repair-offline-files')]),[true,true])
  assert.equal(worker.asked.length,12);assert.equal(worker.busy.most,6)
})
test('offline status is only ready once the files are stored',async()=>{
  const seen:string[]=[],stop=watchOffline(()=>seen.push(offlineState())),original=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  const use=(serviceWorker:unknown)=>Object.defineProperty(globalThis,'navigator',{value:serviceWorker===undefined?{}:{serviceWorker},configurable:true})
  const worker=(answer:unknown,state='activated')=>Object.assign(new EventTarget(),{state,postMessage:(_:unknown,[port]:MessagePort[])=>{if(answer!==undefined)port.postMessage(answer);port.close()}})
  const check=async(serviceWorker:unknown,published=true)=>{use(serviceWorker);seen.length=0;await prepareOffline(published,'./sw.js',30,false,30);return seen.join(' ')}
  let options:unknown
  try{
    assert.equal(await check({register:async(_:unknown,o:unknown)=>{options=o;return {active:worker(true)}}}),'checking ready');assert.deepEqual(options,{updateViaCache:'none'})
    assert.equal(await check({register:async()=>({active:worker(false)})}),'checking missing')
    const messages:unknown[]=[]
    const repairable=Object.assign(new EventTarget(),{state:'activated',postMessage:(message:unknown,[port]:MessagePort[])=>{messages.push(message);port.postMessage(message==='repair-offline-files');port.close()}})
    use({register:async()=>({active:repairable})});seen.length=0;await prepareOffline(true,'./sw.js',30,true)
    assert.deepEqual(messages,['offline-files','repair-offline-files']);assert.equal(seen.join(' '),'checking ready')
    assert.equal(await check({register:async()=>({active:worker(undefined)})}),'checking missing')
    assert.equal(await check({register:async()=>({active:null,installing:worker(true,'redundant')})}),'checking failed')
    assert.equal(await check({register:async()=>({active:null,installing:worker(true,'installing')})}),'checking failed','stalled installer has a bounded wait')
    assert.equal(await check({register:async()=>new Promise(()=>{})}),'checking failed','stalled registration has a bounded wait')
    assert.equal(await check({register:async()=>{throw new Error('blocked')}}),'checking failed')
    assert.equal(await check(undefined),'unsupported');assert.equal(await check(undefined,false),'off')
    const installing=worker(true,'installing');setTimeout(()=>{installing.state='activated';installing.dispatchEvent(new Event('statechange'))},5)
    assert.equal(await check({register:async()=>({active:null,installing})}),'checking ready')

    // A slow connection can outlast the wait. The status follows once the install ends, whatever part of it was slow.
    const pause=()=>new Promise(done=>setTimeout(done,20)),end=(slow:ReturnType<typeof worker>,state:string)=>{slow.state=state;slow.dispatchEvent(new Event('statechange'))}
    const slow=worker(true,'installing')
    assert.equal(await check({register:async()=>({active:null,installing:slow})}),'checking failed')
    await prepareOffline(true,'./sw.js',30,true,30);assert.equal(seen.join(' '),'checking failed checking failed','a retry while it still installs')
    end(slow,'activated');await pause();assert.equal(seen.join(' '),'checking failed checking failed checking ready')
    // Only the newest attempt looks again, so a retry that asked for a repair still gets one.
    messages.length=0;const lost=Object.assign(repairable,{state:'installing'})
    assert.equal(await check({register:async()=>({active:null,installing:lost})}),'checking failed')
    await prepareOffline(true,'./sw.js',30,true,30)
    end(lost,'activated');await pause();assert.equal(seen.join(' '),'checking failed checking failed checking ready')
    assert.deepEqual(messages,['offline-files','repair-offline-files'])
    let registered!:(registration:unknown)=>void
    const registering=new Promise(done=>{registered=done})
    assert.equal(await check({register:()=>registering}),'checking failed')
    registered({active:worker(true)});await pause();assert.equal(seen.join(' '),'checking failed checking ready')
    const broken=worker(true,'installing')
    assert.equal(await check({register:async()=>({active:null,installing:broken})}),'checking failed')
    end(broken,'redundant');await pause();assert.equal(seen.join(' '),'checking failed')
  }finally{stop();if(original)Object.defineProperty(globalThis,'navigator',original)}
})
