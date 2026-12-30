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
/** Keep each release in its own cache. Check both reused and newly downloaded
 * bytes against the build's digest so a stale host response (including an HTML
 * fallback with HTTP 200 for a script) cannot make a broken update activate.
 * Work on six assets at a time; never cache requests outside the build list. */
export function workerSource(name,assets,sums){
  return 'const CACHE='+JSON.stringify(name)+';\nconst ASSETS='+JSON.stringify(assets)+';\nconst SUMS='+JSON.stringify(sums)+';\n'+[
    "const route=new URL('./',self.registration.scope);",
    "const addresses=new Map(ASSETS.map(path=>[new URL(path,route).href,path]));",
    "const shells=async()=>(await caches.keys()).filter(k=>k.startsWith('spendfolio-shell-'));",
    "const sum=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].slice(0,12).map(n=>n.toString(16).padStart(2,'0')).join('');",
    "const matches=async(path,file)=>Boolean(file&&file.ok&&file.status!==206&&SUMS[path]&&await sum(file.clone())===SUMS[path]);",
    "async function download(path,url){",
    "  const response=await fetch(new Request(url,{cache:'reload',mode:'same-origin'}));",
    "  if(!await matches(path,response))throw new Error('Offline file does not match this release.');",
    "  return response;",
    "}",
    "async function store(cache,path,earlier){",
    "  const url=new URL(path,route).href;",
    "  for(const from of earlier){const hit=await from.match(url,{ignoreVary:true}).catch(()=>undefined);if(await matches(path,hit)){if(from!==cache)await cache.put(url,hit);return;}}",
    "  await cache.put(url,await download(path,url));",
    "}",
    "async function fill(cache,paths,earlier){",
    "  const left=[...paths];let failed=false,failure;",
    "  await Promise.all(Array.from({length:6},async()=>{while(left.length&&!failed){try{await store(cache,left.shift(),earlier);}catch(error){failed=true;failure=error;}}}));",
    "  if(failed)throw failure;",
    "}",
    "const allStored=async cache=>(await Promise.all([...addresses.keys()].map(url=>cache.match(url,{ignoreVary:true})))).every(Boolean);",
    "self.addEventListener('install',e=>e.waitUntil((async()=>{const cache=await caches.open(CACHE),earlier=[cache,...await Promise.all((await shells()).filter(k=>k!==CACHE).map(k=>caches.open(k)))];await fill(cache,ASSETS,earlier);})()));",
    "self.addEventListener('activate',e=>e.waitUntil(shells().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));",
    "const unavailable=()=>new Response('Spendfolio app files are unavailable. Reconnect and retry. If an update is waiting, close all Spendfolio windows and reopen. Your book is stored separately.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});",
    "async function required(path,url){",
    "  try{",
    "    const cache=await caches.open(CACHE),hit=await cache.match(url,{ignoreVary:true});if(hit)return hit;",
    "    const response=await download(path,url);",
    "    // Online use can continue with the verified file even when storage is full. Offline readiness still reports the missing file.",
    "    try{await cache.put(url,response.clone());}catch{}",
    "    return response;",
    "  }catch{return unavailable();}",
    "}",
    "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||!u.pathname.startsWith(route.pathname))return;",
    "  if(e.request.mode==='navigate'){e.respondWith(required('./index.html',new URL('./index.html',route).href));return;}",
    "  const path=addresses.get(u.href);if(path)e.respondWith(required(path,u.href));",
    "});",
    "self.addEventListener('message',e=>{if(!['offline-files','repair-offline-files'].includes(e.data)||!e.ports[0])return;",
    "  e.waitUntil((async()=>{try{const cache=await caches.open(CACHE);if(e.data==='repair-offline-files')await fill(cache,ASSETS,[cache]);e.ports[0].postMessage(await allStored(cache));}catch{e.ports[0].postMessage(false);}})());",
    "});",
    "self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window'}).then(open=>open[0]?open[0].focus():self.clients.openWindow(route.href))); });",
  ].join('\n')
}
