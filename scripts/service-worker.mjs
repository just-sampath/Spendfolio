import { readdir } from 'node:fs/promises'
import nodePath from 'node:path'

/** A built file as a web address. Windows separates folders with backslashes. */
export const assetPath=(root,file,path=nodePath)=>path.relative(root,file).split(path.sep).map(encodeURIComponent).join('/')
export async function builtFiles(root,path=nodePath){
  const items=await readdir(root,{recursive:true,withFileTypes:true})
  return items.filter(x=>x.isFile()).map(x=>path.join(x.parentPath,x.name))
}
/** Files that only a browser without WebAssembly, or without its SIMD
 * instructions, asks for. They stay on the server instead of taking up space. */
export const onlineOnly=name=>/^statement-reader-v1\/(?:tesseract-core-lstm\.|wasm\/.*_nowasm_fallback\.js$)/.test(name)
/** The service worker's source. Each version is stored under its own name and
 * fetched past the browser's cache, so an update never mixes two versions. A
 * file whose content did not change is copied from the version already stored,
 * so an update downloads only what is new. Six files are handled at a time, so
 * a phone does not load all of them into memory at once. */
export function workerSource(name,assets,sums={}){
  return 'const CACHE='+JSON.stringify(name)+';\nconst ASSETS='+JSON.stringify(assets)+';\nconst SUMS='+JSON.stringify(sums)+';\n'+[
    "const route=new URL('./',self.registration.scope);",
    "const shells=async()=>(await caches.keys()).filter(k=>k.startsWith('spendfolio-shell-'));",
    "const sum=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].slice(0,12).map(n=>n.toString(16).padStart(2,'0')).join('');",
    "async function store(cache,path,earlier){",
    "  const url=new URL(path,route).href;",
    "  for(const from of earlier){const hit=await from.match(url,{ignoreVary:true}).catch(()=>undefined);if(hit&&SUMS[path]&&await sum(hit.clone())===SUMS[path]){if(from!==cache)await cache.put(url,hit);return;}}",
    "  await cache.addAll([new Request(url,{cache:'reload'})]);",
    "}",
    "self.addEventListener('install',e=>e.waitUntil((async()=>{const cache=await caches.open(CACHE),earlier=[cache,...await Promise.all((await shells()).filter(k=>k!==CACHE).map(k=>caches.open(k)))];const left=[...ASSETS];await Promise.all(Array.from({length:6},async()=>{while(left.length)await store(cache,left.shift(),earlier);}));})()));",
    "self.addEventListener('activate',e=>e.waitUntil(shells().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));",
    "self.addEventListener('fetch',e=>{ const u=new URL(e.request.url); if(e.request.method!=='GET'||u.origin!==self.location.origin)return; if(!u.pathname.startsWith(route.pathname))return;",
    "  if(e.request.mode==='navigate'){e.respondWith(caches.open(CACHE).then(c=>c.match(new URL('./index.html',route),{ignoreVary:true}).then(hit=>hit||fetch(e.request))));return;}",
    "  if(ASSETS.some(path=>new URL(path,route).href===u.href))e.respondWith(caches.open(CACHE).then(c=>c.match(u.href,{ignoreVary:true}).then(hit=>hit||fetch(e.request))));",
    "});",
    "self.addEventListener('message',e=>{ if(e.data!=='offline-files'||!e.ports[0])return; e.waitUntil(caches.open(CACHE).then(c=>Promise.all(ASSETS.map(path=>c.match(new URL(path,route).href,{ignoreVary:true})))).then(found=>e.ports[0].postMessage(found.every(Boolean)),()=>e.ports[0].postMessage(false))); });",
    "self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window'}).then(open=>open[0]?open[0].focus():self.clients.openWindow(route.href))); });",
  ].join('\n')
}
