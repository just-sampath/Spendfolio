import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { assetPath, builtFiles, workerSource } from './service-worker.mjs'

const root=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../dist',import.meta.url))
const files=(await builtFiles(root)).map(file=>({file,path:assetPath(root,file)})).filter(x=>x.path!=='sw.js').sort((a,b)=>a.path<b.path?-1:1)
if(!files.some(x=>x.path==='index.html'))throw new Error('Build the app before preparing its offline files.')
const hash=createHash('sha256')
for(const {file,path} of files){hash.update(path);hash.update(await readFile(file))}
const worker=workerSource('spendfolio-shell-'+hash.digest('hex').slice(0,18),['./',...files.map(x=>'./'+x.path)])
new Script(worker) // Parse the generated worker; its installation is verified in Chromium.
await writeFile(join(root,'sw.js'),worker)
