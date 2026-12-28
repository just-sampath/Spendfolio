import { readdir } from 'node:fs/promises'
import nodePath from 'node:path'

/** A built file as a web address. Windows separates folders with backslashes. */
export const assetPath=(root,file,path=nodePath)=>path.relative(root,file).split(path.sep).map(encodeURIComponent).join('/')
export async function builtFiles(root,path=nodePath){
  const items=await readdir(root,{recursive:true,withFileTypes:true})
  return items.filter(x=>x.isFile()).map(x=>path.join(x.parentPath,x.name))
}
/** The service worker's source. Each version is stored under its own name and
 * fetched past the browser's cache, so an update never mixes two versions. */
export function workerSource(name,assets){
  return 'const CACHE='+JSON.stringify(name)+';\nconst ASSETS='+JSON.stringify(assets)+';\n'+[
    "const route=new URL('./',self.registration.scope);",
    "self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(path=>new Request(new URL(path,route).href,{cache:'reload'}))))));",
    "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('spendfolio-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));",
    "self.addEventListener('fetch',e=>{ const u=new URL(e.request.url); if(e.request.method!=='GET'||u.origin!==self.location.origin)return; if(!u.pathname.startsWith(route.pathname))return;",
    "  if(e.request.mode==='navigate'){e.respondWith(caches.open(CACHE).then(c=>c.match(new URL('./index.html',route),{ignoreVary:true}).then(hit=>hit||fetch(e.request))));return;}",
    "  if(ASSETS.some(path=>new URL(path,route).href===u.href))e.respondWith(caches.open(CACHE).then(c=>c.match(u.href,{ignoreVary:true}).then(hit=>hit||fetch(e.request))));",
    "});",
    "self.addEventListener('message',e=>{ if(e.data!=='offline-files'||!e.ports[0])return; e.waitUntil(caches.open(CACHE).then(c=>Promise.all(ASSETS.map(path=>c.match(new URL(path,route).href,{ignoreVary:true})))).then(found=>e.ports[0].postMessage(found.every(Boolean)),()=>e.ports[0].postMessage(false))); });",
    "self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window'}).then(open=>open[0]?open[0].focus():self.clients.openWindow(route.href))); });",
  ].join('\n')
}
