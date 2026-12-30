import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { nav } from './navigation'

const types:Record<string,string>={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.webmanifest':'application/manifest+json'}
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
const phrase='new release continuity test phrase'
async function unlock(page:Page,create=false){
  await page.getByLabel('Vault passphrase',{exact:true}).fill(phrase)
  if(create)await page.getByLabel('Confirm passphrase').fill(phrase)
  await page.getByRole('button',{name:create?'Create private vault':'Unlock vault'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
}
test('offline repair and an installed-mode update preserve the encrypted private book',async({context})=>{
  const parent=await mkdtemp(path.join(tmpdir(),'spendfolio-update-')),current=path.resolve('dist'),next=path.join(parent,'next');await nextRelease(current,next)
  let root=current
  // Hosts such as GitHub Pages let browsers reuse files for a while without asking.
  const server=createServer((req,res)=>{
    const name=decodeURIComponent(new URL(req.url!,'http://x').pathname).replace(/\/$/,'/index.html')
    readFile(path.join(root,name)).then(body=>res.writeHead(200,{'content-type':types[path.extname(name)]??'application/octet-stream','cache-control':'public, max-age=3600'}).end(body),()=>res.writeHead(404,{'cache-control':'public, max-age=3600'}).end())
  })
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/'
  const external:string[]=[]
  context.on('request',request=>{const url=request.url();if(/^https?:/.test(url)&&new URL(url).origin!==new URL(address).origin)external.push(url)})
  // Simulate the installed display mode, while exercising the real worker and
  // IndexedDB contents. This is not a physical installed-device test.
  await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}))
  try{
    const page=await context.newPage();await page.goto(address);await unlock(page,true)
    await page.getByRole('button',{name:'Add an account'}).click()
    const account=page.getByRole('dialog',{name:'Account'})
    await account.getByLabel('Name',{exact:true}).fill('Continuity cash')
    await account.getByLabel('Account type').selectOption('cash')
    await account.getByLabel('Opening balance (₹)').fill('2500.00')
    await account.getByRole('button',{name:'Save',exact:true}).click()
    await expect(account).toHaveCount(0)
    await page.getByRole('button',{name:'New entry',exact:true}).click()
    const expense=page.getByRole('dialog',{name:'New entry'})
    await expense.getByLabel('Note (optional)').fill('Update continuity expense')
    await expense.getByRole('button',{name:'Show keypad'}).click()
    const keypad=expense.getByRole('group',{name:'Amount keypad'})
    for(const key of ['Digit 9','Digit 5','Decimal point','Digit 0','Digit 7'])
      await keypad.getByRole('button',{name:key,exact:true}).click()
    await expect(expense.getByLabel('Full amount (₹)')).toHaveValue('95.07')
    await expense.getByLabel('Category',{exact:true}).selectOption('food')
    await expense.getByLabel('Funding account').selectOption({label:'Continuity cash · Cash'})
    await expense.getByRole('button',{name:/^(Save ₹|Record entry)/}).click()
    await expect(expense).toHaveCount(0)
    await expect(page.getByText('Update continuity expense')).toBeVisible()
    await nav(page,'Accounts')
    await expect(page.getByText('₹2,404.93',{exact:true}).first()).toBeVisible()
    await nav(page,'Settings')
    await expect(page.getByText('Offline ready',{exact:true})).toBeVisible()
    await expect(page.getByText(/To install it, use your browser/)).toHaveCount(0)
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)

    // Evict only a required build asset, not site data or the vault. A reload
    // rechecks readiness; Settings' retry repairs this version without reset.
    expect(await page.evaluate(async()=>{
      const key=(await caches.keys()).find(name=>name.startsWith('spendfolio-shell-'))!
      const cache=await caches.open(key)
      await cache.put(new URL('./statement-reader-v1/PDFJS-LICENSE.txt',location.href),new Response('wrong cached bytes'))
      return cache.delete(new URL('./statement-reader-v1/TESSERACT-LICENSE.txt',location.href))
    })).toBe(true)
    await page.reload();await unlock(page);await nav(page,'Settings')
    await expect(page.getByText('Not ready for offline use. Some app files are missing or could not be verified.')).toBeVisible()
    await page.locator('.device-status').getByRole('button',{name:'Try again'}).click()
    await expect(page.getByText('Offline ready',{exact:true})).toBeVisible()

    // The old controlled tab must remain on its own complete shell until closed.
    root=next
    await page.evaluate(async()=>{const registration=(await navigator.serviceWorker.getRegistration())!;await registration.update()})
    await page.waitForFunction(async()=>Boolean((await navigator.serviceWorker.getRegistration())?.waiting))
    await expect(page).toHaveTitle('Spendfolio · Your money book')
    // If the old deployment loses its entry module while an update is waiting,
    // the old HTML must show actionable guidance instead of an empty screen.
    expect(await page.evaluate(async()=>{
      const index=document.querySelector<HTMLScriptElement>('script[type="module"]')!
      const cacheNames=await caches.keys()
      const old=cacheNames.filter(name=>name.startsWith('spendfolio-shell-'))
      for(const name of old){const cache=await caches.open(name);if(await cache.delete(index.src))return true}
      return false
    })).toBe(true)
    const interrupted=await context.newPage()
    await interrupted.goto(address)
    await expect(interrupted.getByRole('heading',{name:'Opening Spendfolio…'})).toBeVisible()
    await expect(interrupted.getByText(/Your money book is stored separately/)).toBeVisible()
    await interrupted.close()
    await page.close()
    await context.setOffline(true)
    // An older worker may briefly be activating. Close unsuccessful clients so
    // they cannot prevent the waiting release from taking over.
    let later:Page|undefined
    await expect(async()=>{
      const candidate=await context.newPage()
      try{
        await candidate.goto(address)
        await expect(candidate).toHaveTitle('Spendfolio next',{timeout:1000})
        later=candidate
      }catch(error){await candidate.close();throw error}
    }).toPass({timeout:20_000})
    if(!later)throw new Error('The new release did not open offline')
    await expect(later.getByRole('heading',{name:'Spendfolio is locked'})).toBeVisible()
    await unlock(later)
    await nav(later,'Accounts')
    await expect(later.getByText('Continuity cash',{exact:true}).first()).toBeVisible()
    await expect(later.getByText('₹2,404.93',{exact:true}).first()).toBeVisible()
    await nav(later,'Activity')
    const recorded=later.locator('.entry-row').filter({hasText:'Update continuity expense'})
    await expect(recorded).toHaveCount(1);await expect(recorded).toContainText('₹95.07')
    expect(external).toEqual([])
    await later.close()
  }finally{await context.setOffline(false);server.closeAllConnections();server.close();await rm(parent,{recursive:true})}
})
