import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { assetPath, builtFiles, onlineOnly, workerSource } from './service-worker.mjs'

const root=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../dist',import.meta.url))
const files=(await builtFiles(root)).map(file=>({file,path:assetPath(root,file)})).filter(x=>x.path!=='sw.js').sort((a,b)=>a.path<b.path?-1:1)
if(!files.some(x=>x.path==='index.html'))throw new Error('Build the app before preparing its offline files.')
const hash=createHash('sha256'),sums={}
// A worker-only change must not stage into the active worker's release cache.
hash.update(await readFile(new URL('./service-worker.mjs',import.meta.url)))
for(const {file,path} of files){
  const bytes=await readFile(file);hash.update(path);hash.update(bytes)
  // The first 12 bytes tell whether a stored copy can be reused.
  if(!onlineOnly(path))sums['./'+path]=createHash('sha256').update(bytes).digest('hex').slice(0,24)
}
sums['./']=sums['./index.html']
const worker=workerSource(hash.digest('hex').slice(0,18),['./',...files.filter(x=>!onlineOnly(x.path)).map(x=>'./'+x.path)],sums)
new Script(worker) // Parse the generated worker; its installation is verified in Chromium.
await writeFile(join(root,'sw.js'),worker)
