import { nav, entryDescription } from './navigation'
import { expect, test as base } from '@playwright/test'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

// WebAuthn RP IDs are domain names; use the localhost secure-context origin.
const test=base.extend({
  baseURL:async({baseURL},use)=>{
    if(!baseURL)throw new Error('Playwright baseURL must be configured')
    const origin=new URL('http://localhost')
    origin.port=new URL(baseURL).port
    await use(origin.origin)
  },
})

const phrase='synthetic quick unlock vault test phrase'
const entryName='Quick unlock synthetic coffee'
const heading='Today'
const viewports=[{width:360,height:800},{width:390,height:844},{width:430,height:915},
  {width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080}]
const quick=(page:Page)=>page.getByRole('button',{name:'Quick unlock',exact:true})
const pass=(page:Page)=>page.getByLabel('Vault passphrase',{exact:true})
const setupPass=(page:Page)=>page.getByLabel('Confirm vault passphrase',{exact:true})
const enable=(page:Page)=>page.getByRole('button',{name:'Enable device unlock',exact:true})
const disable=(page:Page)=>page.getByRole('button',{name:'Disable device unlock',exact:true})
const cancel=(page:Page)=>page.getByRole('button',{name:'Cancel device unlock',exact:true})

async function authenticator(page:Page,context:BrowserContext,hasPrf=true){
  const cdp=await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',ctap2Version:'ctap2_1',transport:'internal',hasResidentKey:true,
    hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true,hasPrf,
  }})
  return {cdp,authenticatorId}
}

async function createVault(page:Page){
  await page.goto('./')
  await pass(page).fill(phrase)
  await page.getByLabel('Confirm passphrase',{exact:true}).fill(phrase)
  await page.getByRole('button',{name:'Create private vault'}).click()
  await expect(page.getByRole('heading',{name:heading})).toBeVisible()
}
async function seedJournal(page:Page){
  await page.getByRole('button',{name:'Add an account'}).click()
  const form=page.getByRole('dialog',{name:'Account'})
  await form.getByLabel('Name',{exact:true}).fill('Synthetic cash')
  await form.getByLabel('Account type').selectOption('cash')
  await form.getByLabel('Opening balance (₹)').fill('2500')
  await form.getByRole('button',{name:'Save',exact:true}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button',{name:'New entry',exact:true}).click()
  const expense=page.getByRole('dialog',{name:'New entry'})
  await (await entryDescription(expense)).fill(entryName)
  await expense.getByLabel('Full amount (₹)').fill('95.07')
  await expense.getByLabel('Category',{exact:true}).selectOption('food')
  await expense.locator('select[name=fund-account]').selectOption({label:'Synthetic cash · Cash'})
  await expense.getByRole('button',{name:/^(Save ₹|Record entry)/}).click()
  await expect(page.getByText(entryName,{exact:true})).toBeVisible()
}
async function enroll(page:Page){
  await expect(enable(page)).toBeVisible()
  await setupPass(page).fill(phrase)
  await enable(page).click()
  await expect(disable(page)).toBeVisible()
}
async function lock(page:Page){
  await nav(page,'Settings')
  await page.getByRole('button',{name:'Lock vault',exact:true}).last().click()
  await expect(page.getByRole('button',{name:'Unlock vault',exact:true})).toBeVisible()
  await expect(page.getByText(entryName,{exact:true})).toHaveCount(0)
}
async function passphraseUnlock(page:Page){
  await pass(page).fill(phrase)
  await page.getByRole('button',{name:'Unlock vault',exact:true}).click()
  await expect(page.getByText(entryName,{exact:true})).toBeVisible()
}
async function backup(page:Page,testInfo:TestInfo){
  const downloaded=page.waitForEvent('download')
  await page.getByRole('button',{name:'Export encrypted backup'}).click()
  const sealed=await downloaded
  const backupPath=testInfo.outputPath(sealed.suggestedFilename())
  await sealed.saveAs(backupPath)
  return backupPath
}
async function restore(page:Page,backupPath:string){
  await page.getByRole('button',{name:'Restore',exact:true}).click()
  const form=page.getByRole('dialog',{name:'Restore encrypted backup'})
  await form.getByLabel('Backup file').setInputFiles(backupPath)
  await form.getByLabel('Backup passphrase').fill(phrase)
  await form.getByLabel('Replace the current vault after verification').check()
  await form.getByRole('button',{name:'Verify & restore'}).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByText(entryName,{exact:true})).toBeVisible()
}
async function capture(page:Page,name:string){
  if(!process.env.SPENDFOLIO_CAPTURE_QUICK)return
  await mkdir('docs/screenshots',{recursive:true})
  await page.screenshot({path:'docs/screenshots/'+name+'.jpg',type:'jpeg',quality:88,fullPage:true})
}

test('encrypted vault device unlock uses a user-verified virtual WebAuthn PRF credential, works offline, and can be revoked',async({page,context,baseURL},testInfo)=>{
  test.setTimeout(150_000)
  if(!baseURL)throw new Error('Playwright baseURL must be configured')
  const origin=new URL(baseURL).origin
  const errors:string[]=[],external:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',request=>{const url=request.url();if(/^https?:/.test(url)&&new URL(url).origin!==origin)external.push(url)})
  const {cdp,authenticatorId}=await authenticator(page,context)
  await createVault(page)
  await seedJournal(page)
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)
  await nav(page,'Settings')
  const before=await cdp.send('WebAuthn.getCredentials',{authenticatorId})
  expect(before.credentials).toHaveLength(0)
  await setupPass(page).fill('wrong but long enough vault phrase')
  await enable(page).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(enable(page)).toBeVisible()
  expect((await cdp.send('WebAuthn.getCredentials',{authenticatorId})).credentials).toHaveLength(0)
  await enroll(page)
  expect((await cdp.send('WebAuthn.getCredentials',{authenticatorId})).credentials).toHaveLength(1)
  for(const v of viewports){
    await page.setViewportSize(v)
    await expect(disable(page)).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  }
  await capture(page,'quick-unlock-settings')
  // Export while enabled; importing must never recreate the local quick wrapper.
  const backupPath=await backup(page,testInfo)
  await lock(page)
  await expect(quick(page)).toBeVisible()
  for(const v of viewports){
    await page.setViewportSize(v)
    await expect(quick(page)).toBeVisible()
    await expect(pass(page)).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  }
  await page.setViewportSize({width:390,height:844})
  await capture(page,'quick-unlock-gate')
  await quick(page).click()
  await expect(page.getByText(entryName,{exact:true})).toBeVisible()
  await lock(page)
  await context.setOffline(true)
  await page.reload()
  await expect(quick(page)).toBeVisible()
  await quick(page).click()
  await expect(page.getByText(entryName,{exact:true})).toBeVisible()
  // An authenticator without successful verification must never open the vault.
  // Hold its presence response to make the app's cancellation path deterministic.
  await lock(page)
  await cdp.send('WebAuthn.setUserVerified',{authenticatorId,isUserVerified:false})
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:false})
  await quick(page).click()
  await expect(cancel(page)).toBeVisible()
  await cancel(page).click()
  await expect(page.getByRole('button',{name:'Unlock vault',exact:true})).toBeEnabled()
  await expect(page.getByText(entryName,{exact:true})).toHaveCount(0)
  await expect(pass(page)).toBeVisible()
  await cdp.send('WebAuthn.setUserVerified',{authenticatorId,isUserVerified:true})
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:true})
  await passphraseUnlock(page)
  await nav(page,'Settings')
  page.once('dialog',d=>d.dismiss());await disable(page).click();await expect(disable(page)).toBeVisible()
  page.once('dialog',d=>d.accept());await disable(page).click()
  await expect(enable(page)).toBeVisible()
  await lock(page)
  await expect(quick(page)).toHaveCount(0)
  await passphraseUnlock(page)
  // Re-enroll and then import the prior archive: the new generation must not
  // inherit the previous enrollment (even with the same passphrase/salt).
  await nav(page,'Settings')
  await enroll(page)
  await restore(page,backupPath)
  await lock(page)
  await expect(quick(page)).toHaveCount(0)
  await passphraseUnlock(page)
  await page.reload()
  await expect(quick(page)).toHaveCount(0)
  await passphraseUnlock(page)
  expect(errors).toEqual([])
  expect(external).toEqual([])
  await cdp.detach()
})

test('a virtual authenticator without PRF does not establish device unlock; passphrase remains available',async({page,context})=>{
  test.setTimeout(90_000)
  const {cdp}=await authenticator(page,context,false)
  await createVault(page)
  await nav(page,'Settings')
  // Some browsers report unsupported before create; others only discover this
  // during the actual extension result. Either must leave the vault un-enrolled.
  await expect(page.getByRole('heading',{name:'Device unlock',exact:true})).toBeVisible()
  await expect(page.getByText('Checking device unlock availability…',{exact:true})).toHaveCount(0)
  if(await enable(page).isVisible()){
    await setupPass(page).fill(phrase)
    await expect(enable(page)).toBeEnabled()
    await enable(page).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(disable(page)).toHaveCount(0)
  }
  await lock(page)
  await expect(quick(page)).toHaveCount(0)
  await pass(page).fill(phrase)
  await page.getByRole('button',{name:'Unlock vault',exact:true}).click()
  await expect(page.getByRole('heading',{name:heading})).toBeVisible()
  await cdp.detach()
})
