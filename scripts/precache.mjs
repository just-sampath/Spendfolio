import { readdir, readFile, writeFile } from 'node:fs/promises'
import { Script } from 'node:vm'
import { createHash } from 'node:crypto'
const dir=new URL('../dist/',import.meta.url)
const files=(await readdir(dir,{recursive:true,withFileTypes:true})).filter(x=>x.isFile()).map(x=>x.parentPath.slice(dir.pathname.length)+(x.parentPath===dir.pathname.slice(0,-1)?'':'/')+x.name).map(x=>x.replace(/^\/+/,'')).filter(x=>x!=='sw.js').sort()
const hash=createHash('sha256')
for(const f of files){hash.update(f);hash.update(await readFile(new URL(f,dir)))}
const list=JSON.stringify([...new Set(['./',...files.map(f=>'./'+f)])])
const name='spendfolio-shell-'+hash.digest('hex').slice(0,18)
const sw="const CACHE="+JSON.stringify(name)+";\nconst ASSETS="+list+";\n"+[
  "self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));",
  "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('spendfolio-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));",
  "self.addEventListener('fetch',e=>{ const u=new URL(e.request.url); if(e.request.method!=='GET'||u.origin!==self.location.origin)return; const route=new URL('./',self.registration.scope); if(!u.pathname.startsWith(route.pathname))return;",
  "  if(e.request.mode==='navigate'){e.respondWith(caches.open(CACHE).then(c=>c.match(new URL('./index.html',route),{ignoreVary:true}).then(hit=>hit||fetch(e.request))));return;}",
  "  if(ASSETS.some(path=>new URL(path,route).href===u.href))e.respondWith(caches.open(CACHE).then(c=>c.match(u.href,{ignoreVary:true}).then(hit=>hit||fetch(e.request))));",
  "});",
].join('\n')
await writeFile(new URL('sw.js',dir),sw)
new Script(sw) // Parse the generated worker; runtime installation is verified in Chromium.
