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
  return 'const RELEASE='+JSON.stringify(name)+';\nconst ASSETS='+JSON.stringify(assets)+';\nconst SUMS='+JSON.stringify(sums)+';\n'+[
    "const scope=new URL(self.registration.scope),route=new URL('./',scope);",
    "const prefix='spendfolio-shell-'+encodeURIComponent(scope.href)+':',CACHE=prefix+RELEASE;",
    "const addresses=new Map(ASSETS.map(path=>[new URL(path,route).href,path]));",
    "const shells=async()=>(await caches.keys()).filter(k=>k.startsWith(prefix));",
    "const sum=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].slice(0,12).map(n=>n.toString(16).padStart(2,'0')).join('');",
    "const stamp='x-spendfolio-build-digest';",
    "const critical=path=>path==='./'||/\\.(?:html|m?js|css)$/i.test(path);",
    "function usable(path,file){",
    "  if(!file||!file.ok||file.status===206||!SUMS[path])return false;",
    "  const type=(file.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();",
    "  return path==='./'||/\\.html$/i.test(path)?type==='text/html':/\\.m?js$/i.test(path)?/^(?:text|application)\\/(?:javascript|ecmascript|x-javascript)$/.test(type):/\\.css$/i.test(path)?type==='text/css':true;",
    "}",
    "const matches=async(path,file)=>Boolean(usable(path,file)&&await sum(file.clone())===SUMS[path]);",
    "function marked(path,file){",
    "  const headers=new Headers(file.headers);headers.set(stamp,SUMS[path]);",
    "  // Fetch has already decoded the body; don't copy a compressed length or encoding to the stored response.",
    "  headers.delete('content-encoding');headers.delete('content-length');",
    "  return new Response(file.body,{status:file.status,statusText:file.statusText,headers});",
    "}",
    "async function download(path,url){",
    "  const response=await fetch(new Request(url,{cache:'reload',mode:'same-origin'}));",
    "  if(!await matches(path,response))throw new Error('Offline file does not match this release.');",
    "  return response;",
    "}",
    "async function store(cache,path,earlier){",
    "  const url=new URL(path,route).href;",
    "  for(const from of earlier){const hit=await from.match(url,{ignoreVary:true}).catch(()=>undefined);if(await matches(path,hit)){if(from!==cache)await cache.put(url,marked(path,hit));return;}}",
    "  await cache.put(url,marked(path,await download(path,url)));",
    "}",
    "async function fill(cache,paths,earlier){",
    "  const left=[...paths];let failed=false,failure;",
    "  await Promise.all(Array.from({length:6},async()=>{while(left.length&&!failed){try{await store(cache,left.shift(),earlier);}catch(error){failed=true;failure=error;}}}));",
    "  if(failed)throw failure;",
    "}",
    "async function allStored(cache){",
    "  const left=[...ASSETS];let complete=true;",
    "  await Promise.all(Array.from({length:6},async()=>{while(left.length&&complete){const path=left.shift(),file=await cache.match(new URL(path,route).href,{ignoreVary:true});if(!await matches(path,file))complete=false;}}));",
    "  return complete;",
    "}",
    "self.addEventListener('install',e=>e.waitUntil((async()=>{",
    "  const keys=await shells(),existed=keys.includes(CACHE);",
    "  try{const cache=await caches.open(CACHE),earlier=[cache,...await Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.open(k)))];await fill(cache,ASSETS,earlier);}",
    "  catch(error){if(!existed)await caches.delete(CACHE);throw error;}",
    "})()));",
    "self.addEventListener('activate',e=>e.waitUntil(shells().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));",
    "const unavailable=()=>new Response('Spendfolio app files are unavailable. Reconnect and retry. If an update is waiting, close all Spendfolio windows and reopen. Your book is stored separately.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});",
    "async function required(path,url){",
    "  try{",
    "    const cache=await caches.open(CACHE),hit=await cache.match(url,{ignoreVary:true});",
    "    // Verify executable and shell bytes at use. Large reader data is already verified during installation/status/repair;",
    "    // for routine reads, use the marker written with that verified response instead of hashing it repeatedly.",
    "    if(usable(path,hit)&&(!critical(path)&&hit.headers.get(stamp)===SUMS[path]||await matches(path,hit)))return hit;",
    "    if(hit)await cache.delete(url);",
    "    const response=await download(path,url);",
    "    // Online use can continue with the verified file even when storage is full. Offline readiness still reports the missing file.",
    "    try{await cache.put(url,marked(path,response.clone()));}catch{}",
    "    return response;",
    "  }catch{return unavailable();}",
    "}",
    "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||!u.pathname.startsWith(route.pathname))return;",
    "  if(e.request.mode==='navigate'){e.respondWith(required('./index.html',new URL('./index.html',route).href));return;}",
    "  const path=addresses.get(u.href);if(path)e.respondWith(required(path,u.href));",
    "});",
    "let repair;",
    "function repairFiles(cache){",
    "  if(!repair)repair=fill(cache,ASSETS,[cache]).then(()=>allStored(cache)).finally(()=>{repair=undefined;});",
    "  return repair;",
    "}",
    "self.addEventListener('message',e=>{if(!['offline-files','repair-offline-files'].includes(e.data)||!e.ports[0])return;",
    "  e.waitUntil((async()=>{try{const cache=await caches.open(CACHE);e.ports[0].postMessage(await(e.data==='repair-offline-files'?repairFiles(cache):allStored(cache)));}catch{e.ports[0].postMessage(false);}})());",
    "});",
    "self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window'}).then(open=>open[0]?open[0].focus():self.clients.openWindow(route.href))); });",
  ].join('\n')
}
