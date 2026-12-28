import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { nav } from './navigation'

const types:Record<string,string>={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.webmanifest':'application/manifest+json'}
/** The next release: its main script has a new name, and the old one is gone. */
async function nextRelease(from:string,to:string){
  await cp(from,to,{recursive:true});await rm(path.join(to,'sw.js'))
  const page=await readFile(path.join(to,'index.html'),'utf8'),old=/assets\/(index-[^"']+\.js)/.exec(page)![1],name='index-next.js'
  await rename(path.join(to,'assets',old),path.join(to,'assets',name))
  for(const file of ['index.html',...(await readdir(path.join(to,'assets'))).filter(x=>x.endsWith('.js')).map(x=>path.join('assets',x))]){
    const target=path.join(to,file);await writeFile(target,(await readFile(target,'utf8')).replaceAll(old,name))
  }
  await writeFile(path.join(to,'index.html'),(await readFile(path.join(to,'index.html'),'utf8')).replace(/<title>.*?<\/title>/,'<title>Spendfolio next</title>'))
  await promisify(execFile)(process.execPath,['scripts/precache.mjs',to])
}
test('the app reports when it is ready offline, and an update never leaves a blank page',async({context})=>{
  const parent=await mkdtemp(path.join(tmpdir(),'spendfolio-update-')),current=path.resolve('dist'),next=path.join(parent,'next');await nextRelease(current,next)
  let root=current
  // Hosts such as GitHub Pages let browsers reuse files for a while without asking.
  const server=createServer((req,res)=>{
    const name=decodeURIComponent(new URL(req.url!,'http://x').pathname).replace(/\/$/,'/index.html')
    readFile(path.join(root,name)).then(body=>res.writeHead(200,{'content-type':types[path.extname(name)]??'application/octet-stream','cache-control':'public, max-age=3600'}).end(body),()=>res.writeHead(404,{'cache-control':'public, max-age=3600'}).end())
  })
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/'
  try{
    const page=await context.newPage();await page.goto(address);await page.getByRole('button',{name:'Explore with sample data'}).click();await nav(page,'Settings');await expect(page.getByText('Offline ready',{exact:true})).toBeVisible()
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)
    root=next
    await page.evaluate(async()=>{const r=(await navigator.serviceWorker.getRegistration())!;await r.update();while(!r.waiting)await new Promise(done=>setTimeout(done,50))})
    const later=await context.newPage();await page.close();await later.waitForTimeout(500)
    await expect(async()=>{await later.goto(address);await expect(later).toHaveTitle('Spendfolio next',{timeout:1000})}).toPass({timeout:20_000})
    await expect(later.getByRole('heading',{name:'Create your private book'})).toBeVisible()
    await context.setOffline(true);await later.reload();await expect(later.getByRole('heading',{name:'Create your private book'})).toBeVisible()
  }finally{await context.setOffline(false);server.closeAllConnections();server.close();await rm(parent,{recursive:true})}
})
