import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { offlineState, prepareOffline, watchOffline } from '../src/ui/offline'

const script=(name:string)=>new URL('../scripts/'+name,import.meta.url)
const {assetPath}=await import(script('service-worker.mjs').href) as {assetPath:(root:string,file:string,paths?:Pick<typeof path,'relative'|'sep'>)=>string}
const origin='https://money.example/book/'

/** Run the real generator on a small build in a folder whose name has a space. */
async function build(files:Record<string,string>){
  const parent=await mkdtemp(path.join(tmpdir(),'spend folio '))
  const root=path.join(parent,'my dist');await mkdir(path.join(root,'assets'),{recursive:true})
  for(const [name,text] of Object.entries(files))await writeFile(path.join(root,...name.split('/')),text)
  await promisify(execFile)(process.execPath,[fileURLToPath(script('precache.mjs')),root])
  const source=await readFile(path.join(root,'sw.js'),'utf8');await rm(parent,{recursive:true})
  return {source,assets:JSON.parse(/ASSETS=(.*);/.exec(source)![1]) as string[]}
}
interface Asked { url:string; cache:string }
/** The generated worker with stand-ins for the browser's caches and messages. */
function start(source:string){
  const handlers:Record<string,(e:unknown)=>void>={},caches=new Map<string,Map<string,string>>(),asked:Asked[]=[]
  class Request { cache:string; constructor(readonly url:string,init?:{cache?:string}){this.cache=init?.cache??'default'} }
  const url=(x:unknown)=>x instanceof Request?x.url:String(x)
  const open=async(name:string)=>{
    const files=caches.get(name)??new Map<string,string>();caches.set(name,files)
    return {addAll:async(list:unknown[])=>{for(const item of list){asked.push({url:url(item),cache:item instanceof Request?item.cache:'default'});files.set(new URL(url(item),origin).href,'file')}},match:async(x:unknown)=>files.get(url(x))}
  }
  runInNewContext(source,{self:{registration:{scope:origin},location:new URL(origin),addEventListener:(type:string,handler:(e:unknown)=>void)=>{handlers[type]=handler},clients:{claim:async()=>{}}},caches:{open,keys:async()=>[...caches.keys()],delete:async(k:string)=>caches.delete(k)},URL,Request,Promise,fetch:async()=>'network'})
  const run=async(type:string,event:Record<string,unknown>={})=>{let work:unknown;handlers[type]({...event,waitUntil:(p:unknown)=>{work=p},respondWith:(p:unknown)=>{work=p}});return await work}
  return {run,caches,asked}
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
  assert.notEqual(/CACHE="(.*)"/.exec(first.source)![1],/CACHE="(.*)"/.exec(second.source)![1])
  const worker=start(second.source);worker.caches.set('spendfolio-shell-old',new Map());worker.caches.set('someone-else',new Map())
  await worker.run('install');assert.equal(worker.asked.length,3);assert.ok(worker.asked.every(x=>x.cache==='reload'&&x.url.startsWith(origin)),JSON.stringify(worker.asked))
  await worker.run('activate');assert.ok(!worker.caches.has('spendfolio-shell-old'));assert.ok(worker.caches.has('someone-else'),'another app on the same address keeps its files')
  assert.equal(await worker.run('fetch',{request:{url:origin,method:'GET',mode:'navigate'}}),'file')
})
test('the worker says whether every file is still stored',async()=>{
  const {source}=await build({'index.html':'one','assets/app-1.js':'1'}),worker=start(source),answers:unknown[]=[],ports=[{postMessage:(x:unknown)=>answers.push(x)}]
  await worker.run('message',{data:'offline-files',ports});await worker.run('install');await worker.run('message',{data:'offline-files',ports})
  worker.caches.values().next().value!.delete(origin+'assets/app-1.js');await worker.run('message',{data:'offline-files',ports})
  assert.deepEqual(answers,[false,true,false])
})
test('offline status is only ready once the files are stored',async()=>{
  const seen:string[]=[],stop=watchOffline(()=>seen.push(offlineState())),original=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  const use=(serviceWorker:unknown)=>Object.defineProperty(globalThis,'navigator',{value:serviceWorker===undefined?{}:{serviceWorker},configurable:true})
  const worker=(answer:unknown,state='activated')=>Object.assign(new EventTarget(),{state,postMessage:(_:unknown,[port]:MessagePort[])=>{if(answer!==undefined)port.postMessage(answer);port.close()}})
  const check=async(serviceWorker:unknown,published=true)=>{use(serviceWorker);seen.length=0;await prepareOffline(published,'./sw.js',30);return seen.join(' ')}
  let options:unknown
  try{
    assert.equal(await check({register:async(_:unknown,o:unknown)=>{options=o;return {active:worker(true)}}}),'checking ready');assert.deepEqual(options,{updateViaCache:'none'})
    assert.equal(await check({register:async()=>({active:worker(false)})}),'checking missing')
    assert.equal(await check({register:async()=>({active:worker(undefined)})}),'checking missing')
    assert.equal(await check({register:async()=>({active:null,installing:worker(true,'redundant')})}),'checking failed')
    assert.equal(await check({register:async()=>{throw new Error('blocked')}}),'checking failed')
    assert.equal(await check(undefined),'unsupported');assert.equal(await check(undefined,false),'off')
    const installing=worker(true,'installing');setTimeout(()=>{installing.state='activated';installing.dispatchEvent(new Event('statechange'))},5)
    assert.equal(await check({register:async()=>({active:null,installing})}),'checking ready')
  }finally{stop();if(original)Object.defineProperty(globalThis,'navigator',original)}
})
